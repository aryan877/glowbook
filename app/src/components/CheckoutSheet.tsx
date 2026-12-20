// Card form for one booking. Stripe's Payment Element collects the card, so
// card numbers never touch our code or servers. The booking turns "Paid" only
// when the signed webhook arrives; the list updates live when it does.
import { Elements, PaymentElement, useElements, useStripe } from '@stripe/react-stripe-js';
import { type Appearance, loadStripe } from '@stripe/stripe-js';
import { CircleCheck, Lock, X } from 'lucide-react';
import { useState } from 'react';
import { useAction } from '../hooks/useAction';
import { config } from '../lib/supabase';
import type { Checkout } from '../lib/types';
import { Button, ErrorNote, Money, ServicePhoto } from './ui';

// The test-mode helper badge would sit on top of the Pay button.
const stripePromise = loadStripe(config.stripePublishableKey, { developerTools: { assistant: { enabled: false } } });

// Stripe's card form, dressed to match the app.
const APPEARANCE: Appearance = {
  theme: 'stripe',
  variables: {
    colorPrimary: '#b8235a',
    colorText: '#21161b',
    colorTextSecondary: '#6b5a62',
    colorDanger: '#b42318',
    borderRadius: '12px',
    spacingUnit: '4px',
    fontSizeBase: '16px',
  },
  rules: {
    '.Input': { border: '1.5px solid #e9dfe3', boxShadow: 'none', padding: '13px 14px' },
    '.Input:focus': { border: '1.5px solid #b8235a', boxShadow: 'none' },
    '.Label': { fontWeight: '600', fontSize: '14px' },
  },
};

interface Props {
  checkout: Checkout;
  serviceName: string;
  onClose: () => void;
}

export function CheckoutSheet(props: Props) {
  return (
    <div className="sheet-backdrop" onClick={props.onClose}>
      <div className="sheet" onClick={(e) => e.stopPropagation()} role="dialog" aria-label="Pay for booking">
        <span className="grabber" aria-hidden />
        <Elements stripe={stripePromise} options={{ clientSecret: props.checkout.clientSecret, appearance: APPEARANCE }}>
          <PayForm {...props} />
        </Elements>
      </div>
    </div>
  );
}

function PayForm({ checkout, serviceName, onClose }: Props) {
  const stripe = useStripe();
  const elements = useElements();
  const [sent, setSent] = useState(false);
  const [ready, setReady] = useState(false);

  const pay = useAction(async () => {
    if (!stripe || !elements) return;
    const { error } = await stripe.confirmPayment({
      elements,
      redirect: 'if_required',
      confirmParams: { return_url: window.location.href },
    });
    if (error) throw new Error(error.message);
    setSent(true);
  });

  if (sent) {
    return (
      <div className="sheet-body sheet-done">
        <span className="done-mark"><CircleCheck size={44} strokeWidth={1.6} /></span>
        <h2>Payment sent</h2>
        <p>{serviceName} is marked Paid as soon as Stripe confirms it, usually within seconds.</p>
        <Button onClick={onClose}>Done</Button>
      </div>
    );
  }

  return (
    <div className="sheet-body">
      <header className="sheet-head">
        <ServicePhoto name={serviceName} size="small" />
        <div>
          <h2>{serviceName}</h2>
          <span className="meta">Pay now to confirm your booking</span>
        </div>
        <button className="icon-btn" onClick={onClose} aria-label="Close"><X size={20} /></button>
      </header>

      <dl className="summary">
        <div><dt>Your pro receives</dt><dd><Money cents={checkout.proPayoutCents} /></dd></div>
        <div><dt>GlowBook fee</dt><dd><Money cents={checkout.platformFeeCents} /></dd></div>
        <div className="summary-total"><dt>Total</dt><dd><Money cents={checkout.amountCents} /></dd></div>
      </dl>

      <PaymentElement
        options={{
          // Cards only, so open the card form straight away instead of a one-item menu.
          layout: { type: 'accordion', defaultCollapsed: false, radios: 'never' },
          wallets: { link: 'never' },
          defaultValues: { billingDetails: { address: { country: 'US' } } },
        }}
        onReady={() => setReady(true)}
      />
      <p className="test-cards">
        <strong>Test mode.</strong> 4242 4242 4242 4242 pays. 4000 0000 0000 0002 is declined.
      </p>
      <ErrorNote message={pay.error} />
      <Button onClick={() => void pay.run()} pending={pay.pending} disabled={!stripe || !ready}>
        Pay <Money cents={checkout.amountCents} />
      </Button>
      <p className="secure"><Lock size={14} /> Card details go straight to Stripe, never to GlowBook.</p>
    </div>
  );
}
