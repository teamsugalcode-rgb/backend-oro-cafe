import { Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { UpdateSettingDto } from './dto/update-setting.dto';
import { StorageService } from '../storage/storage.service';
import { QR_CODE } from '../storage/image-fit';

/** Defaults used until a value is saved in Settings. */
export const SETTING_DEFAULTS: Record<string, string> = {
  shop_name: 'ORO Cafe Kitchen',
  shop_tagline: 'Order here, pay here, pick up at the bar',
  shop_address: '',
  shop_tin: '',
  receipt_footer: 'Thank you for visiting!',
  kiosk_enabled: 'true',
  qr_ordering_enabled: 'true',
  payment_qr_url: '', // shop's GCash / Maya QR image customers scan to pay at the kiosk
  online_ordering_enabled: 'false', // order from home at /online (needs payment_qr_url: online orders are prepaid)
  delivery_enabled: 'true',
  delivery_fee: '50',
  delivery_min_order: '0',
  delivery_area: '', // e.g. "Within 3 km of the shop"
};

/** Keys safe to expose on unauthenticated customer screens. */
export const PUBLIC_SETTING_KEYS = [
  'shop_name',
  'shop_tagline',
  'shop_address',
  'shop_tin',
  'receipt_footer',
  'kiosk_enabled',
  'qr_ordering_enabled',
  'payment_qr_url',
  'online_ordering_enabled',
  'delivery_enabled',
  'delivery_fee',
  'delivery_min_order',
  'delivery_area',
];

@Injectable()
export class SettingsService {
  constructor(
    private prisma: PrismaService,
    private storage: StorageService,
  ) {}

  /** Saves the shop's GCash / Maya QR image (saved as a lossless WebP) and replaces the previous one. */
  async setPaymentQr(file: Buffer) {
    const previous = await this.get('payment_qr_url');
    const uploaded = await this.storage.uploadImage('settings/payment-qr', file, QR_CODE);
    await this.upsert({ key: 'payment_qr_url', value: uploaded.url });
    await this.storage.removeByUrl(previous);
    return { url: uploaded.url, resized: uploaded.resized, bytes: uploaded.bytes };
  }

  async removePaymentQr() {
    const previous = await this.get('payment_qr_url');
    await this.upsert({ key: 'payment_qr_url', value: '' });
    await this.storage.removeByUrl(previous);
    return { url: '' };
  }

  async findAll() {
    const rows = await this.prisma.setting.findMany({ orderBy: { key: 'asc' } });
    const saved = new Map(rows.map((r) => [r.key, r]));
    const defaults = Object.keys(SETTING_DEFAULTS)
      .filter((k) => !saved.has(k))
      .map((key) => ({ id: null, key, value: SETTING_DEFAULTS[key] }));
    return [...rows, ...defaults].sort((a, b) => a.key.localeCompare(b.key));
  }

  async getMap(keys?: string[]): Promise<Record<string, string>> {
    const rows = await this.prisma.setting.findMany(keys ? { where: { key: { in: keys } } } : undefined);
    const map: Record<string, string> = {};
    for (const k of keys ?? Object.keys(SETTING_DEFAULTS)) map[k] = SETTING_DEFAULTS[k] ?? '';
    for (const r of rows) map[r.key] = r.value;
    return map;
  }

  async get(key: string): Promise<string> {
    const row = await this.prisma.setting.findUnique({ where: { key } });
    return row?.value ?? SETTING_DEFAULTS[key] ?? '';
  }

  upsert(dto: UpdateSettingDto) {
    return this.prisma.setting.upsert({
      where: { key: dto.key },
      update: { value: dto.value },
      create: { key: dto.key, value: dto.value },
    });
  }
}
