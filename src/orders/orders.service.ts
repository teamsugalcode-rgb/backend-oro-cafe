import { BadRequestException, ConflictException, Injectable, NotFoundException, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { BarStatus, OrderSource, PaymentStatus, Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { AuditLogService } from '../audit-log/audit-log.service';
import { StockLedgerService } from '../stock-items/stock-ledger.service';
import { StorageService } from '../storage/storage.service';
import { SCREENSHOT } from '../storage/image-fit';
import { MENU_ITEM_INCLUDE, MenuItemFull } from '../menu/menu.service';
import { computeUsage, usageCost } from '../menu/stock-usage';
import { Pagination, toPaginated } from '../common/pagination';
import { round2, round4 } from '../common/money';
import { shopRange, startOfShopDay } from '../common/dates';
import { computeTotals, DiscountInput } from './pricing';
import { BarStatusDto, CreateOrderDto, DiscountDto, OrderItemDto, PayOrderDto, UpdateOrderDto } from './dto/order.dto';

export interface ModifierSnapshot {
  modifierId: string;
  groupId: string;
  group: string;
  name: string;
  priceDelta: number;
}

const ORDER_INCLUDE = {
  items: true,
  payments: { orderBy: { createdAt: 'asc' as const } },
  createdBy: { select: { id: true, fullName: true } },
} satisfies Prisma.OrderInclude;

type OrderFull = Prisma.OrderGetPayload<{ include: typeof ORDER_INCLUDE }>;

export function orderNumber(seq: number) {
  return `#${String(seq).padStart(4, '0')}`;
}

export function decorateOrder<T extends { seq: number }>(order: T) {
  return { ...order, number: orderNumber(order.seq) };
}

const BAR_FLOW: BarStatus[] = ['NEW', 'IN_PROGRESS', 'READY', 'SERVED'];

/** Online orders with no payment screenshot after this long are deleted. */
export const ONLINE_UNPAID_MINUTES = 30;

/** Online order details that only the server sets. */
export interface OrderExtras {
  customerPhone?: string;
  deliveryAddress?: string;
  deliveryFee?: number;
  /** Rejects the order when the items come to less (delivery minimum). */
  minSubtotal?: number;
}

@Injectable()
export class OrdersService implements OnModuleInit, OnModuleDestroy {
  private expiryTimer?: NodeJS.Timeout;

  constructor(
    private prisma: PrismaService,
    private ledger: StockLedgerService,
    private audit: AuditLogService,
    private storage: StorageService,
  ) {}

  onModuleInit() {
    // Clears abandoned online orders even when nobody opens the open-orders list.
    this.expiryTimer = setInterval(() => void this.expireUnpaidOnline(), 5 * 60_000);
    this.expiryTimer.unref();
  }

  onModuleDestroy() {
    clearInterval(this.expiryTimer);
  }

  // ------------------------------------------------------------------
  // Payment screenshots (scan to pay)
  // ------------------------------------------------------------------

  /**
   * Saves the customer's e-wallet payment screenshot on an unpaid order, replacing any earlier one.
   * Saved as a resized WebP. The file is temporary: it is deleted once the order is served and paid, or voided.
   */
  async setPaymentProof(id: string, file: Buffer) {
    const order = await this.prisma.order.findUnique({ where: { id } });
    if (!order) throw new NotFoundException('Order not found');
    if (order.paymentStatus !== 'UNPAID') throw new BadRequestException('This order is already settled');

    const uploaded = await this.storage.uploadImage(`payment-proofs/${id}`, file, SCREENSHOT);
    // Only attach while still unpaid, so a screenshot never outlives a paid or voided order.
    const saved = await this.prisma.order.updateMany({
      where: { id, paymentStatus: 'UNPAID' },
      data: { paymentProofUrl: uploaded.url },
    });
    if (saved.count === 0) {
      await this.storage.removeByUrl(uploaded.url);
      throw new BadRequestException('This order is already settled');
    }
    await this.storage.removeByUrl(order.paymentProofUrl);
    return { resized: uploaded.resized, bytes: uploaded.bytes };
  }

  /** Deletes the payment screenshot file and clears it from the order. Never throws. */
  private async clearPaymentProof(id: string) {
    const order = await this.prisma.order.findUnique({ where: { id }, select: { paymentProofUrl: true } });
    if (!order?.paymentProofUrl) return;
    await this.prisma.order.update({ where: { id }, data: { paymentProofUrl: null } });
    await this.storage.removeByUrl(order.paymentProofUrl);
  }

  // ------------------------------------------------------------------
  // Building lines
  // ------------------------------------------------------------------

  private async avgCostMap(): Promise<Map<string, number>> {
    const items = await this.prisma.stockItem.findMany({ select: { id: true, avgCost: true } });
    return new Map(items.map((i) => [i.id, Number(i.avgCost)]));
  }

  /**
   * Validates cart lines against the live menu and prices them.
   * Price = base price + chosen option deltas. Cost = ingredient usage x average cost.
   */
  private async buildLines(items: OrderItemDto[]) {
    const ids = [...new Set(items.map((i) => i.menuItemId))];
    const menuItems = await this.prisma.menuItem.findMany({
      where: { id: { in: ids } },
      include: MENU_ITEM_INCLUDE,
    });
    const byId = new Map(menuItems.map((m) => [m.id, m]));
    const costs = await this.avgCostMap();

    return items.map((line) => {
      const menuItem = byId.get(line.menuItemId);
      if (!menuItem || !menuItem.isActive) throw new BadRequestException('A menu item in this order no longer exists');
      if (!menuItem.isAvailable) throw new BadRequestException(`${menuItem.name} is not available right now`);

      const modifiers = this.resolveModifiers(menuItem, line.modifierIds ?? []);
      const unitPrice = round2(Number(menuItem.basePrice) + modifiers.reduce((s, m) => s + Number(m.priceDelta), 0));
      const unitCost = round4(usageCost(computeUsage(menuItem, modifiers), costs));
      const snapshot: ModifierSnapshot[] = modifiers.map((m) => ({
        modifierId: m.id,
        groupId: m.groupId,
        group: m.groupName,
        name: m.name,
        priceDelta: Number(m.priceDelta),
      }));

      return {
        menuItemId: menuItem.id,
        name: menuItem.name,
        quantity: line.quantity,
        unitPrice,
        lineTotal: round2(unitPrice * line.quantity),
        unitCost,
        modifiers: snapshot as unknown as Prisma.InputJsonValue,
        notes: line.notes?.trim() || null,
        needsBar: menuItem.needsBar,
      };
    });
  }

  /** Checks options belong to the item, one per single-choice group, and fills required defaults. */
  private resolveModifiers(menuItem: MenuItemFull, modifierIds: string[]) {
    const chosen = new Set(modifierIds);
    const result: Array<MenuItemFull['modifierGroups'][number]['modifierGroup']['modifiers'][number] & { groupName: string }> = [];
    const known = new Set<string>();

    for (const { modifierGroup: group } of menuItem.modifierGroups) {
      const picked = group.modifiers.filter((m) => chosen.has(m.id));
      picked.forEach((m) => known.add(m.id));
      if (group.selection === 'SINGLE' && picked.length > 1) {
        throw new BadRequestException(`${menuItem.name}: choose only one ${group.name}`);
      }
      if (group.required && picked.length === 0) {
        const fallback = group.modifiers.find((m) => m.isDefault);
        if (!fallback) throw new BadRequestException(`${menuItem.name}: choose a ${group.name}`);
        picked.push(fallback);
      }
      result.push(...picked.map((m) => ({ ...m, groupName: group.name })));
    }

    const unknown = modifierIds.filter((id) => !known.has(id));
    if (unknown.length) throw new BadRequestException(`${menuItem.name}: an option is not offered for this item`);
    return result;
  }

  private totalsFor(subtotal: number, discount: DiscountInput, deliveryFee = 0) {
    return computeTotals(subtotal, discount, deliveryFee);
  }

  private discountOf(order: { discountType: any; discountAmount: any; subtotal: any }): DiscountInput {
    // Promo is re-applied as a fixed amount when lines change; Senior/PWD recompute from the new subtotal.
    if (order.discountType === 'PROMO') {
      return { discountType: 'PROMO', promoAmount: Number(order.discountAmount) };
    }
    return { discountType: order.discountType };
  }

  // ------------------------------------------------------------------
  // Reads
  // ------------------------------------------------------------------

  async findAll(
    query: { from?: string; to?: string; paymentStatus?: PaymentStatus; source?: OrderSource; search?: string },
    pg: Pagination | null,
  ) {
    const seq = query.search ? Number(query.search.replace(/\D/g, '')) : NaN;
    const where: Prisma.OrderWhereInput = {
      createdAt: query.from ? shopRange(query.from, query.to) : undefined,
      paymentStatus: query.paymentStatus,
      source: query.source,
      ...(query.search
        ? {
            OR: [
              ...(Number.isFinite(seq) && seq > 0 ? [{ seq }] : []),
              { customerName: { contains: query.search, mode: 'insensitive' as const } },
              { customerPhone: { contains: query.search.replace(/[\s-]/g, '') } },
            ],
          }
        : {}),
    };
    const args = { where, include: ORDER_INCLUDE, orderBy: { createdAt: 'desc' as const } };
    if (!pg) return (await this.prisma.order.findMany({ ...args, take: 200 })).map(decorateOrder);
    const [data, total] = await this.prisma.$transaction([
      this.prisma.order.findMany({ ...args, skip: pg.skip, take: pg.take }),
      this.prisma.order.count({ where }),
    ]);
    return toPaginated(data.map(decorateOrder), total, pg);
  }

  async findOne(id: string) {
    const order = await this.prisma.order.findUnique({ where: { id }, include: ORDER_INCLUDE });
    if (!order) throw new NotFoundException('Order not found');
    return decorateOrder(order);
  }

  /** Unpaid orders: held carts, kiosk orders waiting at the counter, QR tables with an open tab, online orders. */
  async openOrders() {
    await this.expireUnpaidOnline();
    const orders = await this.prisma.order.findMany({
      where: { paymentStatus: 'UNPAID' },
      include: ORDER_INCLUDE,
      orderBy: { createdAt: 'asc' },
    });
    return orders.map(decorateOrder);
  }

  /** Barista queue: fired orders not yet served, plus today's stats. */
  async queue() {
    const today = startOfShopDay();
    const [active, servedToday, timed] = await Promise.all([
      this.prisma.order.findMany({
        where: { paymentStatus: { not: 'VOIDED' }, barStatus: { in: ['NEW', 'IN_PROGRESS', 'READY'] } },
        include: { items: true },
        orderBy: { firedAt: 'asc' },
      }),
      this.prisma.order.count({
        where: { paymentStatus: { not: 'VOIDED' }, servedAt: { gte: today }, firedAt: { not: null } },
      }),
      this.prisma.order.findMany({
        where: { firedAt: { gte: today }, readyAt: { not: null } },
        select: { firedAt: true, readyAt: true },
      }),
    ]);
    const waits = timed.map((o) => o.readyAt!.getTime() - o.firedAt!.getTime()).filter((ms) => ms >= 0);
    const avgWaitSeconds = waits.length ? Math.round(waits.reduce((a, b) => a + b, 0) / waits.length / 1000) : 0;

    const decorated = active.map((o) => ({
      ...decorateOrder(o),
      // Grab & go lines never reach the bar screen
      items: o.items.filter((i) => i.needsBar),
    }));
    return {
      new: decorated.filter((o) => o.barStatus === 'NEW'),
      inProgress: decorated.filter((o) => o.barStatus === 'IN_PROGRESS'),
      ready: decorated.filter((o) => o.barStatus === 'READY'),
      stats: { servedToday, avgWaitSeconds },
    };
  }

  // ------------------------------------------------------------------
  // Writes
  // ------------------------------------------------------------------

  /**
   * Deletes online orders nobody paid for: still unpaid, no payment screenshot, older than
   * ONLINE_UNPAID_MINUTES. They never reached the bar, so no stock was used. Never throws.
   */
  async expireUnpaidOnline() {
    try {
      await this.prisma.order.deleteMany({
        where: {
          source: 'ONLINE',
          paymentStatus: 'UNPAID',
          barStatus: 'NOT_SENT',
          paymentProofUrl: null,
          createdAt: { lt: new Date(Date.now() - ONLINE_UNPAID_MINUTES * 60_000) },
        },
      });
    } catch {
      // cleanup only: try again next time
    }
  }

  /**
   * Creates an UNPAID order. POS, kiosk and online orders wait (NOT_SENT) until paid;
   * QR table orders go to the bar straight away and are paid at the end.
   */
  async create(dto: CreateOrderDto, userId?: string, source: OrderSource = 'POS', extras: OrderExtras = {}) {
    const lines = await this.buildLines(dto.items);
    const subtotal = lines.reduce((s, l) => s + l.lineTotal, 0);
    if (extras.minSubtotal && subtotal + 0.001 < extras.minSubtotal) {
      throw new BadRequestException(`The minimum order for delivery is ₱${extras.minSubtotal.toFixed(2)}`);
    }
    const deliveryFee = round2(extras.deliveryFee ?? 0);
    const totals = this.totalsFor(subtotal, { discountType: 'NONE' }, deliveryFee);
    const costTotal = round2(lines.reduce((s, l) => s + l.unitCost * l.quantity, 0));

    const order = await this.prisma.$transaction(async (tx) => {
      const created = await tx.order.create({
        data: {
          type: dto.type,
          source,
          tableNo: dto.tableNo?.trim() || null,
          customerName: dto.customerName?.trim() || null,
          customerPhone: extras.customerPhone || null,
          deliveryAddress: extras.deliveryAddress?.trim() || null,
          deliveryFee,
          notes: dto.notes?.trim() || null,
          ...totals,
          costTotal,
          createdById: userId,
          items: { create: lines },
        },
        include: ORDER_INCLUDE,
      });
      if (source === 'QR') await this.fireTx(tx, created, userId);
      return created;
    });
    return this.findOne(order.id);
  }

  /** Edits a held order (not yet paid or sent to the bar). */
  async update(id: string, dto: UpdateOrderDto) {
    const order = await this.findOne(id);
    if (order.paymentStatus !== 'UNPAID' || order.barStatus !== 'NOT_SENT') {
      throw new BadRequestException('Only held orders that have not been sent to the bar can be edited');
    }

    const lines = dto.items ? await this.buildLines(dto.items) : null;
    const subtotal = lines ? lines.reduce((s, l) => s + l.lineTotal, 0) : Number(order.subtotal);
    const totals = this.totalsFor(subtotal, this.discountOf(order), Number(order.deliveryFee));

    await this.prisma.$transaction(async (tx) => {
      if (lines) await tx.orderItem.deleteMany({ where: { orderId: id } });
      await tx.order.update({
        where: { id },
        data: {
          type: dto.type,
          tableNo: dto.tableNo === undefined ? undefined : dto.tableNo?.trim() || null,
          customerName: dto.customerName === undefined ? undefined : dto.customerName?.trim() || null,
          notes: dto.notes === undefined ? undefined : dto.notes?.trim() || null,
          ...totals,
          ...(lines
            ? {
                costTotal: round2(lines.reduce((s, l) => s + l.unitCost * l.quantity, 0)),
                items: { create: lines },
              }
            : {}),
        },
      });
    });
    return this.findOne(id);
  }

  async applyDiscount(id: string, dto: DiscountDto, userId?: string) {
    const order = await this.findOne(id);
    if (order.paymentStatus !== 'UNPAID') throw new BadRequestException('Discounts can only change before payment');
    if (dto.discountType === 'PROMO' && !dto.promoPercent && !dto.promoAmount) {
      throw new BadRequestException('Enter a promo percent or amount');
    }
    const totals = this.totalsFor(Number(order.subtotal), dto, Number(order.deliveryFee));
    await this.prisma.order.update({ where: { id }, data: { discountType: dto.discountType, ...totals } });
    if (dto.discountType !== 'NONE') {
      await this.audit.log(userId, 'DISCOUNT', 'Order', id, { ...dto, amount: totals.discountAmount });
    }
    return this.findOne(id);
  }

  /** Takes payment in full, then sends the order to the bar if it has not been sent yet. */
  async pay(id: string, dto: PayOrderDto, userId?: string) {
    const order = await this.findOne(id);
    if (order.paymentStatus !== 'UNPAID') throw new BadRequestException('This order is already settled');

    const due = Number(order.total);
    const tendered = round2(dto.tendered ?? due);
    if (tendered + 0.001 < due) {
      throw new BadRequestException(`Amount received is short by ₱${(due - tendered).toFixed(2)}`);
    }
    if (dto.method !== 'CASH' && tendered !== round2(due)) {
      throw new BadRequestException('Card and e-wallet payments must equal the amount due');
    }

    await this.prisma.$transaction(async (tx) => {
      // Guard against double-charging from two tills.
      const claimed = await tx.order.updateMany({
        where: { id, paymentStatus: 'UNPAID' },
        data: { paymentStatus: 'PAID', paidAt: new Date() },
      });
      if (claimed.count === 0) throw new ConflictException('This order was just settled on another device');

      await tx.payment.create({
        data: {
          orderId: id,
          method: dto.method,
          amount: due,
          tendered,
          change: round2(tendered - due),
          reference: dto.reference?.trim() || null,
          receivedById: userId,
        },
      });

      if (order.barStatus === 'NOT_SENT') await this.fireTx(tx, order, userId);
    });
    // Served before payment (table orders), or grab & go served the moment it is paid.
    if ((await this.prisma.order.findUnique({ where: { id }, select: { barStatus: true } }))?.barStatus === 'SERVED') {
      await this.clearPaymentProof(id);
    }
    return this.findOne(id);
  }

  /**
   * Sends an order to the bar: deducts ingredients/packaging (SALE movements) and
   * queues it. Orders with only grab & go items are marked served immediately.
   * Direct-tracked items (pastries, bottled drinks) must be in stock; recipe
   * ingredients may go negative so a miscount never blocks a sale.
   */
  private async fireTx(tx: Prisma.TransactionClient, order: { id: string; seq: number; items: OrderFull['items'] }, userId?: string) {
    const menuIds = [...new Set(order.items.map((i) => i.menuItemId))];
    const modifierIds = [
      ...new Set(order.items.flatMap((i) => (i.modifiers as unknown as ModifierSnapshot[]).map((m) => m.modifierId))),
    ];
    const [menuItems, modifiers] = await Promise.all([
      tx.menuItem.findMany({ where: { id: { in: menuIds } }, include: { recipeLines: true } }),
      tx.modifier.findMany({ where: { id: { in: modifierIds } }, include: { stockRules: true } }),
    ]);
    const menuById = new Map(menuItems.map((m) => [m.id, m]));
    const modById = new Map(modifiers.map((m) => [m.id, m]));

    const totalUsage = new Map<string, number>();
    const directIds = new Set<string>();
    for (const line of order.items) {
      const menuItem = menuById.get(line.menuItemId);
      if (!menuItem) continue;
      if (menuItem.stockTracking === 'DIRECT' && menuItem.directStockItemId) directIds.add(menuItem.directStockItemId);
      const mods = (line.modifiers as unknown as ModifierSnapshot[])
        .map((s) => modById.get(s.modifierId))
        .filter((m): m is NonNullable<typeof m> => !!m);
      for (const [stockItemId, qty] of computeUsage(menuItem, mods)) {
        totalUsage.set(stockItemId, (totalUsage.get(stockItemId) ?? 0) + qty * line.quantity);
      }
    }

    for (const [stockItemId, qty] of totalUsage) {
      await this.ledger.applyTx(
        tx,
        {
          stockItemId,
          movementType: 'SALE',
          quantity: -round4(qty),
          referenceType: 'ORDER',
          referenceId: order.id,
          remarks: `Order ${orderNumber(order.seq)}`,
          preventNegative: directIds.has(stockItemId),
        },
        userId,
      );
    }

    const needsBar = order.items.some((i) => i.needsBar);
    const now = new Date();
    await tx.order.update({
      where: { id: order.id },
      data: {
        stockDeducted: true,
        firedAt: now,
        barStatus: needsBar ? 'NEW' : 'SERVED',
        servedAt: needsBar ? null : now,
      },
    });
  }

  async setBarStatus(id: string, dto: BarStatusDto) {
    const order = await this.findOne(id);
    if (order.paymentStatus === 'VOIDED') throw new BadRequestException('This order was voided');
    if (order.barStatus === 'NOT_SENT') throw new BadRequestException('This order has not been sent to the bar');

    const from = BAR_FLOW.indexOf(order.barStatus);
    const to = BAR_FLOW.indexOf(dto.status);
    // Forward any number of steps, or back one step to undo a mis-tap.
    if (to === from || to < from - 1) throw new BadRequestException('Invalid status change');

    const now = new Date();
    const stamps: Prisma.OrderUpdateInput = {};
    if (to >= 1 && !order.startedAt) stamps.startedAt = now;
    if (to >= 2 && !order.readyAt) stamps.readyAt = now;
    if (to >= 3) stamps.servedAt = now;
    if (to < 3) stamps.servedAt = null;
    if (to < 2) stamps.readyAt = null;
    if (to < 1) stamps.startedAt = null;

    await this.prisma.order.update({ where: { id }, data: { barStatus: dto.status, ...stamps } });
    // Table orders can be served before they are paid: keep the screenshot until the cashier has settled it.
    if (dto.status === 'SERVED' && order.paymentStatus === 'PAID') await this.clearPaymentProof(id);
    return this.findOne(id);
  }

  /** Voids an order. Stock already deducted is returned to the shelf (VOID_RETURN). */
  async void(id: string, reason: string, userId?: string) {
    const order = await this.findOne(id);
    if (order.paymentStatus === 'VOIDED') throw new BadRequestException('Order is already voided');

    await this.prisma.$transaction(async (tx) => {
      if (order.stockDeducted) {
        const sales = await tx.stockMovement.findMany({
          where: { referenceType: 'ORDER', referenceId: id, movementType: 'SALE' },
        });
        for (const m of sales) {
          await this.ledger.applyTx(
            tx,
            {
              stockItemId: m.stockItemId,
              movementType: 'VOID_RETURN',
              quantity: -Number(m.quantity),
              unitCost: m.unitCost === null ? undefined : Number(m.unitCost),
              referenceType: 'ORDER',
              referenceId: id,
              remarks: `Void ${order.number}: ${reason}`,
            },
            userId,
          );
        }
      }
      await tx.order.update({
        where: { id },
        data: { paymentStatus: 'VOIDED', voidedAt: new Date(), voidReason: reason },
      });
    });
    await this.audit.log(userId, 'VOID', 'Order', id, {
      number: order.number,
      reason,
      wasPaid: order.paymentStatus === 'PAID',
      total: Number(order.total),
    });
    await this.clearPaymentProof(id);
    return this.findOne(id);
  }

  /** Discards a held cart that was never paid or sent. */
  async remove(id: string) {
    const order = await this.findOne(id);
    if (order.paymentStatus !== 'UNPAID' || order.barStatus !== 'NOT_SENT') {
      throw new BadRequestException('Only held orders can be discarded. Void it instead.');
    }
    await this.prisma.order.delete({ where: { id } });
    await this.storage.removeByUrl(order.paymentProofUrl);
    return { success: true };
  }
}
