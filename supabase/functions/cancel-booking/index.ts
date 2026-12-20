// Customer or pro cancels a paid booking. Full refund to the customer, the
// pro's share is pulled back (reverse_transfer) and our fee is returned
// (refund_application_fee). The webhook flips the booking to "refunded".
import { admin, must, requireCaller, sameKeyRetry, stripe } from '../_shared/clients.ts';
import { HttpError, serveJson } from '../_shared/http.ts';
import { log } from '../_shared/log.ts';

interface Body {
  bookingId?: string;
}

serveJson<Body>(async (req, { bookingId }) => {
  const caller = await requireCaller(req);
  if (!bookingId) throw new HttpError(400, 'bookingId is required');

  const { data: booking } = await admin
    .from('bookings')
    .select('id, customer_id, pro_id, status, payment_intent_id')
    .eq('id', bookingId)
    .maybeSingle();
  if (!booking || (booking.customer_id !== caller.id && booking.pro_id !== caller.id)) {
    throw new HttpError(404, 'Booking not found');
  }
  if (booking.status !== 'paid') throw new HttpError(409, `Can't refund a booking that is ${booking.status}`);

  const refund = await sameKeyRetry(() =>
    stripe.refunds.create(
      {
        payment_intent: booking.payment_intent_id,
        reverse_transfer: true,
        refund_application_fee: true,
        metadata: { booking_id: booking.id, requested_by: caller.role },
      },
      { idempotencyKey: `booking-refund-${booking.id}` },
    )
  );

  // Only move paid -> refund_pending, so a double tap can't overwrite a newer state.
  must(
    await admin
      .from('bookings')
      .update({ status: 'refund_pending', refund_id: refund.id })
      .eq('id', booking.id)
      .eq('status', 'paid'),
  );
  log.info('Refund requested', { booking_id: booking.id, refund: refund.id, by: caller.role });
  return { refundId: refund.id, status: refund.status };
});
