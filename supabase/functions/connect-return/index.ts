// Stripe sends the pro here after onboarding. Account Links need an https URL,
// so this bounces to the app: a glowbook:// deep link on phones, the web app otherwise.
// Only two fixed targets, so this can't be used as an open redirect.
import { env } from '../_shared/http.ts';

Deno.serve((req) => {
  const url = new URL(req.url);
  const status = url.searchParams.get('status') === 'expired' ? 'expired' : 'done';
  const target = url.searchParams.get('surface') === 'native'
    ? `glowbook://pro?onboarding=${status}`
    : `${env('APP_URL')}/?onboarding=${status}`;
  return new Response(null, { status: 302, headers: { Location: target } });
});
