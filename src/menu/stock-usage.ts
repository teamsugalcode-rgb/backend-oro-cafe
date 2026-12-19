import { ModifierRuleType, StockTracking } from '@prisma/client';

export interface UsageMenuItem {
  stockTracking: StockTracking;
  directStockItemId: string | null;
  recipeLines: Array<{ stockItemId: string; quantity: unknown }>;
}

export interface UsageModifier {
  stockRules: Array<{
    type: ModifierRuleType;
    stockItemId: string;
    quantity: unknown;
    swapFromItemId: string | null;
    onlyIfUsed?: boolean;
  }>;
}

/**
 * Stock used by ONE serving of a menu item with the chosen modifiers, keyed by stock item id.
 *
 *  1. Start from the base recipe (RECIPE) or 1 unit of the direct item (DIRECT).
 *  2. Apply every DELTA rule of the chosen modifiers (16oz: milk +80 ml, 12oz cup -1, 16oz cup +1).
 *     Rules flagged onlyIfUsed apply only when step 1 already uses that item.
 *  3. Apply SWAP rules last (Oat milk: move the Fresh milk quantity onto Oat milk).
 *
 * Negative results are clamped to zero. NONE-tracked items use nothing.
 */
export function computeUsage(item: UsageMenuItem, modifiers: UsageModifier[]): Map<string, number> {
  const usage = new Map<string, number>();
  if (item.stockTracking === 'NONE') return usage;

  const add = (id: string, qty: number) => usage.set(id, (usage.get(id) ?? 0) + qty);

  if (item.stockTracking === 'RECIPE') {
    for (const line of item.recipeLines) add(line.stockItemId, Number(line.quantity));
  } else if (item.directStockItemId) {
    add(item.directStockItemId, 1);
  }

  const rules = modifiers.flatMap((m) => m.stockRules);
  const base = new Set(usage.keys());
  for (const r of rules.filter((r) => r.type === 'DELTA')) {
    if (r.onlyIfUsed && !base.has(r.stockItemId)) continue;
    add(r.stockItemId, Number(r.quantity));
  }
  for (const r of rules.filter((r) => r.type === 'SWAP')) {
    if (!r.swapFromItemId) continue;
    const moved = usage.get(r.swapFromItemId) ?? 0;
    if (moved <= 0) continue;
    usage.delete(r.swapFromItemId);
    add(r.stockItemId, moved);
  }

  for (const [id, qty] of usage) {
    if (qty <= 0) usage.delete(id);
  }
  return usage;
}

/** Ingredient cost of a usage map, given average cost per usage unit. */
export function usageCost(usage: Map<string, number>, avgCost: Map<string, number>): number {
  let cost = 0;
  for (const [id, qty] of usage) cost += qty * (avgCost.get(id) ?? 0);
  return cost;
}
