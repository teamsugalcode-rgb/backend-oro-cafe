/**
 * The shop runs on Philippine time (UTC+8, no DST). Servers (Render) run on UTC,
 * so "today" and date-range filters are computed against Manila midnight.
 */
export const SHOP_UTC_OFFSET = '+08:00';

/** 'YYYY-MM-DD' for the given instant, in shop time. */
export function shopDateString(d: Date = new Date()): string {
  const shifted = new Date(d.getTime() + 8 * 60 * 60 * 1000);
  return shifted.toISOString().slice(0, 10);
}

/** Start of a shop-local day ('YYYY-MM-DD') as a UTC instant. */
export function startOfShopDay(date?: string): Date {
  const day = date || shopDateString();
  return new Date(`${day}T00:00:00${SHOP_UTC_OFFSET}`);
}

/** Exclusive end (next midnight) of a shop-local day. */
export function endOfShopDay(date?: string): Date {
  const start = startOfShopDay(date);
  return new Date(start.getTime() + 24 * 60 * 60 * 1000);
}

/** Inclusive from/to 'YYYY-MM-DD' strings -> [gte, lt) range. Defaults to today. */
export function shopRange(from?: string, to?: string) {
  const gte = startOfShopDay(from);
  const lt = endOfShopDay(to || from);
  return { gte, lt };
}

/** Hour of day (0-23) in shop time. */
export function shopHour(d: Date): number {
  return new Date(d.getTime() + 8 * 60 * 60 * 1000).getUTCHours();
}
