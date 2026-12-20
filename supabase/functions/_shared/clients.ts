import Stripe from 'npm:stripe@^23';
import { createClient, type SupabaseClient } from 'npm:@supabase/supabase-js@^2';
import { env, HttpError } from './http.ts';

// Stripe retries network failures itself; POSTs we make also carry our own
// idempotency keys, so a retry can never create a second charge or refund.
export const stripe = new Stripe(env('STRIPE_SECRET_KEY'), {
  maxNetworkRetries: 2,
  appInfo: { name: 'GlowBook demo' },
});

/** Service-role client. Bypasses RLS, so only use it after checking who the caller is. */
export const admin: SupabaseClient = createClient(env('SUPABASE_URL'), env('SUPABASE_SERVICE_ROLE_KEY'), {
  auth: { persistSession: false },
});

/**
 * Run a Stripe write that carries an idempotency key. If a parallel request with the
 * same key is still running (a double tap), Stripe answers 409. Its advice is to wait
 * and retry with the same key, which then returns the first request's result.
 */
export async function sameKeyRetry<T>(write: () => Promise<T>, attempts = 5): Promise<T> {
  for (let attempt = 1;; attempt++) {
    try {
      return await write();
    } catch (err) {
      if (attempt >= attempts || (err as { statusCode?: number }).statusCode !== 409) throw err;
      await new Promise((resolve) => setTimeout(resolve, 300 * attempt));
    }
  }
}

export type Role = 'customer' | 'pro';

export interface Caller {
  id: string;
  email: string | undefined;
  role: Role;
}

/** Resolve the signed-in user from the request's JWT and load their role. */
export async function requireCaller(req: Request, role?: Role): Promise<Caller> {
  const token = req.headers.get('Authorization')?.replace(/^Bearer\s+/i, '');
  if (!token) throw new HttpError(401, 'Sign in first');

  const { data: userData, error } = await admin.auth.getUser(token);
  if (error || !userData.user) throw new HttpError(401, 'Sign in first');

  const { data: profile } = await admin
    .from('profiles')
    .select('role')
    .eq('id', userData.user.id)
    .single();
  if (!profile) throw new HttpError(403, 'No profile');
  if (role && profile.role !== role) throw new HttpError(403, `Only a ${role} can do this`);

  return { id: userData.user.id, email: userData.user.email, role: profile.role as Role };
}

/** Fail loudly on any Supabase error instead of carrying on with bad state. */
export function must<T>(result: { data: T; error: { message: string } | null }): T {
  if (result.error) throw new Error(result.error.message);
  return result.data;
}

/** Same as must, for queries that have to return rows. */
export function mustHave<T>(result: { data: T; error: { message: string } | null }): NonNullable<T> {
  const data = must(result);
  if (data === null || data === undefined) throw new Error('Expected a row, got none');
  return data;
}
