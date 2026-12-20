-- GlowBook database.
--
-- The rule for the whole schema: the app may only READ, and only its own rows (RLS).
-- Every write goes through an Edge Function using the service role, after it has
-- checked who is calling. So the app can never mark a booking paid, change a price
-- or touch someone else's money.

-- Types ----------------------------------------------------------------------

create type public.user_role as enum ('customer', 'pro');

create type public.booking_status as enum (
  'awaiting_payment', -- PaymentIntent created, not paid yet
  'payment_failed',   -- card declined; still open, the customer retries the same booking
  'paid',             -- Stripe confirmed the payment (webhook)
  'canceled',         -- closed before it was paid
  'refund_pending',   -- refund requested, waiting for Stripe
  'refunded',         -- refund confirmed, the pro's share was pulled back
  'disputed'          -- the customer opened a chargeback
);

create type public.stripe_event_status as enum ('processing', 'processed', 'failed');

create function public.touch_updated_at() returns trigger
language plpgsql set search_path = '' as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

-- People ---------------------------------------------------------------------

create table public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  role public.user_role not null,
  display_name text not null check (char_length(display_name) between 1 and 80),
  created_at timestamptz not null default now()
);

-- Every new sign-up gets a profile. Role and name come from the sign-up form.
create function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.profiles (id, role, display_name)
  values (
    new.id,
    coalesce((new.raw_user_meta_data ->> 'role')::public.user_role, 'customer'),
    coalesce(nullif(trim(new.raw_user_meta_data ->> 'display_name'), ''), split_part(new.email, '@', 1))
  );
  return new;
end;
$$;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- A pro's Stripe connected account. Its own table so only that pro can read it.
create table public.payout_accounts (
  pro_id uuid primary key references public.profiles (id) on delete cascade,
  stripe_account_id text not null unique,
  charges_enabled boolean not null default false,
  payouts_enabled boolean not null default false,
  updated_at timestamptz not null default now()
);

create trigger payout_accounts_touch before update on public.payout_accounts
  for each row execute function public.touch_updated_at();

-- What can be booked ---------------------------------------------------------

create table public.services (
  id uuid primary key default gen_random_uuid(),
  pro_id uuid not null references public.profiles (id) on delete cascade,
  name text not null check (char_length(name) between 1 and 80),
  price_cents integer not null check (price_cents between 100 and 100000),
  duration_minutes integer not null check (duration_minutes between 15 and 480)
);

create index services_pro_id_idx on public.services (pro_id);

-- Bookings -------------------------------------------------------------------

create table public.bookings (
  id uuid primary key default gen_random_uuid(),
  customer_id uuid not null references public.profiles (id),
  pro_id uuid not null references public.profiles (id),
  service_id uuid not null references public.services (id),
  amount_cents integer not null check (amount_cents > 0),
  platform_fee_cents integer not null check (platform_fee_cents >= 0),
  status public.booking_status not null default 'awaiting_payment',
  payment_intent_id text unique,
  refund_id text unique,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (platform_fee_cents < amount_cents),
  check (customer_id <> pro_id)
);

create index bookings_customer_id_idx on public.bookings (customer_id, created_at desc);
create index bookings_pro_id_idx on public.bookings (pro_id, created_at desc);

-- One unpaid booking per customer per service. A double tap, an app retry or a
-- retry after a declined card gets this booking back instead of a second one.
create unique index bookings_one_open_per_service
  on public.bookings (customer_id, service_id)
  where status in ('awaiting_payment', 'payment_failed');

create trigger bookings_touch before update on public.bookings
  for each row execute function public.touch_updated_at();

-- Every status change, kept forever, so "what happened to this booking?" has an answer.
create table public.booking_status_history (
  id bigint generated always as identity primary key,
  booking_id uuid not null references public.bookings (id) on delete cascade,
  from_status public.booking_status,
  to_status public.booking_status not null,
  changed_at timestamptz not null default now()
);

create index booking_status_history_booking_idx on public.booking_status_history (booking_id, changed_at);

create function public.log_booking_status() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'INSERT' or new.status is distinct from old.status then
    insert into public.booking_status_history (booking_id, from_status, to_status)
    values (new.id, case when tg_op = 'UPDATE' then old.status end, new.status);
  end if;
  return new;
end;
$$;

