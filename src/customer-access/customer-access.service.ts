import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { createHash, randomBytes } from 'crypto';
import { PrismaService } from '../prisma/prisma.service';
import { AuditLogService } from '../audit-log/audit-log.service';

/** Header the paired kiosk sends with every order. */
export const KIOSK_KEY_HEADER = 'x-kiosk-key';

const newToken = (bytes: number) => randomBytes(bytes).toString('base64url');
const hashKey = (key: string) => createHash('sha256').update(key).digest('hex');
/** Table labels sort as numbers where they are numbers: 1, 2, 10, then "Patio". */
const byLabel = (a: { label: string }, b: { label: string }) =>
  a.label.localeCompare(b.label, undefined, { numeric: true, sensitivity: 'base' });

/**
 * Who may place customer orders: tables by the token printed in their QR code,
 * kiosks by a device key handed out when a manager pairs the tablet.
 */
@Injectable()
export class CustomerAccessService {
  constructor(
    private prisma: PrismaService,
    private audit: AuditLogService,
  ) {}

  // ---------- Tables ----------

  async listTables() {
    const tables = await this.prisma.diningTable.findMany();
    return tables.sort(byLabel);
  }

  /** Sets the shop to tables 1..count: adds missing ones, removes numbered tables above count. */
  async setTableCount(count: number, userId?: string) {
    const existing = await this.prisma.diningTable.findMany({ select: { id: true, label: true } });
    const have = new Set(existing.map((t) => t.label));
    const toAdd = Array.from({ length: count }, (_, i) => String(i + 1)).filter((l) => !have.has(l));
    const toRemove = existing.filter((t) => /^\d+$/.test(t.label) && Number(t.label) > count).map((t) => t.id);
    await this.prisma.$transaction([
      this.prisma.diningTable.deleteMany({ where: { id: { in: toRemove } } }),
      this.prisma.diningTable.createMany({ data: toAdd.map((label) => ({ label, token: newToken(16) })) }),
    ]);
    await this.audit.log(userId, 'UPDATE', 'DiningTable', undefined, { count, added: toAdd.length, removed: toRemove.length });
    return this.listTables();
  }

  /** New token for one table, or every table: the old printed QR codes stop working. */
  async rotateTables(id: string | undefined, userId?: string) {
    const tables = await this.prisma.diningTable.findMany({ where: id ? { id } : undefined, select: { id: true } });
    if (id && !tables.length) throw new NotFoundException('Table not found');
    const now = new Date();
    await this.prisma.$transaction(
      tables.map((t) => this.prisma.diningTable.update({ where: { id: t.id }, data: { token: newToken(16), rotatedAt: now } })),
    );
    await this.audit.log(userId, 'ROTATE_QR', 'DiningTable', id, { tables: tables.length });
    return this.listTables();
  }

  /** The table a QR token belongs to, or null when the code is unknown or was replaced. */
  async tableForToken(token: string | undefined) {
    if (!token || token.length > 64) return null;
    return this.prisma.diningTable.findUnique({ where: { token }, select: { label: true } });
  }

  async requireTable(token: string | undefined) {
    const table = await this.tableForToken(token);
    if (!table) throw new ForbiddenException('This table QR code is no longer valid. Please ask our staff for help.');
    return table;
  }

  // ---------- Kiosk devices ----------

  listKiosks() {
    return this.prisma.kioskDevice.findMany({
      orderBy: { createdAt: 'asc' },
      select: { id: true, name: true, keyPrefix: true, createdAt: true, lastSeenAt: true },
    });
  }

  /** Pairs a new kiosk. The key is returned this once and never stored in plain form. */
  async createKiosk(name: string, userId?: string) {
    const trimmed = name.trim();
    if (!trimmed) throw new BadRequestException('Give the kiosk a name');
    const key = `kio_${newToken(32)}`;
    const device = await this.prisma.kioskDevice.create({
      data: { name: trimmed, keyHash: hashKey(key), keyPrefix: key.slice(0, 10), createdById: userId },
      select: { id: true, name: true, keyPrefix: true, createdAt: true, lastSeenAt: true },
    });
    await this.audit.log(userId, 'CREATE', 'KioskDevice', device.id, { name: device.name });
    return { device, key };
  }

  async removeKiosk(id: string, userId?: string) {
    const device = await this.prisma.kioskDevice.findUnique({ where: { id } });
    if (!device) throw new NotFoundException('Kiosk not found');
    await this.prisma.kioskDevice.delete({ where: { id } });
    await this.audit.log(userId, 'DELETE', 'KioskDevice', id, { name: device.name });
    return { ok: true };
  }

  /** The paired kiosk for a key, or null. Marks it as seen (at most once a minute). */
  async kioskForKey(key: string | undefined) {
    if (!key || key.length > 128) return null;
    const device = await this.prisma.kioskDevice.findUnique({ where: { keyHash: hashKey(key) } });
    if (!device) return null;
    if (!device.lastSeenAt || Date.now() - device.lastSeenAt.getTime() > 60_000) {
      await this.prisma.kioskDevice.update({ where: { id: device.id }, data: { lastSeenAt: new Date() } });
    }
    return { id: device.id, name: device.name };
  }

  async requireKiosk(key: string | undefined) {
    const device = await this.kioskForKey(key);
    if (!device) throw new ForbiddenException('This screen is not set up as a kiosk. Please order at the counter.');
    return device;
  }
}
