# GlowBook

[![Mobile builds](https://github.com/aryan877/glowbook/actions/workflows/mobile-builds.yml/badge.svg)](https://github.com/aryan877/glowbook/actions/workflows/mobile-builds.yml)

A beauty booking app where customers book and pay, and pros get paid.
Built to show the hard part of a marketplace: **moving money without bugs.**

**Capacitor** (Android + iOS) · **Supabase** (Postgres, Auth, RLS, Edge Functions, Realtime) · **Stripe Connect**

**▶ 2 minute demo with voiceover.** GitHub starts videos muted, so press play and click the 🔊 speaker icon in the player: a pro signs up and gets verified by Stripe,
a customer books, the first card is declined, the second works, then the pro refunds and pays out.
Real app on an Android phone, live backend, Stripe test mode.

https://github.com/user-attachments/assets/df8e44b5-eb3a-406d-92fa-c3a4bf59b6f0

## How a booking works

```mermaid
sequenceDiagram
    participant App
    participant Fn as Edge Function
    participant DB as Postgres
    participant Stripe
    App->>Fn: Book "Silk press"
    Fn->>DB: read the price, save booking (awaiting payment)
    Fn->>Stripe: PaymentIntent: $95, pro gets $80.75, GlowBook keeps $14.25
    App->>Stripe: card typed into Stripe's own form
    Stripe->>Fn: signed webhook: payment succeeded
    Fn->>DB: booking = paid
    DB-->>App: Realtime update, screen shows "Paid"
```

The app never decides a price and never marks anything paid. Only the server and Stripe do.

## What could go wrong, and what stops it

| What could go wrong | What stops it |
| --- | --- |
| Customer taps **Book** twice | One open booking per service (database rule) + same Stripe key, so one charge |
| Card declined, customer tries again | Same booking is reused. Never charged twice |
| Someone edits the app to pay $1 | Price comes from the database, amount checked again when Stripe confirms |
| App says paid, money never came | Only Stripe's webhook can mark a booking paid |
| Fake "payment succeeded" request | Webhook signature checked. No valid signature, rejected |
| Stripe sends the same event twice | Every event is logged once. Repeats are skipped |
| Server dies mid-event | Event stays "processing", so retries hear "not yet". After 5 min a retry takes it over |
| Events arrive out of order | Status only moves forward (unpaid → paid, never back) |
| Customer reads other people's bookings | Row Level Security inside Postgres. Each user gets only their rows |
| Pro refunds a booking | Customer gets everything back, pro's share and GlowBook's fee are pulled back |
| Pro taps **Pay out** twice | Same payout id on retry, so Stripe sends the money once |
| Refund after the pro was already paid | Balance shows "you owe this back", Pay out turns off |

## The guards, in code

Trimmed from the real files so they fit here. Follow the paths for the full versions.

**One booking, one charge.** A double tap gets the same booking back instead of a second one.

```sql
-- supabase/migrations/20261220000000_glowbook.sql
create unique index bookings_one_open_per_service
  on public.bookings (customer_id, service_id)
  where status in ('awaiting_payment', 'payment_failed');
```

```ts
// supabase/functions/create-booking/index.ts
stripe.paymentIntents.create(
  {
    amount: split.amountCents,                      // from the database, not the app
    application_fee_amount: split.platformFeeCents, // GlowBook's 15%
    transfer_data: { destination },                 // the pro's Stripe account
    allowed_payment_method_types: ['card'],
  },
  { idempotencyKey: `booking-intent-${booking.id}` }, // same booking = same payment
);
```

**Paid only when Stripe says so.** Signed, recorded once, amount checked.

```ts
// supabase/functions/stripe-webhook/index.ts
const event = await stripe.webhooks.constructEventAsync(body, signature, secret); // throws if forged

const { data: claimed } = await admin.rpc('claim_stripe_event', {
  p_id: event.id, p_type: event.type, p_account: event.account ?? null,
});
if (!claimed) return json({ received: true, duplicate: true }); // seen it already

// on payment_intent.succeeded
await moveBooking(
  { column: 'payment_intent_id', value: intent.id, amountCents: intent.amount_received }, // must match the price
  'paid',
  OPEN_STATUSES, // only an open booking can become paid
);
```

**Refunds take the pro's share back.**

```ts
// supabase/functions/cancel-booking/index.ts
stripe.refunds.create(
  { payment_intent: booking.payment_intent_id, reverse_transfer: true, refund_application_fee: true },
  { idempotencyKey: `booking-refund-${booking.id}` },
);
```

**Each user sees only their own bookings**, enforced by Postgres, not the app.

```sql
create policy "bookings: customer or pro of the booking" on public.bookings
  for select to authenticated
  using (customer_id = (select auth.uid()) or pro_id = (select auth.uid()));
```

## Speed

Tested on a local copy with **500,000 bookings** and one pro who has **100,000** of them, running each query as a signed-in user so RLS applies.

| Query | Time |
| --- | --- |
| Customer's bookings, newest 50 | 1-4 ms |
| Busy pro's bookings + customer names | ~15 ms (was 181 ms) |
| "Did this customer book me?" check per name | 0.024 ms (was 2.09 ms) |
| Webhook finds the booking to mark paid | 0.03 ms |
| Services list with pro names | 2.7 ms |

The fix was one RLS helper plus a `(customer_id, pro_id)` index: [`20261220020000_faster_rls.sql`](supabase/migrations/20261220020000_faster_rls.sql).

## Proof

Nothing mocked. These sign in as real users, call the deployed functions, pay with Stripe test cards and wait for real webhooks.

```bash
npm run verify:payments   # 28 checks: double taps, forged, repeated + stuck webhooks, declines, refunds, payouts
npm run verify:rls        # 22 checks: who can read and write what
npm test                  # the fee split
```

## Try it

```bash
npm install
cp .env.example .env.local    # Supabase URL + keys, Stripe publishable key
cp .env.example .dev.vars     # Stripe secret key (test mode)
supabase link --project-ref <ref> && supabase db push
npm run setup:stripe          # webhooks + signing secrets
npm run deploy                # Edge Functions
npm run seed                  # demo customer, pro and services
npm run dev                   # http://localhost:5173
```

Phones: `cd app && npm run cap:sync`, then open `android/` in Android Studio or `ios/` in Xcode.

Test cards: `4242 4242 4242 4242` pays · `4000 0000 0000 0002` is declined · `4000 0000 0000 0077` pays with funds available at once (for trying a payout).

```
app/                    React + Vite, wrapped with Capacitor (android/, ios/)
supabase/migrations/    tables, RLS, webhook log, status history, then the RLS speed-up
supabase/functions/     one Edge Function per endpoint, shared code in _shared/
scripts/                Stripe setup, seed, live checks
```

<details>
<summary><b>Bugs found by using it on a phone, and fixed</b></summary>

| What happened | Fix |
| --- | --- |
| Sign-up refused on the live project (email confirmation was on) | Turned off for the demo, role picked on the sign-up screen |
| Double-tapped payout sometimes showed an error | Retry with the same id when Stripe says "busy" (409) |
| Refund after payout showed -$80.75 with Pay out still on | Plain explanation, Pay out turned off |
| Onboarding showed Stripe codes like `individual.ssn_last_4` | Plain words + **Continue setup** button |
| Card form started folded, one extra tap | Opens straight away |
| Pros couldn't see who booked them | Customer's name shown, only to the pro they booked |
| Canceled amounts looked the same as paid | Crossed out |
| Stripe's test-mode badge covered the Pay button | Turned off |
| "Checking your details..." stayed after coming back from Stripe | Replaced by the result |

</details>

<details>
<summary><b>Not in this demo</b> (needs the real business's accounts)</summary>

- Push notifications (APNs + FCM)
- Sign in with Apple and in-app account deletion
- App Store and Play Store submission
- Apple Pay and Google Pay

</details>

Photos from Unsplash ([license](https://unsplash.com/license)):
[silk press](https://unsplash.com/photos/hands-straightening-dark-hair-with-a-flat-iron-pP-PLW7x2mA),
[knotless braids](https://unsplash.com/photos/close-up-of-braided-dark-hair-with-square-sections-jSpYNxfIU_M),
[gel manicure](https://unsplash.com/photos/hand-with-light-pink-manicured-nails-vtQHwU4F13s),
[sign-in screen](https://unsplash.com/photos/hands-braiding-dark-hair-into-square-sections-3C6-qBvyzOY).
Icons: Lucide. Font: Figtree.
