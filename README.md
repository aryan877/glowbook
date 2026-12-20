# GlowBook

A small on-demand beauty booking app built to show the hard parts of a marketplace, working end to end:
a **Capacitor** app for iOS and Android, **Supabase** (Postgres, Auth, RLS, Edge Functions, Realtime),
and **Stripe Connect** with payments, refunds and payouts to the pro.

Everything runs in **Stripe test mode**. No real cards, no real money, no store listing.

| | |
| --- | --- |
| App | React + Vite, wrapped with Capacitor 8 (`app/`) |
| Backend | 7 Supabase Edge Functions in Deno (`supabase/functions/`) |
| Database | Postgres with Row Level Security on every table (`supabase/migrations/`) |
| Payments | Stripe Connect, Express accounts, destination charges |
| Proof | `npm run verify:payments` (26 checks) and `npm run verify:rls` (22 checks) against the live backend |

## Watch it (3½ minutes)

[`docs/glowbook-demo.mp4`](docs/glowbook-demo.mp4) is the real app on an Android phone against the live backend, with a voiceover,
sped up where it waits:

1. **Luna signs up as a pro** and taps **Set up payouts**. Stripe's own page checks her phone, ID and bank. The
   `glowbook://` link brings her back, the app asks Stripe for her status, and her wallet says **Taking bookings**.
2. **Sam signs up as a customer**, filters to Hair and books a silk press. Sam closes checkout without paying, and
   the home screen shows a reminder that goes straight back to the booking.
3. **The first card is declined.** Nothing is charged and the booking says **Card declined** with **Try again**.
   The second card works and the booking turns **Paid** by itself, live.
4. **Ava (the pro) opens her wallet**, refunds Sam's booking after a "Tap to confirm" (her $80.75 share comes back
   out of her balance) and pays out the rest to her bank.
5. **Sam sees the refund**: the booking is crossed out and marked **Refunded**.

## Using the app

Open it and pick **Create account**, then **I want to book** or **I'm a pro**. A name, an email and a 6+ character
password is all it asks. The role is saved by the database when the account is made; the app can't change it later.

- **Customers** see the services, tap **Book**, see the price split, and pay in a sheet. Their bookings update live.
- **Pros** tap **Set up payouts** once, then see who booked them, what is ready to pay out, what is still clearing,
  and can refund or pay out.
- **Demo buttons** ("Maya, customer" and "Ava Studio, pro") sign straight into seeded accounts to look around.

Test cards: `4242 4242 4242 4242` pays, `4000 0000 0000 0002` is declined, `4000 0000 0000 0077` pays with the money
available at once (handy for trying a payout without waiting 2 days).

## Design

Built to feel like a consumer services app, not a template:

- **Customers** get a home screen with real photos per service, category chips (Hair, Nails, Braids), the pro, the
  time and the price on every card, and a bottom-sheet checkout that shows the split before any card is typed.
- **Pros** get a wallet card (ready to pay out, still clearing, one Pay out button), a 3-step setup checklist that
  says in plain words what Stripe still needs, and their latest bookings with the customer's name.
- Bottom tabs, skeletons while loading, empty states for every list, and "Tap to confirm" on anything that moves money.
- Type is Figtree (self-hosted), icons are Lucide, colour is one berry pink with green, amber and red kept for status.
- Phone details: 16px inputs (no zoom on focus), no tap flash, safe areas, and reduced motion respected.

