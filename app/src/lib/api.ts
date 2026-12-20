// Typed calls to the Edge Functions. Money logic lives on the server; the app
// only asks for things and shows what the database says happened.
import { FunctionsHttpError } from '@supabase/supabase-js';
import { surface } from './native';
import { supabase } from './supabase';
import type { Checkout, ConnectStatus } from './types';

async function call<T>(name: string, body: Record<string, unknown> = {}): Promise<T> {
  const { data, error } = await supabase.functions.invoke<T>(name, { body });
  if (!error) return data as T;
  // Our functions always answer errors with { error: "readable message" }.
  const message = error instanceof FunctionsHttpError
    ? ((await error.context.json().catch(() => null)) as { error?: string } | null)?.error
    : undefined;
  throw new Error(message ?? 'Network problem, try again');
}

export const api = {
  /** Safe to call again for the same service: returns the same open booking. */
  createBooking: (serviceId: string) => call<Checkout>('create-booking', { serviceId }),
  cancelBooking: (bookingId: string) => call<{ refundId: string }>('cancel-booking', { bookingId }),
  startOnboarding: () => call<{ url: string }>('connect-onboarding', { surface }),
  connectStatus: () => call<ConnectStatus>('connect-status'),
  /** Reuse the same requestId when retrying, so a retry can't pay out twice. */
  payOut: (requestId: string) => call<{ payoutId: string; amountCents: number }>('pro-payout', { requestId }),
};
