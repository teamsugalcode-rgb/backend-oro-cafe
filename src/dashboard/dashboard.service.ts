import { Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { ReportsService } from '../reports/reports.service';
import { decorateStockItem } from '../stock-items/stock-items.service';
import { decorateOrder } from '../orders/orders.service';

@Injectable()
export class DashboardService {
  constructor(
    private prisma: PrismaService,
    private reports: ReportsService,
  ) {}

  async getSummary() {
    const [today, openOrders, queue, stockItems, recentOrders] = await Promise.all([
      this.reports.sales(),
      this.prisma.order.count({ where: { paymentStatus: 'UNPAID' } }),
      this.prisma.order.groupBy({
        by: ['barStatus'],
        where: { paymentStatus: { not: 'VOIDED' }, barStatus: { in: ['NEW', 'IN_PROGRESS', 'READY'] } },
        _count: true,
      }),
      this.prisma.stockItem.findMany({ where: { isActive: true }, orderBy: { name: 'asc' } }),
      this.prisma.order.findMany({
        where: { paymentStatus: { in: ['PAID', 'VOIDED'] } },
        orderBy: { createdAt: 'desc' },
        take: 8,
        include: { items: { select: { quantity: true } } },
      }),
    ]);

    const lowStock = stockItems
      .map(decorateStockItem)
      .filter((i) => i.isLow || i.isOut || i.expiresSoon)
      .slice(0, 10);
    const q = (s: string) => queue.find((g) => g.barStatus === s)?._count ?? 0;

    return {
      today: {
        ...today.totals,
        byHour: today.byHour,
        byPayment: today.byPayment,
        topItems: today.topItems.slice(0, 5),
      },
      openOrders,
      queue: { new: q('NEW'), inProgress: q('IN_PROGRESS'), ready: q('READY') },
      lowStock,
      recentOrders: recentOrders.map(decorateOrder),
    };
  }
}
