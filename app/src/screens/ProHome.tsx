import { useEffect, useRef, useState } from 'react';
import { BadgeCheck, Check, ChevronRight, Hourglass, Landmark } from 'lucide-react';
import { BookingList } from '../components/BookingList';
import { Button, Empty, ErrorNote, Money, Section } from '../components/ui';
import { useAction } from '../hooks/useAction';
import { useLiveRows } from '../hooks/useLiveRows';
import { api } from '../lib/api';
import { describeRequirements, formatDay } from '../lib/format';
import { onOnboardingReturn, openExternal } from '../lib/native';
import type { Booking, ConnectStatus, Payout } from '../lib/types';

const BOOKING_COLUMNS = 'id, service_id, status, amount_cents, platform_fee_cents, created_at, '
  + 'service:services(name), customer:profiles!bookings_customer_id_fkey(display_name)';

export function ProHome({ name, onSeeBookings }: { name: string; onSeeBookings: () => void }) {
  const bookings = useLiveRows<Booking>('bookings', BOOKING_COLUMNS, 'created_at');
  const payouts = useLiveRows<Payout>('payouts', 'id, amount_cents, status, arrival_date, updated_at', 'updated_at');
  // When a booking is paid or refunded, the balance changes too.
  const bookingsVersion = bookings.rows.map((b) => b.status).join();

  return (
    <>
      <header className="page-head">
        <p className="hero-hello">Hi {name}</p>
        <h1>Your earnings</h1>
      </header>
      <Earnings onPaidOut={payouts.reload} bookingsVersion={bookingsVersion} />

      <Section
        title="Latest bookings"
        action={bookings.rows.length > 3 && <button className="link" onClick={onSeeBookings}>See all <ChevronRight size={16} /></button>}
      >
        <ErrorNote message={bookings.error} />
        <BookingList bookings={bookings.rows} loading={bookings.loading} viewer="pro" limit={3} />
      </Section>

      <Section title="Payouts">
        {!payouts.loading && !payouts.rows.length && <Empty title="No payouts yet">Paid-out money and its arrival date show up here.</Empty>}
        <ul className="payouts">
          {payouts.rows.map((p) => (
            <li key={p.id} className="payout">
              <span className="payout-icon"><Landmark size={18} /></span>
              <div>
                <strong>To your bank</strong>
                <span className="meta">{p.arrival_date ? `Arrives ${formatDay(p.arrival_date)}` : 'Arrival date pending'}</span>
              </div>
              <div className="payout-side">
                <Money cents={p.amount_cents} />
                <span className={`badge badge-payout-${p.status}`}>{payoutLabel(p.status)}</span>
              </div>
            </li>
          ))}
        </ul>
      </Section>
    </>
  );
}

export function ProBookings() {
  const bookings = useLiveRows<Booking>('bookings', BOOKING_COLUMNS, 'created_at');
  return (
    <>
      <header className="page-head"><h1>Bookings</h1></header>
      <ErrorNote message={bookings.error} />
      <BookingList bookings={bookings.rows} loading={bookings.loading} viewer="pro" />
    </>
  );
}

function Earnings({ onPaidOut, bookingsVersion }: { onPaidOut: () => void; bookingsVersion: string }) {
  const [status, setStatus] = useState<ConnectStatus | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  // One id per payout attempt: a retry after a network error reuses it, so it can't pay twice.
  const requestId = useRef(crypto.randomUUID());

  const refresh = useAction(async () => setStatus(await api.connectStatus()));
  const refreshStatus = refresh.run;

  useEffect(() => {
    return onOnboardingReturn((result) => {
      if (result !== 'done') {
        setNotice('That setup link expired. Tap the button again.');
        return;
      }
      setNotice('Welcome back. Checking your details with Stripe...');
      api.connectStatus().then(
        (next) => {
          setStatus(next);
          // Once Stripe answers, the checklist or the wallet says what's next, so the note only stays when it adds news.
          setNotice(next.chargesEnabled && next.payoutsEnabled ? "You're all set. Customers can book and pay you now." : null);
        },
        () => {
          setNotice(null);
          void refreshStatus();
        },
      );
    });
  }, [refreshStatus]);

  useEffect(() => {
    void refreshStatus();
  }, [refreshStatus, bookingsVersion]);

  const setup = useAction(async () => openExternal((await api.startOnboarding()).url));
  const payOut = useAction(async () => {
    const payout = await api.payOut(requestId.current);
    requestId.current = crypto.randomUUID();
    setNotice(`$${(payout.amountCents / 100).toFixed(2)} is on its way to your bank.`);
    await refreshStatus();
    onPaidOut();
  });

  const error = <ErrorNote message={refresh.error ?? setup.error ?? payOut.error} />;
  if (!status) return refresh.error ? error : <div className="skeleton skeleton-wallet" aria-busy />;

  const ready = status.chargesEnabled && status.payoutsEnabled;
  if (!ready) {
    const needs = describeRequirements(status.requirementsDue ?? []);
    return (
      <section className="setup">
        <h2>Get set up to take bookings</h2>
        {notice && <p className="notice">{notice}</p>}
        <ol className="steps">
          <li className="step-done"><span><Check size={16} /></span>Create your GlowBook account</li>
          <li className={status.connected ? 'step-now' : ''}>
            <span>2</span>
            <div>
              Verify your ID and bank with Stripe
              <small>{status.connected && needs ? `Still needed: ${needs}` : 'About 3 minutes, on Stripe\'s secure page'}</small>
            </div>
          </li>
          <li><span>3</span>Customers can book and pay you</li>
        </ol>
        <Button onClick={() => void setup.run()} pending={setup.pending}>
          {status.connected ? 'Continue with Stripe' : 'Set up payouts'}
        </Button>
        {status.connected && (
          <Button variant="quiet" onClick={() => void refresh.run()} pending={refresh.pending}>
            I've finished, check again
          </Button>
        )}
        {error}
      </section>
    );
  }

  const available = status.availableCents ?? 0;
  const pending = status.pendingCents ?? 0;
  return (
    <section className="wallet">
      <div className="wallet-top">
        <span>Ready to pay out</span>
        <span className="wallet-ready"><BadgeCheck size={16} /> Taking bookings</span>
      </div>
      <p className={`wallet-amount${available < 0 ? ' owed' : ''}`}><Money cents={available} /></p>
      <p className="wallet-pending"><Hourglass size={16} /> <Money cents={pending} /> clearing, about 2 days</p>
      {notice && <p className="wallet-notice">{notice}</p>}
      <Button variant="light" onClick={() => void payOut.run()} pending={payOut.pending} disabled={available <= 0}>
        {available > 0 ? <>Pay out <Money cents={available} /></> : 'Pay out'}
      </Button>
      {available <= 0 && <p className="wallet-hint">{balanceHint(available, pending)}</p>}
      {error}
    </section>
  );
}

/** Why Pay out is off right now, in plain words. */
function balanceHint(availableCents: number, pendingCents: number): string {
  if (availableCents < 0) return 'A refund came after your last payout, so this comes out of your next bookings.';
  if (pendingCents > 0) return 'Card payments take about 2 days to clear. Then you can pay out.';
  return 'Money from paid bookings shows up here.';
}

/** Stripe payout statuses ("in_transit") as labels ("In transit"). */
function payoutLabel(status: string): string {
  const words = status.replace('_', ' ');
  return words.charAt(0).toUpperCase() + words.slice(1);
}
