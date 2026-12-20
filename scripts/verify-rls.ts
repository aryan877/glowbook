// Proves the database rules hold for real signed-in users, not just on paper:
// people see only their own money data and can't write it from the app.
import { admin, anonClient, callFunction, check, DEMO_USERS, finish, section, signIn, userId } from './lib.ts';

const customer = await signIn(DEMO_USERS.customer);
const other = await signIn(DEMO_USERS.otherCustomer);
const pro = await signIn(DEMO_USERS.pro);
const anon = anonClient();
const [customerId, proId] = [await userId(customer), await userId(pro)];

// A booking that belongs to `customer`, written with the service role the way the backend does.
const { data: service } = await admin.from('services').select('id, price_cents').eq('pro_id', proId).limit(1).single();
const { data: booking, error } = await admin
  .from('bookings')
  .insert({
    customer_id: customerId,
    pro_id: proId,
    service_id: service!.id,
    amount_cents: service!.price_cents,
    platform_fee_cents: 0,
    status: 'refunded',
  })
  .select('id')
  .single();
if (error) throw error;

try {
  section('Reading');
  const seen = async (client: typeof customer) =>
    (await client.from('bookings').select('id').eq('id', booking!.id)).data?.length ?? 0;
  check('customer sees their own booking', (await seen(customer)) === 1);
  check('pro sees a booking made with them', (await seen(pro)) === 1);
  check("another customer can't see it", (await seen(other)) === 0);
  check("signed-out visitor can't see it", (await seen(anon)) === 0);

  const history = await other.from('booking_status_history').select('id').eq('booking_id', booking!.id);
  check("another customer can't see its status history", history.data?.length === 0);

  const nameSeen = async (client: typeof customer) =>
    (await client.from('profiles').select('display_name').eq('id', customerId)).data?.length ?? 0;
  check("pro sees the name of a customer who booked them", (await nameSeen(pro)) === 1);
  check("another customer can't see that customer's profile", (await nameSeen(other)) === 0);

  const payoutAccounts = await customer.from('payout_accounts').select('pro_id');
  check("customer can't see any pro's payout account", payoutAccounts.data?.length === 0);

  const payouts = await customer.from('payouts').select('id');
  check("customer can't see payouts", payouts.data?.length === 0);

  const events = await customer.from('stripe_events').select('id');
  check("customer can't read the webhook event log", !!events.error || events.data?.length === 0);

  const services = await anon.from('services').select('id');
  check("signed-out visitor can't list services", services.data?.length === 0);

  section('Writing');
  const insert = await customer.from('bookings').insert({
    customer_id: customerId,
    pro_id: proId,
    service_id: service!.id,
    amount_cents: 1,
    platform_fee_cents: 0,
  });
  check("customer can't create a booking directly (only through create-booking)", !!insert.error);

  const markPaid = await customer.from('bookings').update({ status: 'paid' }).eq('id', booking!.id).select('id');
  check("customer can't mark a booking paid", !!markPaid.error || markPaid.data?.length === 0);

  const promote = await customer.from('profiles').update({ role: 'pro' }).eq('id', customerId);
  check("customer can't make themselves a pro", !!promote.error);

  const rename = await customer.from('profiles').update({ display_name: 'Hacked' }).eq('id', customerId).select('id');
  check("app can't edit profiles directly, not even its own", !!rename.error || rename.data?.length === 0);

  const fakeService = await customer.from('services').insert({
    pro_id: customerId,
    name: 'Fake',
    price_cents: 100,
    duration_minutes: 30,
  });
  check("customer can't add services", !!fakeService.error);

  const otherProService = await pro.from('services').insert({
    pro_id: proId,
    name: 'Mine',
    price_cents: 100,
    duration_minutes: 30,
  });
  check("pro can't add services directly either", !!otherProService.error);

  const claim = await customer.rpc('claim_stripe_event', { p_id: 'evt_fake', p_type: 'x', p_account: null });
  check("customer can't call the webhook bookkeeping functions", !!claim.error);

  section('Functions check roles');
  check('customer gets 403 from pro-payout', (await callFunction(customer, 'pro-payout', {})).status === 403);
  check('pro gets 403 from create-booking', (await callFunction(pro, 'create-booking', {})).status === 403);
  check('signed-out caller gets 401', (await callFunction(anon, 'connect-status')).status === 401);
  const foreign = await callFunction(other, 'cancel-booking', { bookingId: booking!.id });
  check("another customer can't cancel this booking (404)", foreign.status === 404);
} finally {
  await admin.from('bookings').delete().eq('id', booking!.id);
}

finish();
