// Stripe Connect helpers shared by the onboarding, status, payout and webhook functions.
import type Stripe from 'npm:stripe@^23';
import { admin, must, sameKeyRetry, stripe } from './clients.ts';
import { CURRENCY } from './pricing.ts';

/** Merchant category code for beauty salons and barbers. */
const BEAUTY_SALON_MCC = '7230';

export interface PayoutAccountRow {
  pro_id: string;
  stripe_account_id: string;
  charges_enabled: boolean;
  payouts_enabled: boolean;
}

export async function findPayoutAccount(proId: string): Promise<PayoutAccountRow | null> {
  return must(
    await admin.from('payout_accounts').select('*').eq('pro_id', proId).maybeSingle(),
  ) as PayoutAccountRow | null;
}

/**
 * Create the pro's connected account on first use.
 * Express dashboard for the pro, Stripe collects KYC, the platform pays Stripe fees
 * and owns negative balances (needed because the platform refunds customers).
 * Payouts are manual so the app can show "pay out now" end to end in test mode.
 */
export async function ensureConnectedAccount(proId: string, email?: string): Promise<PayoutAccountRow> {
  const existing = await findPayoutAccount(proId);
  if (existing) return existing;

  const account = await sameKeyRetry(() =>
    stripe.accounts.create(
      {
        country: 'US',
        email,
        controller: {
          stripe_dashboard: { type: 'express' },
          fees: { payer: 'application' },
          losses: { payments: 'application' },
          requirement_collection: 'stripe',
        },
        capabilities: { card_payments: { requested: true }, transfers: { requested: true } },
        business_type: 'individual',
        // Prefilled so the pro has fewer fields to fill in Stripe's form.
        business_profile: {
          mcc: BEAUTY_SALON_MCC,
          product_description: 'Hair and nail services booked through GlowBook',
        },
        settings: { payouts: { schedule: { interval: 'manual' } } },
        metadata: { pro_id: proId },
      },
      { idempotencyKey: `connect-account-${proId}` },
    )
  );

  // A parallel call got the same account back from the idempotency key; keep one row.
  must(
    await admin.from('payout_accounts').upsert(toRow(proId, account), { onConflict: 'pro_id', ignoreDuplicates: true }),
  );
  return (await findPayoutAccount(proId))!;
}

/** Copy Stripe's view of a connected account into our table. Used by status calls and account.updated. */
export async function syncAccount(account: Stripe.Account): Promise<void> {
  must(
    await admin
      .from('payout_accounts')
      .update({
        charges_enabled: account.charges_enabled,
        payouts_enabled: account.payouts_enabled,
      })
      .eq('stripe_account_id', account.id),
  );
}

export async function availableBalanceCents(stripeAccountId: string) {
  const balance = await stripe.balance.retrieve({}, { stripeAccount: stripeAccountId });
  const pick = (list: Stripe.Balance.Available[]) =>
    list.filter((b) => b.currency === CURRENCY).reduce((sum, b) => sum + b.amount, 0);
  return { availableCents: pick(balance.available), pendingCents: pick(balance.pending) };
}

/** Mirror a payout from a connected account into our payouts table. */
export async function upsertPayout(stripeAccountId: string, payout: Stripe.Payout): Promise<void> {
  const { data: owner } = await admin
    .from('payout_accounts')
    .select('pro_id')
    .eq('stripe_account_id', stripeAccountId)
    .maybeSingle();
  if (!owner) return; // not one of our pros
  must(
    await admin.from('payouts').upsert({
      id: payout.id,
      pro_id: owner.pro_id,
      amount_cents: payout.amount,
      status: payout.status,
      arrival_date: new Date(payout.arrival_date * 1000).toISOString(),
    }),
  );
}

function toRow(proId: string, account: Stripe.Account): PayoutAccountRow {
  return {
    pro_id: proId,
    stripe_account_id: account.id,
    charges_enabled: account.charges_enabled ?? false,
    payouts_enabled: account.payouts_enabled ?? false,
  };
}