create trigger bookings_status_history
  after insert or update of status on public.bookings
  for each row execute function public.log_booking_status();

-- Payouts: a copy of the pro's Stripe payouts, kept current by webhooks.
create table public.payouts (
  id text primary key, -- po_...
  pro_id uuid not null references public.profiles (id) on delete cascade,
  amount_cents integer not null,
  status text not null,
  arrival_date timestamptz,
  updated_at timestamptz not null default now()
);

create index payouts_pro_id_idx on public.payouts (pro_id, updated_at desc);

create trigger payouts_touch before update on public.payouts
  for each row execute function public.touch_updated_at();

-- Stripe webhooks ------------------------------------------------------------

-- Every Stripe event we have seen. Stripe can send the same event twice; the
-- primary key means we act on it once. Failures keep their error for support.
create table public.stripe_events (
  id text primary key, -- evt_...
  type text not null,
  account text,        -- the pro's account, for Connect events
  status public.stripe_event_status not null default 'processing',
  attempts integer not null default 1,
  last_error text,
  received_at timestamptz not null default now(),
  claimed_at timestamptz not null default now(),
  processed_at timestamptz
);

-- Returns true when the caller should apply the event: first delivery, a retry of
-- one that failed, or one whose last run crashed (claim older than 5 minutes).
-- Returns false for duplicates already done or still being handled.
create function public.claim_stripe_event(p_id text, p_type text, p_account text)
returns boolean
language plpgsql security definer set search_path = '' as $$
declare
  claimed boolean;
begin
  insert into public.stripe_events as e (id, type, account)
  values (p_id, p_type, p_account)
  on conflict (id) do update
    set status = 'processing', attempts = e.attempts + 1, last_error = null, claimed_at = now()
    where e.status = 'failed'
       or (e.status = 'processing' and e.claimed_at < now() - interval '5 minutes')
  returning true into claimed;
  return coalesce(claimed, false);
end;
$$;

create function public.finish_stripe_event(p_id text, p_error text default null)
returns void
language sql security definer set search_path = '' as $$
  update public.stripe_events
  set status = case when p_error is null then 'processed'::public.stripe_event_status else 'failed' end,
      last_error = p_error,
      processed_at = case when p_error is null then now() end
  where id = p_id;
$$;

revoke execute on function public.claim_stripe_event(text, text, text) from public, anon, authenticated;
revoke execute on function public.finish_stripe_event(text, text) from public, anon, authenticated;

-- Who can read what (RLS) ----------------------------------------------------

alter table public.profiles enable row level security;
alter table public.payout_accounts enable row level security;
alter table public.services enable row level security;
alter table public.bookings enable row level security;
alter table public.booking_status_history enable row level security;
alter table public.payouts enable row level security;
alter table public.stripe_events enable row level security; -- no policy: server only

-- Pros are public (customers pick one). Customers are visible to themselves and
-- to the pros they booked, so a pro can see who is coming. Nobody else.
create policy "profiles: pros, self, and my customers" on public.profiles
  for select to authenticated
  using (
    role = 'pro'
    or id = (select auth.uid())
    or exists (
      select 1 from public.bookings b
      where b.customer_id = profiles.id and b.pro_id = (select auth.uid())
    )
  );

create policy "payout_accounts: own" on public.payout_accounts
  for select to authenticated
  using (pro_id = (select auth.uid()));

create policy "services: anyone signed in" on public.services
  for select to authenticated
  using (true);

create policy "bookings: customer or pro of the booking" on public.bookings
  for select to authenticated
  using (customer_id = (select auth.uid()) or pro_id = (select auth.uid()));

create policy "booking history: customer or pro of the booking" on public.booking_status_history
  for select to authenticated
  using (exists (
    select 1 from public.bookings b
    where b.id = booking_id
      and (b.customer_id = (select auth.uid()) or b.pro_id = (select auth.uid()))
  ));

create policy "payouts: own" on public.payouts
  for select to authenticated
  using (pro_id = (select auth.uid()));

-- The app never writes. Belt and braces on top of RLS having no write policies.
revoke insert, update, delete, truncate on all tables in schema public from anon, authenticated;

-- Live updates for the booking and payout lists (RLS applies to these too).
alter publication supabase_realtime add table public.bookings, public.payouts;
