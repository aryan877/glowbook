// Money rules shared by the Edge Functions and the app (imported as @shared/pricing).
// All amounts are integer cents. No floats ever reach Stripe or the database.

/** Platform fee in basis points: 1500 = 15%. */
export const PLATFORM_FEE_BPS = 1500;

export const CURRENCY = 'usd';

export interface PaymentSplit {
  amountCents: number;
  platformFeeCents: number;
  proPayoutCents: number;
}

/** Split a customer payment into the platform fee and the pro's share. */
export function splitPayment(amountCents: number): PaymentSplit {
  if (!Number.isInteger(amountCents) || amountCents <= 0) {
    throw new RangeError(`amountCents must be a positive integer, got ${amountCents}`);
  }
  const platformFeeCents = Math.round((amountCents * PLATFORM_FEE_BPS) / 10_000);
  return { amountCents, platformFeeCents, proPayoutCents: amountCents - platformFeeCents };
}

export function formatUsd(cents: number): string {
  return new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format(cents / 100);
}
