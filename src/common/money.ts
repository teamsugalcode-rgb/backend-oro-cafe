/** Round to centavos. Avoids 0.1 + 0.2 drift when summing Decimal-as-number values. */
export function round2(n: number): number {
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

export function round4(n: number): number {
  return Math.round((n + Number.EPSILON) * 10000) / 10000;
}

export function num(v: unknown): number {
  if (v === null || v === undefined) return 0;
  return Number(v);
}
