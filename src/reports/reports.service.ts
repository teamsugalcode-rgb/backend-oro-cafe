import { Injectable } from '@nestjs/common';
import { MovementType } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { round2 } from '../common/money';
import { shopDateString, shopHour, shopRange } from '../common/dates';

@Injectable()
export class ReportsService {
  constructor(private prisma: PrismaService) {}

  /** Sales for paid orders, by payment date (shop time). Dates are inclusive 'YYYY-MM-DD'. */
  async sales(from?: string, to?: string) {
    const range = shopRange(from, to);
    const [orders, voided] = await Promise.all([
      this.prisma.order.findMany({
        where: { paymentStatus: 'PAID', paidAt: range },
        include: {
          items: { include: { menuItem: { include: { category: true } } } },
          payments: true,
        },
      }),
      this.prisma.order.findMany({
        where: { paymentStatus: 'VOIDED', voidedAt: range, paidAt: { not: null } },
        select: { total: true },
      }),
    ]);

    const sum = (f: (o: (typeof orders)[number]) => number) => round2(orders.reduce((s, o) => s + f(o), 0));
    const net = sum((o) => Number(o.total));
    const cost = sum((o) => Number(o.costTotal));
    // Profit is measured on sales after discounts.
    const grossProfit = round2(net - cost);

    const byDay = new Map<string, { date: string; orders: number; net: number; cost: number; profit: number }>();
    const byHour = Array.from({ length: 24 }, (_, hour) => ({ hour, orders: 0, net: 0 }));
    const byPayment = new Map<string, { method: string; count: number; amount: number }>();
    const bySource = new Map<string, { source: string; orders: number; net: number }>();
    const byType = new Map<string, { type: string; orders: number; net: number }>();
    const items = new Map<
      string,
      { menuItemId: string; name: string; category: string; quantity: number; revenue: number; netSales: number; cost: number; profit: number }
    >();
    const categories = new Map<string, { category: string; quantity: number; revenue: number; netSales: number; cost: number; profit: number }>();

    for (const o of orders) {
      const total = Number(o.total);
      const orderCost = Number(o.costTotal);
      // Share of the order's discounted item sales that each peso of list price earns.
      // A delivery fee is not item sales, so it is taken out first.
      const subtotal = Number(o.subtotal);
      const itemsNet = total - Number(o.deliveryFee);
      const netFactor = subtotal > 0 ? itemsNet / subtotal : 0;

      const day = shopDateString(o.paidAt!);
      const d = byDay.get(day) ?? { date: day, orders: 0, net: 0, cost: 0, profit: 0 };
      d.orders += 1;
      d.net += total;
      d.cost += orderCost;
      d.profit += total - orderCost;
      byDay.set(day, d);

      const h = byHour[shopHour(o.paidAt!)];
      h.orders += 1;
      h.net += total;

      for (const p of o.payments) {
        const e = byPayment.get(p.method) ?? { method: p.method, count: 0, amount: 0 };
        e.count += 1;
        e.amount += Number(p.amount);
        byPayment.set(p.method, e);
      }

      const s = bySource.get(o.source) ?? { source: o.source, orders: 0, net: 0 };
      s.orders += 1;
      s.net += total;
      bySource.set(o.source, s);

      const t = byType.get(o.type) ?? { type: o.type, orders: 0, net: 0 };
      t.orders += 1;
      t.net += total;
      byType.set(o.type, t);

      for (const i of o.items) {
        const cat = i.menuItem.category.name;
        const it = items.get(i.menuItemId) ?? {
          menuItemId: i.menuItemId,
          name: i.name,
          category: cat,
          quantity: 0,
          revenue: 0,
          netSales: 0,
          cost: 0,
          profit: 0,
        };
        const lineNet = Number(i.lineTotal) * netFactor;
        const lineCost = Number(i.unitCost) * i.quantity;
        it.quantity += i.quantity;
        it.revenue += Number(i.lineTotal);
        it.netSales += lineNet;
        it.cost += lineCost;
        it.profit += lineNet - lineCost;
        items.set(i.menuItemId, it);

        const c = categories.get(cat) ?? { category: cat, quantity: 0, revenue: 0, netSales: 0, cost: 0, profit: 0 };
        c.quantity += i.quantity;
        c.revenue += Number(i.lineTotal);
        c.netSales += lineNet;
        c.cost += lineCost;
        c.profit += lineNet - lineCost;
        categories.set(cat, c);
      }
    }

    const r = <T extends Record<string, any>>(rows: T[], keys: (keyof T)[]) =>
      rows.map((row) => {
        const out: any = { ...row };
        for (const k of keys) out[k] = round2(out[k]);
        return out as T;
      });

    return {
      range: { from: shopDateString(range.gte), to: shopDateString(new Date(range.lt.getTime() - 1)) },
      totals: {
        orders: orders.length,
        itemsSold: orders.reduce((s, o) => s + o.items.reduce((a, i) => a + i.quantity, 0), 0),
        gross: sum((o) => Number(o.subtotal)),
        discounts: sum((o) => Number(o.discountAmount)),
        deliveryFees: sum((o) => Number(o.deliveryFee)),
        net,
        cost,
        grossProfit,
        marginPct: net > 0 ? round2((grossProfit / net) * 100) : 0,
        foodCostPct: net > 0 ? round2((cost / net) * 100) : 0,
        avgProfitPerOrder: orders.length ? round2(grossProfit / orders.length) : 0,
        avgTicket: orders.length ? round2(net / orders.length) : 0,
        voids: voided.length,
        voidedValue: round2(voided.reduce((s, v) => s + Number(v.total), 0)),
      },
      byDay: r([...byDay.values()].sort((a, b) => a.date.localeCompare(b.date)), ['net', 'cost', 'profit']),
      byHour: r(byHour, ['net']),
      byPayment: r([...byPayment.values()].sort((a, b) => b.amount - a.amount), ['amount']),
      bySource: r([...bySource.values()], ['net']),
      byType: r([...byType.values()], ['net']),
      topItems: r(
        [...items.values()].sort((a, b) => b.quantity - a.quantity || b.revenue - a.revenue),
        ['revenue', 'netSales', 'cost', 'profit'],
      ),
      byCategory: r([...categories.values()].sort((a, b) => b.revenue - a.revenue), ['revenue', 'netSales', 'cost', 'profit']),
    };
  }

