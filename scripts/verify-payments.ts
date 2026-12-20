// End-to-end money checks against the deployed backend, in Stripe test mode.
// Real users, real Edge Functions, real Stripe webhooks. Nothing is mocked.
//
//   1. double tap on "Book" gives one booking and one PaymentIntent
//   2. payment lands, webhook marks it paid, the fee split is right
//   3. a replayed webhook is ignored, a forged one is rejected, a stuck one is retried
//   4. declined card: booking stays open, retry on the same booking succeeds
//   5. refund pulls back the pro's share and our fee; double cancel is refused
//   6. pro payout: double tap sends one payout, connected-account webhooks arrive
import { randomUUID } from 'node:crypto';
import type { SupabaseClient } from '@supabase/supabase-js';
import type Stripe from 'stripe';
import { splitPayment } from '../supabase/functions/_shared/pricing.ts';
import {
  admin,
  callFunction,
  check,
  DEMO_USERS,
  env,
  finish,
  section,
  signIn,
  stripe,
  waitFor,
} from './lib.ts';

interface BookingResponse {
  bookingId: string;
  clientSecret: string;
  amountCents: number;
  platformFeeCents: number;
}

const customer = await signIn(DEMO_USERS.customer);
const pro = await signIn(DEMO_USERS.pro);

const status = await callFunction<{ accountId: string; chargesEnabled: boolean; payoutsEnabled: boolean }>(
  pro,
  'connect-status',
);
if (!status.data.chargesEnabled) {
  console.log('The demo pro has not finished Stripe onboarding yet. Sign in as the pro and tap "Set up payouts".');
  process.exit(1);
}
const accountId = status.data.accountId;

const { data: services } = await pro.from('services').select('id, name, price_cents').order('price_cents');
const [cheap, mid, big] = services!;

const intentId = (clientSecret: string) => clientSecret.split('_secret_')[0];

async function book(serviceId: string) {
  const res = await callFunction<BookingResponse>(customer, 'create-booking', { serviceId });
  if (res.status !== 200) throw new Error(`create-booking failed: ${JSON.stringify(res.data)}`);
  return res.data;
}

/** Stand-in for the card form in the app: confirm with one of Stripe's test cards. */
function pay(booking: BookingResponse, testCard: string) {
  return stripe.paymentIntents.confirm(intentId(booking.clientSecret), { payment_method: testCard });
}

async function bookingStatus(client: SupabaseClient, id: string): Promise<string | undefined> {
  const { data } = await client.from('bookings').select('status').eq('id', id).maybeSingle();
  return data?.status;
}

const waitForStatus = (id: string, wanted: string) =>
  waitFor(`booking ${id} to be ${wanted}`, async () => (await bookingStatus(customer, id)) === wanted);

// ---------------------------------------------------------------------------
section('1. Double tap on Book');
const [tapA, tapB] = await Promise.all([book(mid.id), book(mid.id)]);
check('both taps return the same booking', tapA.bookingId === tapB.bookingId);
check('both taps return the same PaymentIntent', intentId(tapA.clientSecret) === intentId(tapB.clientSecret));
const expected = splitPayment(mid.price_cents);
check('price and 15% fee come from the server', tapA.amountCents === expected.amountCents &&
  tapA.platformFeeCents === expected.platformFeeCents);

// ---------------------------------------------------------------------------
section('2. Payment and webhook');
await pay(tapA, 'pm_card_bypassPending');
await waitForStatus(tapA.bookingId, 'paid');
check('webhook marked the booking paid', true);

const intent = await stripe.paymentIntents.retrieve(intentId(tapA.clientSecret), { expand: ['latest_charge'] });
const charge = intent.latest_charge as Stripe.Charge;
check("charge goes to the pro's connected account", charge.transfer_data?.destination === accountId);
check('platform keeps exactly the 15% fee', charge.application_fee_amount === expected.platformFeeCents);
check("pro's share is amount minus fee", charge.amount - charge.application_fee_amount! === expected.proPayoutCents);

// ---------------------------------------------------------------------------
section('3. Webhook replay and forgery');
const { data: events } = await stripe.events.list({ type: 'payment_intent.succeeded', limit: 20 });
const event = events.find((e) => (e.data.object as { id: string }).id === intent.id)!;
const payload = JSON.stringify(event);
const webhookUrl = `${env('SUPABASE_URL')}/functions/v1/stripe-webhook`;
const post = (signature: string) =>
  fetch(webhookUrl, { method: 'POST', headers: { 'Stripe-Signature': signature }, body: payload });

const replay = await post(
  await stripe.webhooks.generateTestHeaderStringAsync({ payload, secret: env('STRIPE_WEBHOOK_SECRET') }),
);
check('replayed event is acknowledged as a duplicate', replay.status === 200 && (await replay.json()).duplicate);

const { data: logged } = await admin.from('stripe_events').select('status, attempts').eq('id', event.id).single();
check('event was applied exactly once', logged?.status === 'processed' && logged.attempts === 1, logged);

