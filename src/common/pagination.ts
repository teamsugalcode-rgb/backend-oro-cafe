export const MAX_PAGE_SIZE = 100;
export const DEFAULT_PAGE_SIZE = 20;

export interface Pagination {
  page: number;
  pageSize: number;
  skip: number;
  take: number;
}

export interface Paginated<T> {
  data: T[];
  total: number;
  page: number;
  pageSize: number;
}

/**
 * Turns optional `page` / `pageSize` query values into Prisma skip/take.
 * Returns null when `page` is absent, so endpoints keep returning a plain array
 * for callers that need the full list (e.g. dropdowns).
 */
export function toPagination(page?: string | number, pageSize?: string | number): Pagination | null {
  if (page === undefined || page === null || page === '') return null;
  const p = Math.max(1, Math.floor(Number(page)) || 1);
  const size = Math.min(MAX_PAGE_SIZE, Math.max(1, Math.floor(Number(pageSize)) || DEFAULT_PAGE_SIZE));
  return { page: p, pageSize: size, skip: (p - 1) * size, take: size };
}

export function toPaginated<T>(data: T[], total: number, pg: Pagination): Paginated<T> {
  return { data, total, page: pg.page, pageSize: pg.pageSize };
}
