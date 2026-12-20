// Pro dashboard data: onboarding state straight from Stripe, plus balance.
import { requireCaller, stripe } from '../_shared/clients.ts';
import { availableBalanceCents, findPayoutAccount, syncAccount } from '../_shared/connect.ts';
import { serveJson } from '../_shared/http.ts';

serveJson(async (req) => {
  const pro = await requireCaller(req, 'pro');
  const row = await findPayoutAccount(pro.id);
  if (!row) return { connected: false };

  const account = await stripe.accounts.retrieve(row.stripe_account_id);
  await syncAccount(account); // webhook does this too; this keeps the screen honest right after onboarding

  return {
    connected: true,
    accountId: account.id,
    chargesEnabled: account.charges_enabled,
    payoutsEnabled: account.payouts_enabled,
    requirementsDue: account.requirements?.currently_due ?? [],
    ...(await availableBalanceCents(account.id)),
  };
});