  /** Stock movement totals by type (value at movement cost), with the waste log. */
  async inventory(from?: string, to?: string) {
    const range = shopRange(from, to);
    const movements = await this.prisma.stockMovement.findMany({
      where: { createdAt: range },
      include: {
        stockItem: { select: { id: true, name: true, unit: true } },
        createdBy: { select: { fullName: true } },
      },
      orderBy: { createdAt: 'desc' },
    });

    const byType = new Map<MovementType, { type: MovementType; entries: number; value: number }>();
    const usage = new Map<string, { stockItemId: string; name: string; unit: string; used: number; value: number }>();
    for (const m of movements) {
      const qty = Number(m.quantity);
      const value = qty * Number(m.unitCost ?? 0);
      const t = byType.get(m.movementType) ?? { type: m.movementType, entries: 0, value: 0 };
      t.entries += 1;
      t.value += value;
      byType.set(m.movementType, t);

      if (m.movementType === 'SALE' || m.movementType === 'VOID_RETURN') {
        const u = usage.get(m.stockItemId) ?? {
          stockItemId: m.stockItemId,
          name: m.stockItem.name,
          unit: m.stockItem.unit,
          used: 0,
          value: 0,
        };
        u.used -= qty;
        u.value -= value;
        usage.set(m.stockItemId, u);
      }
    }

    return {
      byType: [...byType.values()].map((t) => ({ ...t, value: round2(t.value) })),
      usage: [...usage.values()]
        .map((u) => ({ ...u, used: Math.round(u.used * 1000) / 1000, value: round2(u.value) }))
        .sort((a, b) => b.value - a.value),
      waste: movements
        .filter((m) => m.movementType === 'WASTE')
        .map((m) => ({
          id: m.id,
          createdAt: m.createdAt,
          stockItem: m.stockItem,
          quantity: -Number(m.quantity),
          value: round2(-Number(m.quantity) * Number(m.unitCost ?? 0)),
          reason: m.remarks,
          by: m.createdBy?.fullName ?? null,
        })),
    };
  }
}
