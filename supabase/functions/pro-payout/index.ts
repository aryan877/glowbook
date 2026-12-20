// Pro taps "Pay out now": send the whole available balance to their bank.
// The webhook (payout.paid / payout.failed) keeps the status up to date afterwards.
// The app sends a requestId per tap and reuses it on retry, so a retried request
// returns the first payout instead of sending a second one.
import { requireCaller, sameKeyRetry, stripe } from '../_shared/clients.ts';
import { availableBalanceCents, findPayoutAccount, upsertPayout } from '../_shared/connect.ts';
import { HttpError, serveJson } from '../_shared/http.ts';
import { log } from '../_shared/log.ts';
import { CURRENCY } from '../_shared/pricing.ts';

interface Body {
  requestId?: string;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

serveJson<Body>(async (req, { requestId }) => {
  const pro = await requireCaller(req, 'pro');
  if (!requestId || !UUID.test(requestId)) throw new HttpError(400, 'requestId must be a UUID');
  const row = await findPayoutAccount(pro.id);
  if (!row?.payouts_enabled) throw new HttpError(409, 'Finish payout setup first');

  const { availableCents } = await availableBalanceCents(row.stripe_account_id);
  if (availableCents <= 0) throw new HttpError(409, 'Nothing available to pay out yet');

  const payout = await sameKeyRetry(() =>
    stripe.payouts.create(
      { amount: availableCents, currency: CURRENCY, metadata: { pro_id: pro.id } },
      { stripeAccount: row.stripe_account_id, idempotencyKey: `payout-${pro.id}-${requestId}` },
    )
  );
  log.info('Payout created', { pro_id: pro.id, payout: payout.id, amount_cents: payout.amount });
  await upsertPayout(row.stripe_account_id, payout);
  return { payoutId: payout.id, amountCents: payout.amount, status: payout.status };
});
