// Customer books a service. We record the booking, then create a destination
// charge: the customer pays the platform, Stripe moves the pro's share to the
// pro's connected account and keeps our fee on the platform.
// The booking only becomes "paid" when the signed webhook says so.
//
// Safe to call twice (double tap, app retry, flaky network):
//   - a customer has at most one open booking per service (unique index),
//     so a repeat call, or a retry after a declined card, gets the same booking back
//   - the PaymentIntent is created with an idempotency key tied to the booking,
//     so a repeat call gets the same PaymentIntent back
//   - if Stripe failed last time (network, outage), the repeat call finishes the job
//   - if Stripe rejected the request outright, that booking is closed and a fresh
//     one is started; retrying a rejected request under the same key can never work
import type Stripe from 'npm:stripe@^23';
import { OPEN_STATUSES } from '../_shared/bookings.ts';
import { admin, must, mustHave, requireCaller, sameKeyRetry, stripe } from '../_shared/clients.ts';
import { findPayoutAccount } from '../_shared/connect.ts';
import { HttpError, serveJson } from '../_shared/http.ts';
import { log } from '../_shared/log.ts';
import { CURRENCY, type PaymentSplit, splitPayment } from '../_shared/pricing.ts';

interface Body {
  serviceId?: string;
}

interface Service {
  id: string;
  pro_id: string;
  name: string;
  price_cents: number;
}

interface OpenBooking {
  id: string;
  customer_id: string;
  payment_intent_id: string | null;
}

const PAYABLE: Stripe.PaymentIntent.Status[] = ['requires_payment_method', 'requires_confirmation', 'requires_action'];
const UNIQUE_VIOLATION = '23505';
const OPEN_BOOKING_COLUMNS = 'id, customer_id, payment_intent_id';

serveJson<Body>(async (req, { serviceId }) => {
  const customer = await requireCaller(req, 'customer');
  if (!serviceId) throw new HttpError(400, 'serviceId is required');

  // Price comes from the database, never from the client.
  const service: Service | null = must(
    await admin.from('services').select('id, pro_id, name, price_cents').eq('id', serviceId).maybeSingle(),
  );
  if (!service) throw new HttpError(404, 'Service not found');

  const payoutAccount = await findPayoutAccount(service.pro_id);
  if (!payoutAccount?.charges_enabled) throw new HttpError(409, 'This pro is not ready to take bookings yet');

  const split = splitPayment(service.price_cents);

  // A second pass only happens when the open booking turned out to be dead and was closed.
  for (let pass = 0; pass < 2; pass++) {
    const booking = await findOrCreateOpenBooking(customer.id, service, split);
    const intent = await ensureIntent(booking, service, payoutAccount.stripe_account_id, split);
    if (!intent) continue;

    if (PAYABLE.includes(intent.status)) {
      return { bookingId: booking.id, clientSecret: intent.client_secret, ...split };
    }
    if (intent.status !== 'canceled') {
      // processing or succeeded: the webhook will mark it paid. Never start a second charge.
      throw new HttpError(409, 'Payment for this booking is already going through');
    }
    await closeBooking(booking.id, 'PaymentIntent was canceled', { payment_intent: intent.id });
  }
  throw new HttpError(409, 'Could not set up this booking, try again');
});

async function findOpenBooking(customerId: string, serviceId: string): Promise<OpenBooking | null> {
  return must(
    await admin
      .from('bookings')
      .select(OPEN_BOOKING_COLUMNS)
      .eq('customer_id', customerId)
      .eq('service_id', serviceId)
      .in('status', OPEN_STATUSES)
      .maybeSingle(),
  );
}

async function findOrCreateOpenBooking(customerId: string, service: Service, split: PaymentSplit) {
  const existing = await findOpenBooking(customerId, service.id);
  if (existing) return existing;

  const inserted = await admin
    .from('bookings')
    .insert({
      customer_id: customerId,
      pro_id: service.pro_id,
      service_id: service.id,
      amount_cents: split.amountCents,
      platform_fee_cents: split.platformFeeCents,
    })
    .select(OPEN_BOOKING_COLUMNS)
    .single();

  if (inserted.error?.code === UNIQUE_VIOLATION) {
    // A parallel request inserted first. Use its booking.
    const winner = await findOpenBooking(customerId, service.id);
    if (winner) return winner;
    throw new HttpError(409, 'This booking is already being set up, try again in a moment');
  }
  const booking: OpenBooking = mustHave(inserted);
  log.info('Booking created', { booking_id: booking.id, amount_cents: split.amountCents });
  return booking;
}

/**
 * Load the booking's PaymentIntent, creating it if no earlier attempt got that far.
 * Returns null if Stripe rejected the request for good; the booking is closed by then.
 */
async function ensureIntent(
  booking: OpenBooking,
  service: Service,
  destination: string,
  split: PaymentSplit,
): Promise<Stripe.PaymentIntent | null> {
  if (booking.payment_intent_id) return await stripe.paymentIntents.retrieve(booking.payment_intent_id);

  // Parallel callers send identical params with the same key, so Stripe returns one PaymentIntent.
  const intent = await sameKeyRetry(() =>
    stripe.paymentIntents.create(
      {
        amount: split.amountCents,
        currency: CURRENCY,
        application_fee_amount: split.platformFeeCents,
        transfer_data: { destination },
        transfer_group: `booking_${booking.id}`,
        // Cards only: redirect methods (Klarna, bank redirects) don't belong inside an app WebView.
        allowed_payment_method_types: ['card'],
        description: service.name,
        metadata: { booking_id: booking.id, customer_id: booking.customer_id, pro_id: service.pro_id },
      },
      { idempotencyKey: `booking-intent-${booking.id}` },
    )
  ).catch(async (err) => {
    // Stripe stores a rejected request under its key for 24 hours, so this booking can't recover.
    if (!isRejected(err)) throw err; // network or Stripe outage: keep the booking, the next tap retries
    await closeBooking(booking.id, 'Stripe rejected the PaymentIntent', { error: (err as Error).message });
    return null;
  });
  if (!intent) return null;

  must(await admin.from('bookings').update({ payment_intent_id: intent.id }).eq('id', booking.id));
  log.info('PaymentIntent attached', { booking_id: booking.id, payment_intent: intent.id });
  return intent;
}

async function closeBooking(bookingId: string, reason: string, fields: Record<string, unknown>) {
  must(
    await admin.from('bookings').update({ status: 'canceled' }).eq('id', bookingId).in('status', OPEN_STATUSES),
  );
  log.warn(`Closed booking: ${reason}`, { booking_id: bookingId, ...fields });
}

/** Stripe refused the request itself (bad params, key reused differently). Not a 409 "still running". */
function isRejected(err: unknown): boolean {
  const { type, statusCode } = err as { type?: string; statusCode?: number };
  return statusCode !== 409 && (type === 'StripeInvalidRequestError' || type === 'StripeIdempotencyError');
}
