-- Keep RLS fast for busy pros. Tested with 500,000 bookings and a pro who has 100,000.

-- A pro may see a customer's name only if that customer booked them. The old policy
-- checked this with a subquery on bookings, which ran the bookings policy again and
-- scanned all of the pro's bookings for every name on screen (about 2ms each).
-- This function skips the nested policy and looks up one customer's bookings by index.
create function public.is_my_customer(p_customer uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.bookings
    where customer_id = p_customer and pro_id = (select auth.uid())
  );
$$;

revoke execute on function public.is_my_customer(uuid) from public, anon;
grant execute on function public.is_my_customer(uuid) to authenticated;

drop policy "profiles: pros, self, and my customers" on public.profiles;

create policy "profiles: pros, self, and my customers" on public.profiles
  for select to authenticated
  using (role = 'pro' or id = (select auth.uid()) or public.is_my_customer(id));

-- The lookup above, as one index hit. Also the index for the customer_id foreign key.
create index bookings_customer_pro_idx on public.bookings (customer_id, pro_id);

-- Every foreign key gets an index, so deleting a service never scans all bookings.
create index bookings_service_id_idx on public.bookings (service_id);
