import type { BookingStatus } from '@shared/bookings.ts';

export type { BookingStatus };
export type Role = 'customer' | 'pro';

export interface Profile {
  id: string;
  role: Role;
  display_name: string;
}

export interface Service {
  id: string;
  name: string;
  price_cents: number;
  duration_minutes: number;
  pro: { display_name: string } | null;
}


export interface Booking {
  id: string;
  service_id: string;
  status: BookingStatus;
  amount_cents: number;
  platform_fee_cents: number;
  created_at: string;
  service: { name: string } | null;
  /** Only loaded for pros. */
  customer?: { display_name: string } | null;
}

export interface Payout {
  id: string;
  amount_cents: number;
  status: string;
  arrival_date: string | null;
  updated_at: string;
}

/** What create-booking returns: enough to show the card form. */
export interface Checkout {
  bookingId: string;
  clientSecret: string;
  amountCents: number;
  platformFeeCents: number;
  proPayoutCents: number;
}

export interface ConnectStatus {
  connected: boolean;
  accountId?: string;
  chargesEnabled?: boolean;
  payoutsEnabled?: boolean;
  requirementsDue?: string[];
  availableCents?: number;
  pendingCents?: number;
}