Photos are from Unsplash under the [Unsplash License](https://unsplash.com/license):
[silk press](https://unsplash.com/photos/hands-straightening-dark-hair-with-a-flat-iron-pP-PLW7x2mA),
[knotless braids](https://unsplash.com/photos/close-up-of-braided-dark-hair-with-square-sections-jSpYNxfIU_M),
[gel manicure](https://unsplash.com/photos/hand-with-light-pink-manicured-nails-vtQHwU4F13s),
[sign-in screen](https://unsplash.com/photos/hands-braiding-dark-hair-into-square-sections-3C6-qBvyzOY).

## How the money moves

1. A pro taps **Set up payouts**. The backend creates their Stripe connected account and returns a Stripe-hosted
   onboarding link. On phones it opens in the system browser (Stripe doesn't allow onboarding inside a WebView) and
   comes back through the `glowbook://` deep link.
2. A customer taps **Book**. The backend reads the price from the database (never from the app), saves the booking,
   and creates a PaymentIntent: the customer pays GlowBook, Stripe moves the pro's share to the pro's account,
   and GlowBook keeps a 15% fee.
3. The card form is Stripe's Payment Element, so card numbers never touch this code.
4. The booking only becomes **Paid** when Stripe's signed webhook says so. The app updates live through Supabase Realtime.
5. A refund returns the full amount to the customer, pulls the pro's share back from their account and returns
   GlowBook's fee (`reverse_transfer` + `refund_application_fee`).
6. The pro taps **Pay out** to send their available balance to their bank.

## What could go wrong, and what stops it

Each one below is a real way a payments app breaks. The story says what would happen without the fix.
Maya is a customer, Ava is a pro.

**1. Maya taps Book twice on a slow connection.**
Without a guard, she gets two bookings and could be charged twice.
Here the database allows only one open booking per customer per service (a *unique index*), and Stripe gets
an *idempotency key* tied to that booking. So the second tap gets back the same booking and the same payment.

**2. Stripe has a hiccup right after the booking is saved.**
Without a fix, the booking sits there forever with no way to pay it.
Here the next tap finds that open booking and finishes setting up its payment. If Stripe flat out rejected the
request, the stuck booking is closed and a fresh one starts in the same tap, so Maya never sees an error she can't fix.

**3. Maya's card is declined.**
Without care, trying again makes a second booking and a second payment.
Here the booking shows **Card declined** with a **Try again** button, and trying again reuses the same booking.
(Tested on the phone: declined, then paid with a good card, and the same booking turned Paid.)

**4. Someone edits the app to pay $1 for a $95 service.**
The server never trusts a price from the app. It reads the price from the database, and when Stripe confirms the
payment, the amount is checked against the booking again.

**5. The app says "paid" but the money never arrived.**
A booking only turns **Paid** when Stripe itself says so, through a *webhook* (Stripe calling our server).
The app then updates on its own through *Realtime*, no refresh needed.

**6. Someone fakes a "payment succeeded" message to our server.**
Every webhook carries a *signature*, a seal only Stripe can make. Anything without a valid seal is rejected.

**7. Stripe sends the same message twice.**
Stripe does this on purpose when it isn't sure we got it. Without a guard, Ava could be credited twice.
Here every message is written down once in a log table. A repeat is recognised and skipped.

**8. Our server crashes halfway through handling a message.**
Here the message is marked failed and we tell Stripe "try again later", which it does for up to 3 days in live mode.
If the crash was so bad nothing got marked, the claim on that message expires after 5 minutes and the retry goes through.

**9. Messages arrive in the wrong order.**
A late "payment failed" could otherwise turn a paid booking back to unpaid. Here every status change has rules
(for example, only an unpaid booking can become paid), so a late message can't move a booking backwards.

**10. Maya can see other people's bookings.**
This is the big one in Supabase apps, because the app talks to the database directly.
*RLS* (Row Level Security) is a rule inside the database itself: each person only gets their own rows.
Maya sees her bookings, Ava sees bookings made with her, and nobody else sees either. Ava sees Maya's name, but only
because Maya booked her. The app can't write to any money table at all, and a customer can't make themselves a pro.
`npm run verify:rls` proves this by signing in as real users and trying.

**11. Ava refunds a booking. Who gives the money back?**
Here a refund returns everything to Maya, pulls Ava's share back from her Stripe account, and returns GlowBook's fee.
The refund button asks "Tap to confirm" first, so it can't happen by accident.

**12. Ava taps Pay out twice.**
Each payout attempt gets its own id. A retry after a network error reuses it, so Stripe sends the money only once.
If the second tap reaches Stripe while the first is still running, Stripe answers "busy" (a 409). Without care that
showed Ava an error even though her payout went through. Here the server waits a moment and asks again with the same
id, as Stripe recommends, and gets the one real payout back. The same retry covers bookings, refunds and new accounts.
Ava also sees money as **Clearing** for about 2 days (Stripe holds card payments that long), with a note saying why
the payout button is off.

**13. Ava refunds a booking she was already paid out for.**
Her share has left Stripe, so pulling it back leaves her balance below zero. Without care she sees "-$80.75" and a
Pay out button that still works. Here the app says "A refund came after your last payout, so you owe this back. It
comes out of your next bookings." and turns Pay out off until the balance is positive again.

**14. Stripe asks a pro for more details.**
Stripe reports these as codes like `individual.ssn_last_4` or `external_account`. Shown raw, a pro has no idea what
to do. Here they become plain words ("last 4 of SSN, bank account") with a **Continue setup** button and an
**I've finished, check again** button.

**15. A developer runs the test scripts with the real Stripe key.**
The scripts refuse to start unless the key is a test key.

**16. "What happened to this booking?"**
Every status change is saved with a timestamp (`booking_status_history`), and every function writes one log line
per event, so support can answer that question in a minute.

## Found by using it, and fixed

Every one of these was found by tapping through the app as each role on a phone, fixed, and checked again.

| What happened | Fix |
| --- | --- |
| Signing up on the live project was refused (email confirmation was on) | Confirmation off for the demo, and a clearer sign-up screen with the role picked on it |
| A double-tapped payout sometimes showed "Payments are having a problem" | Wait and retry with the same id when Stripe says "busy" (case 12) |
| Refund after payout showed -$80.75 with Pay out still on | Plain explanation, Pay out turned off (case 13) |
| Onboarding showed Stripe codes like `individual.ssn_last_4` | Plain words (case 14) |
| The card form started folded, one extra tap before typing | Opens straight away; Link and other wallets hidden |
| "Ready For Bookings" and other odd capitals | Labels written properly instead of auto-capitalised |
| Pros couldn't see who booked them | Pros see the customer's name, and only for people who booked them |
| A canceled or refunded amount looked the same as a paid one | Crossed out |
| Re-seeding a fresh database lost the demo pro's Stripe link | Seed finds the demo account by a tag on it and links it again |
| Stripe's floating test-mode badge covered the Pay button | Turned off in the Stripe.js options |
| Back from Stripe, "Checking your details..." stayed on screen | Replaced by the result once Stripe answers |

## Words used above

| Word | Plain meaning |
| --- | --- |
| Edge Function | A small piece of server code. The app calls it for anything that touches money. |
| Webhook | Stripe calling our server to say "this happened". The only source of truth for payments. |
| Idempotency key | A label on a request. Send the same label twice and Stripe does the work once. |
| Unique index | A database rule that refuses a second copy of something. |
| RLS | Rules inside the database that decide who can see or change each row. |
| Realtime | The database pushes changes to the app, so screens update on their own. |
| Destination charge | Maya pays GlowBook, Stripe moves Ava's share to her account in the same step, GlowBook keeps 15%. |
| Connected account | Ava's own Stripe account under GlowBook. Stripe handles her ID check and bank details. |
| Deep link | A `glowbook://` link that brings the phone back into the app, used after Stripe onboarding. |

## Run the checks

```bash
npm run verify:payments   # 26 checks: double taps, webhooks, replay, forgery, declines, refunds, payouts
npm run verify:rls        # 22 checks: who can read and write what, from real signed-in users
npm test                  # unit tests for the fee split
```

Nothing is mocked. The checks sign in as the demo users, call the deployed Edge Functions, pay with Stripe test
cards and wait for the real webhooks to update the database.

## Layout

```
app/                      React app + Capacitor (ios/, android/)
  src/lib/api.ts          typed calls to the Edge Functions
  src/lib/native.ts       everything that differs on phones: system browser, deep links
  src/lib/catalog.ts      photo, category and blurb for each service
  src/assets/             Figtree font and the service photos
  src/hooks/useLiveRows   Realtime-backed lists (RLS applies to live updates too)
supabase/
  migrations/             one file: schema, RLS, webhook event log, status history
  functions/_shared/      HTTP layer, clients, Stripe Connect helpers, pricing, logging, event list
  functions/*/index.ts    one file per endpoint
scripts/                  setup-stripe, seed, verify-payments, verify-rls
```

The database is one migration, cleaned up to only what the app uses: tables, the sign-up trigger, the
one-open-booking rule, status history, the webhook log and RLS. The app can read its own rows and nothing else;
every write goes through an Edge Function.

`supabase/functions/_shared/pricing.ts` is the one place the fee is defined. The app imports the same file.
`_shared/webhook-events.ts` is the one list of Stripe events. The setup script subscribes to it, and the webhook
won't compile if an event in it has no handler. `_shared/bookings.ts` holds the booking statuses, shared the same way.

## Set up your own copy

```bash
npm install
cp .env.example .env.local    # fill in Supabase URL + keys and the Stripe publishable key
cp .env.example .dev.vars     # fill in the Stripe secret key (test mode)
supabase link --project-ref <ref> && supabase db push
npm run setup:stripe          # creates both webhook destinations, saves their signing secrets
npm run deploy                # pushes secrets and deploys the Edge Functions
npm run seed                  # demo customer, demo pro and services
npm run dev                   # web app on http://localhost:5173
```

Phones: `cd app && npm run cap:sync`, then open `ios/` in Xcode or `android/` in Android Studio.
The demo pro must finish Stripe's test onboarding once (tap **Set up payouts** as the pro) before bookings work.

## Not in this demo

These need the real business's accounts, so they're left out on purpose:

- Push notifications (APNs + FCM) and opening the right screen from a notification
- Sign in with Apple and in-app account deletion
- App Store and Play Store submission, including Google's closed testing
- Apple Pay and Google Pay (they need a verified domain and merchant ids)
