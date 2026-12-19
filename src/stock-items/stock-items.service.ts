import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { MovementType, Prisma, StockCategory } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { Pagination, toPaginated } from '../common/pagination';
import { round2 } from '../common/money';
import { shopRange } from '../common/dates';
import { StockLedgerService } from './stock-ledger.service';
import {
  AdjustStockDto,
  CreateStockItemDto,
  ReceiveStockDto,
  UpdateStockItemDto,
  WasteStockDto,
} from './dto/stock-item.dto';

type StockItemRow = Prisma.StockItemGetPayload<object>;

export function decorateStockItem(item: StockItemRow) {
  const onHand = Number(item.onHand);
  const reorder = Number(item.reorderLevel);
  const expiresSoon =
    !!item.expiresAt && item.expiresAt.getTime() - Date.now() < 24 * 60 * 60 * 1000;
  return {
    ...item,
    isLow: reorder > 0 && onHand <= reorder,
    isOut: onHand <= 0,
    expiresSoon,
    value: round2(Math.max(onHand, 0) * Number(item.avgCost)),
  };
}

@Injectable()
export class StockItemsService {
  constructor(
    private prisma: PrismaService,
    private ledger: StockLedgerService,
  ) {}

  async findAll(query: { search?: string; category?: StockCategory; low?: string; includeInactive?: string }) {
    const items = await this.prisma.stockItem.findMany({
      where: {
        isActive: query.includeInactive === 'true' ? undefined : true,
        category: query.category,
        name: query.search ? { contains: query.search, mode: 'insensitive' } : undefined,
      },
      orderBy: [{ category: 'asc' }, { name: 'asc' }],
    });
    const decorated = items.map(decorateStockItem);
    return query.low === 'true' ? decorated.filter((i) => i.isLow || i.isOut) : decorated;
  }

