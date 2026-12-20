// Shared setup for the scripts in this folder: env loading, clients, demo users,
// and a tiny check runner. Scripts refuse to run with a live Stripe key.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import Stripe from 'stripe';

export const root = resolve(import.meta.dirname, '..');

for (const file of ['.env.local', '.dev.vars']) {
  const path = resolve(root, file);
  if (existsSync(path)) process.loadEnvFile(path);
}

export function env(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`Missing ${name}. See .env.example`);
  return value;
}

/** Set KEY=value in a local env file. Never prints the value. */
export function saveEnvVar(file: '.env.local' | '.dev.vars', key: string, value: string): void {
  const path = resolve(root, file);
  const lines = existsSync(path) ? readFileSync(path, 'utf8').split('\n').filter((l) => l && !l.startsWith(`${key}=`)) : [];
  writeFileSync(path, [...lines, `${key}=${value}`].join('\n') + '\n', { mode: 0o600 });
  process.env[key] = value;
}

const stripeKey = env('STRIPE_SECRET_KEY');
if (!stripeKey.startsWith('sk_test_')) throw new Error('Scripts only run with a Stripe test key');

export const stripe = new Stripe(stripeKey);

export const admin = createClient(env('SUPABASE_URL'), env('SUPABASE_SERVICE_ROLE_KEY'), {
  auth: { persistSession: false },
});

export interface DemoUser {
  email: string;
  role: 'customer' | 'pro';
  displayName: string;
}

export const DEMO_USERS = {
  customer: { email: 'customer@glowbook.test', role: 'customer', displayName: 'Maya' },
  otherCustomer: { email: 'customer2@glowbook.test', role: 'customer', displayName: 'Jordan' },
  pro: { email: 'pro@glowbook.test', role: 'pro', displayName: 'Ava Studio' },
} satisfies Record<string, DemoUser>;

export function anonClient(): SupabaseClient {
  return createClient(env('SUPABASE_URL'), env('SUPABASE_ANON_KEY'), { auth: { persistSession: false } });
}

export async function signIn(user: DemoUser): Promise<SupabaseClient> {
  const client = anonClient();
  const { error } = await client.auth.signInWithPassword({ email: user.email, password: env('DEMO_PASSWORD') });
  if (error) throw new Error(`Sign in as ${user.email} failed: ${error.message}. Run npm run seed`);
  return client;
}

export async function userId(client: SupabaseClient): Promise<string> {
  const { data } = await client.auth.getUser();
  if (!data.user) throw new Error('Not signed in');
  return data.user.id;
}

/** Call an Edge Function as the signed-in user. Returns { status, data } instead of throwing. */
export async function callFunction<T = Record<string, unknown>>(
  client: SupabaseClient,
  name: string,
  body: Record<string, unknown> = {},
): Promise<{ status: number; data: T & { error?: string } }> {
  const { data: session } = await client.auth.getSession();
  const res = await fetch(`${env('SUPABASE_URL')}/functions/v1/${name}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      apikey: env('SUPABASE_ANON_KEY'),
      Authorization: `Bearer ${session.session?.access_token ?? env('SUPABASE_ANON_KEY')}`,
    },
    body: JSON.stringify(body),
  });
  return { status: res.status, data: await res.json() };
}

export async function waitFor<T>(
  label: string,
  probe: () => Promise<T | null | undefined | false>,
  timeoutMs = 45_000,
): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const value = await probe();
    if (value) return value;
    await new Promise((r) => setTimeout(r, 1500));
  }
  throw new Error(`Timed out waiting for: ${label}`);
}

let failures = 0;

export function check(label: string, ok: boolean, detail?: unknown): void {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}${!ok && detail !== undefined ? `  -> ${JSON.stringify(detail)}` : ''}`);
  if (!ok) failures++;
}

export function section(title: string): void {
  console.log(`\n${title}`);
}

export function finish(): never {
  console.log(failures ? `\n${failures} check(s) failed` : '\nAll checks passed');
  process.exit(failures ? 1 : 0);
}
