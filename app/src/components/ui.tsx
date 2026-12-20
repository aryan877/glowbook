import type { ReactNode } from 'react';
import { formatUsd } from '@shared/pricing.ts';
import { artFor } from '../lib/catalog';
import type { BookingStatus } from '../lib/types';

export function Money({ cents }: { cents: number }) {
  return <span className="money">{formatUsd(cents)}</span>;
}

export function Button({
  children,
  onClick,
  type = 'button',
  pending = false,
  variant = 'primary',
  size = 'large',
  disabled = false,
}: {
  children: ReactNode;
  onClick?: () => void;
  type?: 'button' | 'submit';
  pending?: boolean;
  variant?: 'primary' | 'secondary' | 'quiet' | 'danger' | 'light';
  size?: 'large' | 'small';
  disabled?: boolean;
}) {
  return (
    <button
      type={type}
      className={`btn btn-${variant} btn-${size}`}
      onClick={onClick}
      disabled={pending || disabled}
      aria-busy={pending}
    >
      {pending ? <span className="spinner" aria-label="Working" /> : children}
    </button>
  );
}

export function Section({ title, action, children }: { title: string; action?: ReactNode; children: ReactNode }) {
  return (
    <section className="section">
      <header className="section-head">
        <h2>{title}</h2>
        {action}
      </header>
      {children}
    </section>
  );
}

export function ErrorNote({ message }: { message: string | null }) {
  return message ? <p className="error" role="alert">{message}</p> : null;
}

export function Empty({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="empty">
      <strong>{title}</strong>
      {children && <p>{children}</p>}
    </div>
  );
}

/** The GlowBook mark: a four-point glint. */
export function Logo({ size = 40 }: { size?: number }) {
  return (
    <svg className="logo" width={size} height={size} viewBox="0 0 40 40" aria-hidden>
      <rect width="40" height="40" rx="12" fill="currentColor" />
      <path d="M20 8c1.2 6.6 5.4 10.8 12 12-6.6 1.2-10.8 5.4-12 12-1.2-6.6-5.4-10.8-12-12 6.6-1.2 10.8-5.4 12-12Z" fill="#fff" />
    </svg>
  );
}

/** A service photo, or the service's first letter when it has none. */
export function ServicePhoto({ name, size }: { name: string | undefined; size: 'small' | 'large' }) {
  const art = artFor(name);
  return art
    ? <img className={`photo photo-${size}`} src={art.photo} alt="" loading="lazy" />
    : <span className={`photo photo-${size} photo-blank`} aria-hidden>{name?.charAt(0) ?? '?'}</span>;
}

const STATUS_LABEL: Record<BookingStatus, string> = {
  awaiting_payment: 'Not paid yet',
  payment_failed: 'Card declined',
  paid: 'Paid',
  canceled: 'Canceled',
  refund_pending: 'Refunding',
  refunded: 'Refunded',
  disputed: 'Disputed',
};

export function StatusBadge({ status }: { status: BookingStatus }) {
  return <span className={`badge badge-${status}`}>{STATUS_LABEL[status]}</span>;
}
