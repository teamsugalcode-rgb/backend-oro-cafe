import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { StockLedgerService } from '../stock-items/stock-ledger.service';
import { round2 } from '../common/money';
import { CreateStockCountDto, UpdateStockCountDto } from './dto/stock-count.dto';

const include = {
  lines: {
    include: { stockItem: { select: { id: true, name: true, unit: true, category: true } } },
    orderBy: { stockItem: { name: 'asc' as const } },
  },
  createdBy: { select: { id: true, fullName: true } },
};

@Injectable()
export class StockCountsService {
  constructor(
    private prisma: PrismaService,
    private ledger: StockLedgerService,
  ) {}

  private decorate(count: any) {
    const lines = count.lines.map((l: any) => {
      const expected = Number(l.expected);
      const counted = l.counted === null ? null : Number(l.counted);
      const variance = counted === null ? null : counted - expected;
      return {
        ...l,
        variance,
        varianceValue: variance === null ? null : round2(variance * Number(l.unitCost)),
      };
    });
    const counted = lines.filter((l: any) => l.counted !== null);
    const withVariance = counted.filter((l: any) => l.variance !== 0);
    return {
      ...count,
      lines,
      summary: {
        itemsTotal: lines.length,
        itemsCounted: counted.length,
        itemsWithVariance: withVariance.length,
        varianceValue: round2(withVariance.reduce((s: number, l: any) => s + l.varianceValue, 0)),
      },
    };
  }

  async findAll() {
    const counts = await this.prisma.stockCount.findMany({
      include,
      orderBy: { createdAt: 'desc' },
      take: 60,
    });
    return counts.map((c) => {
      const { lines, ...rest } = this.decorate(c);
      return { ...rest, lineCount: lines.length };
    });
  }

  async findOne(id: string) {
    const count = await this.prisma.stockCount.findUnique({ where: { id }, include });
    if (!count) throw new NotFoundException('Stock count not found');
    return this.decorate(count);
  }

  async create(dto: CreateStockCountDto, userId?: string) {
    const draft = await this.prisma.stockCount.findFirst({ where: { status: 'DRAFT' } });
    if (draft) {
      throw new ConflictException('A stock count is already in progress. Post or delete it first.');
    }
    const items = await this.prisma.stockItem.findMany({
      where: { isActive: true, ...(dto.type === 'DAILY' ? { countDaily: true } : {}) },
      orderBy: { name: 'asc' },
    });
    if (!items.length) {
      throw new BadRequestException(
        dto.type === 'DAILY'
          ? 'No items are flagged for the daily count. Turn on "Count daily" for some stock items.'
          : 'There are no stock items to count.',
      );
    }
    const count = await this.prisma.stockCount.create({
      data: {
        type: dto.type,
        createdById: userId,
        lines: {
          create: items.map((i) => ({
            stockItemId: i.id,
            expected: i.onHand,
            unitCost: i.avgCost,
          })),
        },
      },
    });
    return this.findOne(count.id);
  }

  async update(id: string, dto: UpdateStockCountDto) {
    const count = await this.findOne(id);
    if (count.status !== 'DRAFT') throw new BadRequestException('Posted counts cannot be changed');

    await this.prisma.$transaction(async (tx) => {
      if (dto.notes !== undefined) {
        await tx.stockCount.update({ where: { id }, data: { notes: dto.notes } });
      }
      for (const line of dto.lines ?? []) {
        await tx.stockCountLine.updateMany({
          where: { stockCountId: id, stockItemId: line.stockItemId },
          data: { counted: line.counted },
        });
      }
    });
    return this.findOne(id);
  }

  /** Writes a COUNT_ADJUSTMENT to the ledger for every counted line with a variance. */
  async post(id: string, userId?: string) {
    const count = await this.findOne(id);
    if (count.status !== 'DRAFT') throw new BadRequestException('This count was already posted');
    if (count.summary.itemsCounted === 0) throw new BadRequestException('Enter at least one counted quantity');

    await this.prisma.$transaction(async (tx) => {
      for (const line of count.lines) {
        if (line.variance === null || line.variance === 0) continue;
        await this.ledger.applyTx(
          tx,
          {
            stockItemId: line.stockItemId,
            movementType: 'COUNT_ADJUSTMENT',
            quantity: line.variance,
            referenceType: 'STOCK_COUNT',
            referenceId: id,
            remarks: `${count.type === 'DAILY' ? 'Daily' : 'Full'} count variance`,
          },
          userId,
        );
      }
      await tx.stockCount.update({ where: { id }, data: { status: 'POSTED', postedAt: new Date() } });
    });
    return this.findOne(id);
  }

  async remove(id: string) {
    const count = await this.findOne(id);
    if (count.status !== 'DRAFT') throw new BadRequestException('Posted counts cannot be deleted');
    await this.prisma.stockCount.delete({ where: { id } });
    return { success: true };
  }
}
