import { OPEN_STATUSES } from '@shared/bookings.ts';
import { useEffect, useState } from 'react';
import { useAction } from '../hooks/useAction';
import { api } from '../lib/api';
import { formatWhen, ROW_ERROR_MS } from '../lib/format';
import type { Booking } from '../lib/types';
import { Button, Empty, ErrorNote, Money, ServicePhoto, StatusBadge } from './ui';

const CONFIRM_MS = 4000;
/** Bookings where no money changed hands in the end. Their amount is crossed out. */
const VOID = new Set<Booking['status']>(['canceled', 'refunded']);

interface Props {
  bookings: Booking[];
  loading: boolean;
  /** Customers see what they paid, pros see their share. */
  viewer: 'customer' | 'pro';
  /** Customers can finish paying an open booking. */
  onPay?: (booking: Booking) => Promise<void>;
  /** Show only the newest few. */
  limit?: number;
}

export function BookingList({ bookings, loading, viewer, onPay, limit }: Props) {
  if (loading) return <ul className="bookings" aria-busy><li className="booking skeleton" /><li className="booking skeleton" /></ul>;
  if (!bookings.length) {
    return viewer === 'pro'
      ? <Empty title="No bookings yet">New bookings show up here as soon as a customer books.</Empty>
      : <Empty title="No bookings yet">Pick a service on Home to book your first one.</Empty>;
  }
  return (
    <ul className="bookings">
      {bookings.slice(0, limit).map((b) => <BookingRow key={b.id} booking={b} viewer={viewer} onPay={onPay} />)}
    </ul>
  );
}

function BookingRow({ booking, viewer, onPay }: { booking: Booking } & Pick<Props, 'viewer' | 'onPay'>) {
  // Each row has its own pending state, so tapping one row doesn't freeze the others.
  const refund = useAction(() => api.cancelBooking(booking.id), { clearErrorAfterMs: ROW_ERROR_MS });
  const pay = useAction(async () => onPay?.(booking), { clearErrorAfterMs: ROW_ERROR_MS });
  // Money goes back on refund, so the first tap only asks "sure?". It resets after a few seconds.
  const [confirming, setConfirming] = useState(false);
  useEffect(() => {
    if (!confirming) return;
    const timer = setTimeout(() => setConfirming(false), CONFIRM_MS);
    return () => clearTimeout(timer);
  }, [confirming]);
  const onRefundTap = () => {
    if (!confirming) return setConfirming(true);
    setConfirming(false);
    void refund.run();
  };
  const who = viewer === 'pro' ? booking.customer?.display_name : null;
  const open = OPEN_STATUSES.includes(booking.status);
  const amount = viewer === 'pro' ? booking.amount_cents - booking.platform_fee_cents : booking.amount_cents;

  return (
    <li className={`booking${VOID.has(booking.status) ? ' booking-void' : ''}`}>
      <ServicePhoto name={booking.service?.name} size="small" />
      <div className="booking-main">
        <strong>{booking.service?.name ?? 'Service'}</strong>
        <span className="meta">{who ? `${who} · ` : ''}{formatWhen(booking.created_at)}</span>
        <StatusBadge status={booking.status} />
      </div>
      <div className="booking-side">
        <Money cents={amount} />
        {open && onPay && (
          <Button size="small" onClick={() => void pay.run()} pending={pay.pending}>
            {booking.status === 'payment_failed' ? 'Try again' : 'Pay'}
          </Button>
        )}
        {booking.status === 'paid' && (
          <Button size="small" variant="danger" onClick={onRefundTap} pending={refund.pending}>
            {confirming ? 'Tap to confirm' : viewer === 'pro' ? 'Refund' : 'Cancel'}
          </Button>
        )}
      </div>
      <ErrorNote message={refund.error ?? pay.error} />
    </li>
  );
}
