// One endpoint for both Stripe webhook destinations:
//   - platform events (payments, refunds, disputes)  signed with STRIPE_WEBHOOK_SECRET
//   - connected account events (account, payouts)    signed with STRIPE_CONNECT_WEBHOOK_SECRET
//
// For every event:
//   1. verify the signature against the raw body (reject anything else)
//   2. claim it in stripe_events: duplicates and in-flight copies are skipped
//   3. apply it with guarded status changes, so events arriving out of order
//      can't move a booking backwards
//   4. mark it processed, or failed with the error and return 500 so Stripe
//      retries; the retry re-claims the failed event and tries again
import type Stripe from 'npm:stripe@^23';
import { admin, mustHave, stripe } from '../_shared/clients.ts';
import { type BookingStatus, OPEN_STATUSES } from '../_shared/bookings.ts';
import { syncAccount, upsertPayout } from '../_shared/connect.ts';
import { env, json } from '../_shared/http.ts';
import { log } from '../_shared/log.ts';
import type { HandledEvent } from '../_shared/webhook-events.ts';

const signingSecrets = [env('STRIPE_WEBHOOK_SECRET'), env('STRIPE_CONNECT_WEBHOOK_SECRET')];

async function verify(body: string, signature: string): Promise<Stripe.Event> {
  for (const secret of signingSecrets) {
    try {
      return await stripe.webhooks.constructEventAsync(body, signature, secret);
    } catch {
      // not signed by this destination, try the next one
    }
  }
  throw new Error('Signature did not match any webhook destination');
}

/** Move a booking to `to` only if it is currently in one of `from`. Returns how many rows moved. */
async function moveBooking(
  match: { column: 'payment_intent_id' | 'refund_id'; value: string; amountCents?: number },
  to: BookingStatus,
  from: BookingStatus[],
): Promise<number> {
  let query = admin.from('bookings').update({ status: to }).eq(match.column, match.value).in('status', from);
  if (match.amountCents !== undefined) query = query.eq('amount_cents', match.amountCents);
  return mustHave(await query.select('id')).length;
}

const paymentIntentOf = (charge: { payment_intent: string | Stripe.PaymentIntent | null }) =>
  typeof charge.payment_intent === 'string' ? charge.payment_intent : charge.payment_intent?.id;

// Typed against the subscribed event list, so adding an event without a handler fails to compile.
const handlers: Record<HandledEvent, (event: Stripe.Event) => Promise<void>> = {
  'payment_intent.succeeded': async (event) => {
    const intent = event.data.object as Stripe.PaymentIntent;
    // Amount must match what we priced. A mismatch is logged and left alone.
    const moved = await moveBooking(
      { column: 'payment_intent_id', value: intent.id, amountCents: intent.amount_received },
      'paid',
      OPEN_STATUSES,
    );
    if (!moved) log.warn('Payment succeeded but no booking moved', { event_id: event.id, payment_intent: intent.id });
  },

  'payment_intent.payment_failed': async (event) => {
    const intent = event.data.object as Stripe.PaymentIntent;
    await moveBooking({ column: 'payment_intent_id', value: intent.id }, 'payment_failed', ['awaiting_payment']);
  },

  'payment_intent.canceled': async (event) => {
    const intent = event.data.object as Stripe.PaymentIntent;
    await moveBooking({ column: 'payment_intent_id', value: intent.id }, 'canceled', OPEN_STATUSES);
  },

  'charge.refunded': async (event) => {
    const charge = event.data.object as Stripe.Charge;
    const intentId = paymentIntentOf(charge);
    if (!charge.refunded || !intentId) return; // partial refunds are not offered in this app
    await moveBooking({ column: 'payment_intent_id', value: intentId }, 'refunded', [
      'paid',
      'refund_pending',
      'disputed',
    ]);
  },

  'refund.failed': async (event) => {
    const refund = event.data.object as Stripe.Refund;
    await moveBooking({ column: 'refund_id', value: refund.id }, 'paid', ['refund_pending']);
    log.error('Refund failed, booking back to paid', {
      event_id: event.id,
      refund: refund.id,
      reason: refund.failure_reason,
    });
  },

  'charge.dispute.created': async (event) => {
    const dispute = event.data.object as Stripe.Dispute;
    const intentId = paymentIntentOf(dispute);
    if (intentId) {
      await moveBooking({ column: 'payment_intent_id', value: intentId }, 'disputed', ['paid', 'refund_pending']);
    }
    log.warn('Dispute opened', {
      event_id: event.id,
      dispute: dispute.id,
      amount_cents: dispute.amount,
      reason: dispute.reason,
    });
  },

  'account.updated': (event) => syncAccount(event.data.object as Stripe.Account),

  'payout.created': (event) => upsertPayout(event.account!, event.data.object as Stripe.Payout),
  'payout.updated': (event) => upsertPayout(event.account!, event.data.object as Stripe.Payout),
  'payout.paid': (event) => upsertPayout(event.account!, event.data.object as Stripe.Payout),
  'payout.failed': async (event) => {
    const payout = event.data.object as Stripe.Payout;
    await upsertPayout(event.account!, payout);
    log.error('Payout failed', {
      event_id: event.id,
      account: event.account,
      payout: payout.id,
      reason: payout.failure_code,
    });
  },
};

Deno.serve(async (req) => {
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405);

  let event: Stripe.Event;
  try {
    event = await verify(await req.text(), req.headers.get('Stripe-Signature') ?? '');
  } catch {
    log.warn('Rejected webhook with a bad signature');
    return json({ error: 'Invalid signature' }, 400);
  }

  const handler = handlers[event.type as HandledEvent];
  if (!handler) return json({ received: true, ignored: event.type });

  const fields = { event_id: event.id, type: event.type, account: event.account ?? null };
  const { data: claimed, error: claimError } = await admin.rpc('claim_stripe_event', {
    p_id: event.id,
    p_type: event.type,
    p_account: event.account ?? null,
  });
  if (claimError) {
    log.error('Could not record webhook event', { ...fields, error: claimError.message });
    return json({ error: 'Will retry' }, 500);
  }
  if (!claimed) {
    // Another run holds this event. If it never finishes (the worker was killed), a 200 here
    // would make Stripe stop retrying and the event would be lost. So answer "not yet" and
    // let Stripe come back; once the claim is 5 minutes old, the retry takes it over.
    const { data: seen } = await admin.from('stripe_events').select('status').eq('id', event.id).maybeSingle();
    if (seen?.status === 'processing') {
      log.info('Webhook event still being handled, asking Stripe to retry', fields);
      return json({ error: 'Still processing, retry later' }, 409);
    }
    log.info('Skipped duplicate webhook event', fields);
    return json({ received: true, duplicate: true });
  }

  try {
    await handler(event);
    await admin.rpc('finish_stripe_event', { p_id: event.id });
    log.info('Applied webhook event', fields);
    return json({ received: true });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    await admin.rpc('finish_stripe_event', { p_id: event.id, p_error: message });
    log.error('Failed to apply webhook event, Stripe will retry', { ...fields, error: message });
    return json({ error: 'Will retry' }, 500);
  }
});
