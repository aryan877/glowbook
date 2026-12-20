import { useEffect, useState } from 'react';
import { ChevronRight, Clock, RotateCcw, ShieldCheck, Store } from 'lucide-react';
import { OPEN_STATUSES } from '@shared/bookings.ts';
import { BookingList } from '../components/BookingList';
import { CheckoutSheet } from '../components/CheckoutSheet';
import { Button, Empty, ErrorNote, Money, Section, ServicePhoto } from '../components/ui';
import { useAction } from '../hooks/useAction';
import { useLiveRows } from '../hooks/useLiveRows';
import { api } from '../lib/api';
import { artFor, type Category } from '../lib/catalog';
import { ROW_ERROR_MS } from '../lib/format';
import { supabase } from '../lib/supabase';
import type { Booking, Checkout, Service } from '../lib/types';

const BOOKING_COLUMNS = 'id, service_id, status, amount_cents, platform_fee_cents, created_at, service:services(name)';

/** Opens the card sheet. The server hands back the open booking for that service if there is one. */
function useCheckout() {
  const [state, setState] = useState<{ checkout: Checkout; serviceName: string } | null>(null);
  const open = async (serviceId: string, serviceName: string) => {
    setState({ checkout: await api.createBooking(serviceId), serviceName });
  };
  const sheet = state && <CheckoutSheet {...state} onClose={() => setState(null)} />;
  return { open, sheet };
}

export function CustomerHome({ name, onSeeBookings }: { name: string; onSeeBookings: () => void }) {
  const [services, setServices] = useState<Service[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [category, setCategory] = useState<Category | 'All'>('All');
  const bookings = useLiveRows<Booking>('bookings', BOOKING_COLUMNS, 'created_at');
  const checkout = useCheckout();

  useEffect(() => {
    void supabase
      .from('services')
      .select('id, name, price_cents, duration_minutes, pro:profiles(display_name)')
      .order('price_cents')
      .then(({ data }) => {
        setServices((data ?? []) as unknown as Service[]);
        setLoaded(true);
      });
  }, []);

  const categories = [...new Set(services.map((s) => artFor(s.name)?.category).filter((c): c is Category => !!c))];
  const shown = category === 'All' ? services : services.filter((s) => artFor(s.name)?.category === category);
  const unpaid = bookings.rows.find((b) => OPEN_STATUSES.includes(b.status));

  return (
    <>
      <header className="hero">
        <p className="hero-hello">Hi {name.split(' ')[0]}</p>
        <h1>Hair and nails, booked in a minute</h1>
        <ul className="promises">
          <li><ShieldCheck size={16} /> Card payments by Stripe</li>
          <li><RotateCcw size={16} /> Cancel for a full refund</li>
        </ul>
      </header>

      {unpaid && (
        <button className="nudge" onClick={onSeeBookings}>
          <span>
            <strong>{unpaid.service?.name ?? 'A booking'} isn't paid yet</strong>
            <span>{unpaid.status === 'payment_failed' ? 'The card was declined. Try another one.' : 'Finish paying to lock it in.'}</span>
          </span>
          <ChevronRight size={20} />
        </button>
      )}

      <Section title="Book a service">
        {categories.length > 1 && (
          <div className="chips" role="tablist" aria-label="Category">
            {(['All', ...categories] as const).map((c) => (
              <button key={c} role="tab" className="chip" aria-selected={category === c} onClick={() => setCategory(c)}>
                {c}
              </button>
            ))}
          </div>
        )}
        {loaded && !services.length && <Empty title="No services yet">Pros add their services here.</Empty>}
        <ul className="services">
          {shown.map((s) => <ServiceCard key={s.id} service={s} onBook={() => checkout.open(s.id, s.name)} />)}
        </ul>
      </Section>

      {checkout.sheet}
    </>
  );
}

function ServiceCard({ service, onBook }: { service: Service; onBook: () => Promise<void> }) {
  const book = useAction(onBook, { clearErrorAfterMs: ROW_ERROR_MS });
  const art = artFor(service.name);
  return (
    <li className="service">
      <div className="service-text">
        <h3>{service.name}</h3>
        <p className="meta">
          <span><Store size={14} /> {service.pro?.display_name}</span>
          <span><Clock size={14} /> {service.duration_minutes} min</span>
        </p>
        <Money cents={service.price_cents} />
        {art && <p className="blurb">{art.blurb}</p>}
        <ErrorNote message={book.error} />
      </div>
      <div className="service-media">
        <ServicePhoto name={service.name} size="large" />
        <Button size="small" variant="light" onClick={() => void book.run()} pending={book.pending}>Book</Button>
      </div>
    </li>
  );
}

export function CustomerBookings() {
  const bookings = useLiveRows<Booking>('bookings', BOOKING_COLUMNS, 'created_at');
  const checkout = useCheckout();
  return (
    <>
      <header className="page-head"><h1>Your bookings</h1></header>
      <ErrorNote message={bookings.error} />
      <BookingList
        bookings={bookings.rows}
        loading={bookings.loading}
        viewer="customer"
        onPay={(b) => checkout.open(b.service_id, b.service?.name ?? 'Booking')}
      />
      {checkout.sheet}
    </>
  );
}
