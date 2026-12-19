import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { SettingsService, PUBLIC_SETTING_KEYS } from '../settings/settings.service';
import { MenuService } from '../menu/menu.service';
import { OrdersService, orderNumber } from '../orders/orders.service';
import { OnlineOrderDto, PH_MOBILE, PublicOrderDto } from '../orders/dto/order.dto';
import { startOfShopDay } from '../common/dates';
import { round2 } from '../common/money';

/** Most items in one online order. */
const ONLINE_MAX_ITEMS = 30;
/** Most online orders one phone number can have waiting for payment. */
const ONLINE_MAX_WAITING_PER_PHONE = 2;
/** Most unpaid online orders (no screenshot yet) the shop holds at once. */
const ONLINE_MAX_UNPAID = 30;

/** "0917 123-4567" / "+639171234567" → "09171234567"; null when it is not a PH mobile number. */
export function normalizePhone(raw: string): string | null {
  const compact = (raw ?? '').replace(/[\s\-().]/g, '');
  if (!PH_MOBILE.test(compact)) return null;
  return compact.replace(/^\+?63/, '0');
}

const money = (v: string) => {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? round2(n) : 0;
};
import { CustomerAccessService } from '../customer-access/customer-access.service';

@Injectable()
export class PublicService {
  constructor(
    private prisma: PrismaService,
    private settings: SettingsService,
    private menu: MenuService,
    private orders: OrdersService,
    private access: CustomerAccessService,
  ) {}

  shop() {
    return this.settings.getMap(PUBLIC_SETTING_KEYS);
  }

  /** Customer-safe menu: no costs, recipes or stock rules. */
  async menuForCustomers() {
    const [categories, items] = await Promise.all([this.menu.listCategories(), this.menu.listItems({})]);
    return {
      categories: categories.map((c) => ({ id: c.id, name: c.name })),
      items: items.map((i) => ({
        id: i.id,
        name: i.name,
        description: i.description,
        imageUrl: i.imageUrl, // menu photo only; recipe photo stays staff-only
        categoryId: i.categoryId,
        basePrice: Number(i.basePrice),
        soldOut: i.stock.soldOut,
        left: i.stock.left,
        modifierGroups: i.modifierGroups.map((g) => ({
          id: g.id,
          name: g.name,
          selection: g.selection,
          required: g.required,
          modifiers: g.modifiers.map((m) => ({
            id: m.id,
            name: m.name,
            priceDelta: Number(m.priceDelta),
            isDefault: m.isDefault,
          })),
        })),
      })),
    };
  }

  async table(token: string) {
    const table = await this.access.tableForToken(token);
    if (!table) throw new NotFoundException('This table QR code is no longer valid');
    return { label: table.label };
  }

  async kiosk(key?: string) {
    const device = await this.access.kioskForKey(key);
    return { paired: !!device, name: device?.name ?? null };
  }

  /**
   * Kiosk orders must come from a paired tablet; table orders must carry a valid table QR token.
   * The table number is always the one the token belongs to, whatever the client sends.
   */
  async placeOrder(dto: PublicOrderDto, kioskKey?: string) {
    const s = await this.settings.getMap(['kiosk_enabled', 'qr_ordering_enabled']);
    const { tableToken, source, ...order } = dto;
    let tableNo: string | undefined;
    if (source === 'KIOSK') {
      if (s.kiosk_enabled !== 'true') throw new ForbiddenException('Kiosk ordering is turned off');
      await this.access.requireKiosk(kioskKey);
    } else {
      if (s.qr_ordering_enabled !== 'true') throw new ForbiddenException('Table ordering is turned off');
      if (!tableToken) throw new BadRequestException('Please scan the QR code on your table');
      tableNo = (await this.access.requireTable(tableToken)).label;
    }
    const created = await this.orders.create(
      { ...order, tableNo, type: source === 'QR' ? 'DINE_IN' : order.type, notes: undefined },
      undefined,
      source,
    );
    return this.toCustomerView(created);
  }