// A run that died halfway leaves its event "processing". Stripe's retry must hear
// "not yet" (so it keeps retrying), and after 5 minutes the retry takes the event over.
const stuckId = `evt_verify_stuck_${Date.now()}`;
const stuckPayload = JSON.stringify({
  ...event,
  id: stuckId,
  data: { object: { ...(event.data.object as object), id: `pi_verify_stuck_${Date.now()}` } },
});
const postStuck = async () =>
  fetch(webhookUrl, {
    method: 'POST',
    headers: {
      'Stripe-Signature': await stripe.webhooks.generateTestHeaderStringAsync({
        payload: stuckPayload,
        secret: env('STRIPE_WEBHOOK_SECRET'),
      }),
    },
    body: stuckPayload,
  });
await admin.from('stripe_events').insert({ id: stuckId, type: event.type, status: 'processing' });
const early = await postStuck();
check('retry while a run is stuck is told "retry later" (409), not "done"', early.status === 409);
await admin.from('stripe_events').update({ claimed_at: new Date(Date.now() - 6 * 60_000).toISOString() }).eq('id', stuckId);
const late = await postStuck();
const { data: stuck } = await admin.from('stripe_events').select('status, attempts').eq('id', stuckId).single();
check('after 5 minutes the retry takes the event over', late.status === 200 && stuck?.status === 'processed' && stuck.attempts === 2, stuck);
await admin.from('stripe_events').delete().eq('id', stuckId);

const forged = await post(
  await stripe.webhooks.generateTestHeaderStringAsync({ payload, secret: 'whsec_not_the_real_secret' }),
);
check('event signed with the wrong secret is rejected (400)', forged.status === 400);

// ---------------------------------------------------------------------------
section('4. Declined card, then retry');
const declined = await book(cheap.id);
const declineError = await pay(declined, 'pm_card_chargeDeclined').then(() => null, (e) => e);
check('Stripe declines the test card', declineError?.code === 'card_declined');
await waitForStatus(declined.bookingId, 'payment_failed');
check('webhook marked the booking payment_failed', true);

const retry = await book(cheap.id);
check('retry reuses the same booking', retry.bookingId === declined.bookingId);
check('retry reuses the same PaymentIntent', intentId(retry.clientSecret) === intentId(declined.clientSecret));
await pay(retry, 'pm_card_bypassPending');
await waitForStatus(retry.bookingId, 'paid');
check('second card went through and the booking is paid', true);

// ---------------------------------------------------------------------------
section('5. Refund');
const refundable = await book(big.id);
await pay(refundable, 'pm_card_bypassPending');
await waitForStatus(refundable.bookingId, 'paid');

const [cancelA, cancelB] = await Promise.all([
  callFunction<{ refundId: string }>(customer, 'cancel-booking', { bookingId: refundable.bookingId }),
  callFunction<{ refundId: string }>(customer, 'cancel-booking', { bookingId: refundable.bookingId }),
]);
const refundIds = new Set([cancelA, cancelB].filter((r) => r.status === 200).map((r) => r.data.refundId));
check('double tap on Cancel creates one refund', refundIds.size === 1, [cancelA, cancelB]);

await waitForStatus(refundable.bookingId, 'refunded');
check('webhook marked the booking refunded', true);

const again = await callFunction(customer, 'cancel-booking', { bookingId: refundable.bookingId });
check('cancelling a refunded booking is refused (409)', again.status === 409);

const refund = await stripe.refunds.retrieve([...refundIds][0], { expand: ['transfer_reversal'] });
check("pro's share was pulled back from their account", !!refund.transfer_reversal);
const refundedCharge = await stripe.charges.retrieve(refund.charge as string);
const fee = await stripe.applicationFees.retrieve(refundedCharge.application_fee as string);
check('our fee was returned too', fee.amount_refunded === fee.amount, fee);

const { data: history } = await customer
  .from('booking_status_history')
  .select('to_status')
  .eq('booking_id', refundable.bookingId)
  .order('id');
const trail = history!.map((h) => h.to_status);
check('status history recorded every step', trail[0] === 'awaiting_payment' && trail.includes('paid') &&
  trail[trail.length - 1] === 'refunded', trail);

// ---------------------------------------------------------------------------
section('6. Pro payout');
const balance = await callFunction<{ availableCents: number }>(pro, 'connect-status');
check('pro has an available balance', balance.data.availableCents > 0, balance.data);

const requestId = randomUUID();
const [payA, payB] = await Promise.all([
  callFunction<{ payoutId: string; amountCents: number }>(pro, 'pro-payout', { requestId }),
  callFunction<{ payoutId: string; amountCents: number }>(pro, 'pro-payout', { requestId }),
]);
check('double tap on Pay out sends one payout', payA.status === 200 && payA.data.payoutId === payB.data.payoutId, [
  payA.data,
  payB.data,
]);
check('payout is the full available balance', payA.data.amountCents === balance.data.availableCents);

await waitFor('payout row', async () => (await pro.from('payouts').select('id').eq('id', payA.data.payoutId)).data?.length);
check('pro can see the payout in the app', true);

await waitFor('connected-account payout webhook', async () =>
  (await admin.from('stripe_events').select('id').like('type', 'payout.%').eq('account', accountId)).data?.length
);
check('connected-account webhooks arrive and are recorded', true);

finish();
