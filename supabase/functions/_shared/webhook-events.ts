// The Stripe events GlowBook listens to. Used by the webhook handler (which must
// handle every one) and by scripts/setup-stripe.ts (which subscribes to them).
// No imports, so both Deno and Node can load it.

/** Events on the platform account: payments, refunds, disputes. */
export const PLATFORM_EVENTS = [
  'payment_intent.succeeded',
  'payment_intent.payment_failed',
  'payment_intent.canceled',
  'charge.refunded',
  'refund.failed',
  'charge.dispute.created',
] as const;

/** Events on connected (pro) accounts: onboarding status and payouts. */
export const CONNECT_EVENTS = [
  'account.updated',
  'payout.created',
  'payout.updated',
  'payout.paid',
  'payout.failed',
] as const;

export type HandledEvent = (typeof PLATFORM_EVENTS)[number] | (typeof CONNECT_EVENTS)[number];
