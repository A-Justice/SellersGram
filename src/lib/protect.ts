/** Vendors Gram Protect — client-safe fee / hold helpers. */

export const PROTECT_FEE_RATE = 0.025;
export const PROTECT_FEE_FLOOR_GHS = 2;
export const PROTECT_HOLD_DAYS = 7;
export const PROTECT_AMOUNT_MIN_GHS = 1;
export const PROTECT_AMOUNT_MAX_GHS = 100_000;

export function protectFeeGhs(amountGhs: number) {
  const fee = Math.round(amountGhs * PROTECT_FEE_RATE * 100) / 100;
  return Math.max(PROTECT_FEE_FLOOR_GHS, fee);
}

export function protectTotalGhs(amountGhs: number) {
  return Math.round((amountGhs + protectFeeGhs(amountGhs)) * 100) / 100;
}

export function clampProtectAmount(raw: number) {
  if (!Number.isFinite(raw)) return null;
  const amount = Math.round(raw * 100) / 100;
  if (amount < PROTECT_AMOUNT_MIN_GHS || amount > PROTECT_AMOUNT_MAX_GHS) {
    return null;
  }
  return amount;
}

export function orderReference(orderId: string) {
  return `vg-order-${orderId}`;
}

export function isOrderReference(reference: string) {
  return reference.startsWith("vg-order-");
}
