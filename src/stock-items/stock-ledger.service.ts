import { BadRequestException, Injectable } from '@nestjs/common';
import { MovementType, Prisma } from '@prisma/client';
import { round4 } from '../common/money';

export interface LedgerEntry {
  stockItemId: string;
  movementType: MovementType;
  /** Signed quantity in the item's usage unit (negative = out). */
  quantity: number;
  /** Cost per usage unit. RECEIVE uses it to update the weighted average; others default to avgCost. */
  unitCost?: number;
  referenceType?: string;
  referenceId?: string;
  remarks?: string;
  /** Reject when the movement would drive on-hand below zero. */
  preventNegative?: boolean;
}

/**
 * The ONLY code path allowed to change StockItem.onHand. Every change writes one
 * row to stock_movements and updates the aggregate inside the caller's transaction,
 * so the ledger always explains the on-hand figure.
 */
@Injectable()
export class StockLedgerService {
  async applyTx(tx: Prisma.TransactionClient, entry: LedgerEntry, userId?: string) {
    if (!entry.quantity) return null;

    const item = await tx.stockItem.findUnique({ where: { id: entry.stockItemId } });
    if (!item) throw new BadRequestException('Stock item not found');

    const onHand = Number(item.onHand);
    const avgCost = Number(item.avgCost);
    const next = onHand + entry.quantity;

    if (entry.preventNegative && entry.quantity < 0 && next < 0) {
      throw new BadRequestException(
        `Not enough ${item.name}: ${onHand} ${item.unit} on hand, ${-entry.quantity} needed`,
      );
    }

    const data: Prisma.StockItemUpdateInput = { onHand: { increment: entry.quantity } };
    let unitCost = entry.unitCost ?? avgCost;

    if (entry.movementType === 'RECEIVE' && entry.quantity > 0 && entry.unitCost !== undefined) {
      // Weighted average cost. Negative on-hand (sold before receiving) is valued at zero.
      const basis = Math.max(onHand, 0);
      const newAvg = (basis * avgCost + entry.quantity * entry.unitCost) / (basis + entry.quantity);
      data.avgCost = round4(newAvg);
      unitCost = entry.unitCost;
    }

    await tx.stockItem.update({ where: { id: item.id }, data });

    return tx.stockMovement.create({
      data: {
        stockItemId: item.id,
        movementType: entry.movementType,
        quantity: entry.quantity,
        unitCost: round4(unitCost),
        referenceType: entry.referenceType,
        referenceId: entry.referenceId,
        remarks: entry.remarks,
        createdById: userId,
      },
    });
  }
}
