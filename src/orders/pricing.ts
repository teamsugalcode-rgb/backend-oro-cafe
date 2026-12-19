import { DiscountType } from '@prisma/client';
import { round2 } from '../common/money';

export interface DiscountInput {
  discountType: DiscountType;
  promoPercent?: number;
  promoAmount?: number;
}

export interface OrderTotals {
  subtotal: number;
  discountAmount: number;
  total: number;
}

/**
 * - NONE: total = subtotal.
 * - PROMO: percent or fixed amount off the subtotal.
 * - SENIOR / PWD: 20% off the subtotal.
 * - A delivery fee (online orders) is then added to the total. It is never discounted.
 */
export function computeTotals(subtotal: number, discount: DiscountInput, deliveryFee = 0): OrderTotals {
  const sub = round2(subtotal);

  let discountAmount = 0;
  if (discount.discountType === 'SENIOR' || discount.discountType === 'PWD') {
    discountAmount = sub * 0.2;
  } else if (discount.discountType === 'PROMO') {
    if (discount.promoPercent) discountAmount = sub * (Math.min(discount.promoPercent, 100) / 100);
    else if (discount.promoAmount) discountAmount = Math.min(discount.promoAmount, sub);
  }
  discountAmount = round2(discountAmount);

  const fee = round2(Math.max(0, deliveryFee));
  return { subtotal: sub, discountAmount, total: round2(sub - discountAmount + fee) };
}
