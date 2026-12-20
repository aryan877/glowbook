// Creates the demo users and the pro's services. Safe to re-run, including after
// a database reset: profiles are restored and the demo pro is re-linked to the
// Stripe account they already verified, so onboarding isn't needed twice.
// The demo password is generated once and kept in .env.local.
import { randomBytes } from 'node:crypto';
import { admin, DEMO_USERS, type DemoUser, saveEnvVar, stripe } from './lib.ts';

const SERVICES = [
  { name: 'Silk press', price_cents: 9500, duration_minutes: 90 },
  { name: 'Gel manicure', price_cents: 4500, duration_minutes: 60 },
  { name: 'Knotless braids', price_cents: 18000, duration_minutes: 240 },
];

if (!process.env.DEMO_PASSWORD) saveEnvVar('.env.local', 'DEMO_PASSWORD', randomBytes(12).toString('base64url'));
const password = process.env.DEMO_PASSWORD!;

const { data: list, error: listError } = await admin.auth.admin.listUsers({ perPage: 1000 });
if (listError) throw listError;

async function ensureUser(user: DemoUser): Promise<string> {
  const existing = list.users.find((u) => u.email === user.email);
  if (existing) {
    const { error } = await admin.auth.admin.updateUserById(existing.id, { password });
    if (error) throw error;
    // The sign-up trigger only runs once, so restore the profile if a reset removed it.
    const profile = await admin
      .from('profiles')
      .upsert({ id: existing.id, role: user.role, display_name: user.displayName }, { ignoreDuplicates: true });
    if (profile.error) throw profile.error;
    return existing.id;
  }
  // The handle_new_user trigger creates the profile from this metadata.
  const { data, error } = await admin.auth.admin.createUser({
    email: user.email,
    password,
    email_confirm: true,
    user_metadata: { role: user.role, display_name: user.displayName },
  });
  if (error) throw error;
  return data.user.id;
}

const ids: Record<string, string> = {};
for (const [key, user] of Object.entries(DEMO_USERS)) {
  ids[key] = await ensureUser(user);
  console.log(`${user.role.padEnd(8)} ${user.email}`);
}

const { count, error: countError } = await admin
  .from('services')
  .select('id', { count: 'exact', head: true })
  .eq('pro_id', ids.pro);
if (countError) throw countError;
if (!count) {
  const { error } = await admin.from('services').insert(SERVICES.map((s) => ({ ...s, pro_id: ids.pro })));
  if (error) throw error;
}
// The demo pro's Stripe account is tagged, so after a database reset it can be
// re-linked instead of going through Stripe onboarding again.
const DEMO_TAG = { glowbook_demo: 'pro' };
const { data: linked } = await admin
  .from('payout_accounts')
  .select('stripe_account_id')
  .eq('pro_id', ids.pro)
  .maybeSingle();
if (linked) {
  await stripe.accounts.update(linked.stripe_account_id, { metadata: DEMO_TAG });
} else {
  const accounts = await stripe.accounts.list({ limit: 100 });
  const account = accounts.data.find((a) => a.metadata?.glowbook_demo === 'pro' && a.charges_enabled);
  if (account) {
    const { error } = await admin.from('payout_accounts').insert({
      pro_id: ids.pro,
      stripe_account_id: account.id,
      charges_enabled: account.charges_enabled,
      payouts_enabled: account.payouts_enabled,
    });
    if (error) throw error;
    await stripe.accounts.update(account.id, { metadata: { pro_id: ids.pro } });
    console.log(`Re-linked ${DEMO_USERS.pro.displayName} to ${account.id}`);
  } else {
    console.log(`${DEMO_USERS.pro.displayName} has no Stripe account yet: sign in as the pro and tap Set up payouts`);
  }
}

console.log(`\n${SERVICES.length} services for ${DEMO_USERS.pro.displayName}. Demo password is in .env.local`);