  /**
   * Ordering from home (pick up or delivery). Anyone on the internet can reach this, so:
   * the order only reaches the bar once a cashier confirms the customer's e-wallet payment;
   * orders without a payment screenshot are deleted after 30 minutes; one phone number may
   * have at most 2 orders waiting for payment; and the shop has a cap on unpaid online orders.
   */
  async placeOnlineOrder(dto: OnlineOrderDto) {
    if (dto.website?.trim()) throw new BadRequestException('Could not place the order. Please try again.');
    const s = await this.settings.getMap([
      'online_ordering_enabled',
      'payment_qr_url',
      'delivery_enabled',
      'delivery_fee',
      'delivery_min_order',
    ]);
    if (s.online_ordering_enabled !== 'true' || !s.payment_qr_url) {
      throw new ForbiddenException('Online ordering is closed right now');
    }

    const phone = normalizePhone(dto.customerPhone);
    if (!phone) throw new BadRequestException('Enter a valid mobile number, e.g. 0917 123 4567');
    if (dto.items.reduce((n, i) => n + i.quantity, 0) > ONLINE_MAX_ITEMS) {
      throw new BadRequestException(`Online orders are limited to ${ONLINE_MAX_ITEMS} items. For bigger orders, please call the shop.`);
    }

    let deliveryAddress: string | undefined;
    let deliveryFee = 0;
    let minSubtotal = 0;
    if (dto.type === 'DELIVERY') {
      if (s.delivery_enabled !== 'true') throw new ForbiddenException('Delivery is not available right now. You can still order for pick up.');
      deliveryAddress = dto.deliveryAddress?.trim();
      if (!deliveryAddress || deliveryAddress.length < 5) throw new BadRequestException('Enter your full delivery address');
      deliveryFee = money(s.delivery_fee);
      minSubtotal = money(s.delivery_min_order);
    }

    await this.orders.expireUnpaidOnline();
    const waiting = { source: 'ONLINE' as const, paymentStatus: 'UNPAID' as const, barStatus: 'NOT_SENT' as const };
    const [samePhone, unpaid] = await Promise.all([
      this.prisma.order.count({ where: { ...waiting, customerPhone: phone } }),
      this.prisma.order.count({ where: { ...waiting, paymentProofUrl: null } }),
    ]);
    if (samePhone >= ONLINE_MAX_WAITING_PER_PHONE) {
      throw new BadRequestException(
        `You already have ${samePhone} orders waiting for payment. Please pay for those first, or contact the shop.`,
      );
    }
    if (unpaid >= ONLINE_MAX_UNPAID) {
      throw new ForbiddenException('We’re getting a lot of orders right now. Please try again in a few minutes.');
    }

    const order = await this.orders.create(
      { type: dto.type, customerName: dto.customerName, notes: dto.notes, items: dto.items },
      undefined,
      'ONLINE',
      { customerPhone: phone, deliveryAddress, deliveryFee, minSubtotal },
    );
    return this.toCustomerView(order);
  }

  async orderStatus(id: string) {
    const order = await this.prisma.order.findUnique({ where: { id }, include: { items: true } });
    if (!order) throw new NotFoundException('Order not found');
    return this.toCustomerView(order);
  }

  /** Scan to pay: attaches the customer's payment screenshot for the cashier to check. */
  async uploadPaymentProof(id: string, file: Buffer) {
    const order = await this.prisma.order.findUnique({ where: { id }, select: { source: true } });
    if (!order) throw new NotFoundException('Order not found');
    if (order.source === 'POS') throw new ForbiddenException('Payment screenshots are only for kiosk and table orders');
    const saved = await this.orders.setPaymentProof(id, file);
    return { ...(await this.orderStatus(id)), resized: saved.resized, bytes: saved.bytes };
  }

  /** TV board: today's orders being prepared and ready for pickup. */
  async board() {
    const orders = await this.prisma.order.findMany({
      where: {
        paymentStatus: { not: 'VOIDED' },
        barStatus: { in: ['NEW', 'IN_PROGRESS', 'READY'] },
        firedAt: { gte: startOfShopDay() },
      },
      orderBy: { firedAt: 'asc' },
      select: { seq: true, barStatus: true, customerName: true, tableNo: true, type: true, readyAt: true },
    });
    const view = (o: (typeof orders)[number]) => ({
      number: String(o.seq).padStart(4, '0'),
      label: o.tableNo ? `Table ${o.tableNo}` : o.customerName ? o.customerName.split(' ')[0] : null,
      type: o.type,
    });
    return {
      preparing: orders.filter((o) => o.barStatus !== 'READY').map(view),
      ready: orders
        .filter((o) => o.barStatus === 'READY')
        .sort((a, b) => (b.readyAt?.getTime() ?? 0) - (a.readyAt?.getTime() ?? 0))
        .map(view),
    };
  }

  private toCustomerView(order: any) {
    return {
      id: order.id,
      number: orderNumber(order.seq),
      type: order.type,
      source: order.source,
      tableNo: order.tableNo,
      paymentStatus: order.paymentStatus,
      barStatus: order.barStatus,
      paymentProofUploaded: !!order.paymentProofUrl, // the URL itself stays staff-only
      subtotal: Number(order.subtotal),
      deliveryFee: Number(order.deliveryFee),
      total: Number(order.total),
      createdAt: order.createdAt,
      items: order.items.map((i: any) => ({
        name: i.name,
        quantity: i.quantity,
        unitPrice: Number(i.unitPrice),
        lineTotal: Number(i.lineTotal),
        modifiers: (i.modifiers as any[]).map((m) => m.name),
      })),
    };
  }
}