  async summary() {
    const items = await this.prisma.stockItem.findMany({ where: { isActive: true } });
    const decorated = items.map(decorateStockItem);
    const weekAgo = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);
    const waste = await this.prisma.stockMovement.findMany({
      where: { movementType: 'WASTE', createdAt: { gte: weekAgo } },
      select: { quantity: true, unitCost: true },
    });
    return {
      stockValue: round2(decorated.reduce((s, i) => s + i.value, 0)),
      belowReorder: decorated.filter((i) => i.isLow || i.isOut).length,
      wasteLast7Days: round2(
        waste.reduce((s, m) => s + Math.abs(Number(m.quantity)) * Number(m.unitCost ?? 0), 0),
      ),
      itemCount: decorated.length,
    };
  }

  async findOne(id: string) {
    const item = await this.prisma.stockItem.findUnique({
      where: { id },
      include: {
        movements: { orderBy: { createdAt: 'desc' }, take: 50, include: { createdBy: true } },
      },
    });
    if (!item) throw new NotFoundException('Stock item not found');
    const { movements, ...rest } = item;
    return {
      ...decorateStockItem(rest),
      movements: movements.map((m) => ({
        ...m,
        createdBy: m.createdBy ? { id: m.createdBy.id, fullName: m.createdBy.fullName } : null,
      })),
    };
  }

  async create(dto: CreateStockItemDto, userId?: string) {
    const exists = await this.prisma.stockItem.findUnique({ where: { name: dto.name.trim() } });
    if (exists) throw new ConflictException('A stock item with this name already exists');

    return this.prisma.$transaction(async (tx) => {
      const item = await tx.stockItem.create({
        data: {
          name: dto.name.trim(),
          category: dto.category,
          unit: dto.unit.trim(),
          reorderLevel: dto.reorderLevel ?? 0,
          avgCost: dto.avgCost ?? 0,
          countDaily: dto.countDaily ?? false,
          expiresAt: dto.expiresAt ? new Date(dto.expiresAt) : null,
        },
      });
      if (dto.openingQty) {
        await this.ledger.applyTx(
          tx,
          {
            stockItemId: item.id,
            movementType: 'ADJUSTMENT',
            quantity: dto.openingQty,
            unitCost: dto.avgCost ?? 0,
            referenceType: 'MANUAL',
            remarks: 'Opening balance',
          },
          userId,
        );
      }
      return tx.stockItem.findUniqueOrThrow({ where: { id: item.id } });
    });
  }

  async update(id: string, dto: UpdateStockItemDto) {
    await this.ensureExists(id);
    if (dto.name) {
      const clash = await this.prisma.stockItem.findFirst({
        where: { name: dto.name.trim(), id: { not: id } },
      });
      if (clash) throw new ConflictException('A stock item with this name already exists');
    }
    return this.prisma.stockItem.update({
      where: { id },
      data: {
        name: dto.name?.trim(),
        category: dto.category,
        unit: dto.unit?.trim(),
        reorderLevel: dto.reorderLevel,
        avgCost: dto.avgCost,
        countDaily: dto.countDaily,
        isActive: dto.isActive,
        expiresAt: dto.expiresAt === undefined ? undefined : dto.expiresAt ? new Date(dto.expiresAt) : null,
      },
    });
  }

  async remove(id: string) {
    await this.ensureExists(id);
    const [movements, recipes, direct, rules] = await Promise.all([
      this.prisma.stockMovement.count({ where: { stockItemId: id } }),
      this.prisma.recipeLine.count({ where: { stockItemId: id } }),
      this.prisma.menuItem.count({ where: { directStockItemId: id } }),
      this.prisma.modifierStockRule.count({
        where: { OR: [{ stockItemId: id }, { swapFromItemId: id }] },
      }),
    ]);
    if (recipes || direct || rules) {
      throw new BadRequestException('Item is used in a recipe or modifier rule. Remove it there first.');
    }
    if (movements) {
      await this.prisma.stockItem.update({ where: { id }, data: { isActive: false } });
      return { success: true, deactivated: true };
    }
    await this.prisma.stockItem.delete({ where: { id } });
    return { success: true, deactivated: false };
  }

  async receive(dto: ReceiveStockDto, userId?: string) {
    await this.ensureExists(dto.stockItemId);
    const unitCost = dto.totalCost / dto.quantity;
    const remarks = [dto.supplier && `Supplier: ${dto.supplier}`, dto.remarks].filter(Boolean).join(' · ');
    return this.prisma.$transaction(async (tx) => {
      const movement = await this.ledger.applyTx(
        tx,
        {
          stockItemId: dto.stockItemId,
          movementType: 'RECEIVE',
          quantity: dto.quantity,
          unitCost,
          referenceType: 'MANUAL',
          remarks: remarks || undefined,
        },
        userId,
      );
      if (dto.expiresAt) {
        await tx.stockItem.update({
          where: { id: dto.stockItemId },
          data: { expiresAt: new Date(dto.expiresAt) },
        });
      }
      return movement;
    });
  }

  async waste(dto: WasteStockDto, userId?: string) {
    await this.ensureExists(dto.stockItemId);
    return this.prisma.$transaction((tx) =>
      this.ledger.applyTx(
        tx,
        {
          stockItemId: dto.stockItemId,
          movementType: 'WASTE',
          quantity: -dto.quantity,
          referenceType: 'MANUAL',
          remarks: dto.reason,
        },
        userId,
      ),
    );
  }

  async adjust(dto: AdjustStockDto, userId?: string) {
    await this.ensureExists(dto.stockItemId);
    if (!dto.quantity) throw new BadRequestException('Quantity cannot be zero');
    return this.prisma.$transaction((tx) =>
      this.ledger.applyTx(
        tx,
        {
          stockItemId: dto.stockItemId,
          movementType: 'ADJUSTMENT',
          quantity: dto.quantity,
          referenceType: 'MANUAL',
          remarks: dto.remarks,
        },
        userId,
      ),
    );
  }

  async movements(
    query: { stockItemId?: string; movementType?: MovementType; from?: string; to?: string },
    pg: Pagination | null,
  ) {
    const where: Prisma.StockMovementWhereInput = {
      stockItemId: query.stockItemId,
      movementType: query.movementType,
      createdAt: query.from ? shopRange(query.from, query.to) : undefined,
    };
    const args = {
      where,
      include: {
        stockItem: { select: { id: true, name: true, unit: true } },
        createdBy: { select: { id: true, fullName: true } },
      },
      orderBy: { createdAt: 'desc' as const },
    };
    if (!pg) return this.prisma.stockMovement.findMany({ ...args, take: 200 });
    const [data, total] = await this.prisma.$transaction([
      this.prisma.stockMovement.findMany({ ...args, skip: pg.skip, take: pg.take }),
      this.prisma.stockMovement.count({ where }),
    ]);
    return toPaginated(data, total, pg);
  }

  private async ensureExists(id: string) {
    const item = await this.prisma.stockItem.findUnique({ where: { id } });
    if (!item) throw new NotFoundException('Stock item not found');
    return item;
  }
}
