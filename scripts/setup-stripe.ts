// Creates (or updates) the two Stripe webhook destinations that point at the
// stripe-webhook Edge Function, and saves their signing secrets to .dev.vars.
// Safe to re-run. Stripe only reveals a signing secret at creation, so an
// endpoint whose secret we don't have is recreated.
import Stripe from 'stripe';
import { CONNECT_EVENTS, PLATFORM_EVENTS } from '../supabase/functions/_shared/webhook-events.ts';
import { env, saveEnvVar, stripe } from './lib.ts';

const url = `${env('SUPABASE_URL')}/functions/v1/stripe-webhook`;

const destinations = [
  { name: 'platform', connect: false, events: PLATFORM_EVENTS, secretVar: 'STRIPE_WEBHOOK_SECRET' },
  { name: 'connect', connect: true, events: CONNECT_EVENTS, secretVar: 'STRIPE_CONNECT_WEBHOOK_SECRET' },
] as const;

const { data: endpoints } = await stripe.webhookEndpoints.list({ limit: 100 });

for (const destination of destinations) {
  const enabled_events = [...destination.events];
  const existing = endpoints.find((e) => e.metadata?.glowbook === destination.name);

  if (existing && process.env[destination.secretVar]) {
    await stripe.webhookEndpoints.update(existing.id, { url, enabled_events });
    console.log(`${destination.name}: updated ${existing.id}`);
    continue;
  }
  if (existing) await stripe.webhookEndpoints.del(existing.id);

  const created = await stripe.webhookEndpoints.create({
    url,
    enabled_events,
    connect: destination.connect,
    api_version: Stripe.API_VERSION,
    description: `GlowBook ${destination.name} events`,
    metadata: { glowbook: destination.name },
  });
  saveEnvVar('.dev.vars', destination.secretVar, created.secret!);
  console.log(`${destination.name}: created ${created.id}, signing secret saved to .dev.vars`);
}

console.log(`\nBoth destinations send to ${url}\nNext: npm run deploy`);
