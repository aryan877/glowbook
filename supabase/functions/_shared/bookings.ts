// Booking states, shared by the Edge Functions and the app (imported as @shared/bookings).
// Must match the booking_status enum in the migration. No imports, so Deno and Vite can both load it.

export type BookingStatus =
  | 'awaiting_payment'
  | 'payment_failed'
  | 'paid'
  | 'canceled'
  | 'refund_pending'
  | 'refunded'
  | 'disputed';

/** Not paid yet. A customer has at most one of these per service (unique index). */
export const OPEN_STATUSES: BookingStatus[] = ['awaiting_payment', 'payment_failed'];
