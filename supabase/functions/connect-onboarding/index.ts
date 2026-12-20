// Pro taps "Set up payouts": make sure they have a connected account, then
// return a one-time Stripe-hosted onboarding link. The app opens it in the
// system browser (Stripe does not allow onboarding inside a WebView).
import { requireCaller, stripe } from '../_shared/clients.ts';
import { ensureConnectedAccount } from '../_shared/connect.ts';
import { env, serveJson } from '../_shared/http.ts';

interface Body {
  /** Where to land after onboarding: the native app (deep link) or the web app. */
  surface?: 'native' | 'web';
}

serveJson<Body>(async (req, body) => {
  const pro = await requireCaller(req, 'pro');
  const account = await ensureConnectedAccount(pro.id, pro.email);

  const surface = body.surface === 'native' ? 'native' : 'web';
  const back = (status: string) =>
    `${env('SUPABASE_URL')}/functions/v1/connect-return?surface=${surface}&status=${status}`;

  const link = await stripe.accountLinks.create({
    account: account.stripe_account_id,
    type: 'account_onboarding',
    return_url: back('done'),
    refresh_url: back('expired'),
  });
  return { url: link.url };
});
