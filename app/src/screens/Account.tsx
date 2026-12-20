import { useEffect, useState } from 'react';
import { CreditCard, LogOut } from 'lucide-react';
import { Button } from '../components/ui';
import { supabase } from '../lib/supabase';
import type { Profile } from '../lib/types';

export function Account({ profile }: { profile: Profile }) {
  const [email, setEmail] = useState('');
  useEffect(() => {
    void supabase.auth.getUser().then(({ data }) => setEmail(data.user?.email ?? ''));
  }, []);

  return (
    <>
      <header className="page-head"><h1>Account</h1></header>
      <section className="profile">
        <span className="avatar" aria-hidden>{profile.display_name.charAt(0).toUpperCase()}</span>
        <div>
          <strong>{profile.display_name}</strong>
          <span className="meta">{email}</span>
          <span className="role-tag">{profile.role === 'pro' ? 'Pro account' : 'Customer'}</span>
        </div>
      </section>
      <p className="test-mode">
        <CreditCard size={18} />
        <span>Payments run in Stripe test mode. Use test cards; no real money moves.</span>
      </p>
      <Button variant="secondary" onClick={() => void supabase.auth.signOut()}>
        <LogOut size={18} /> Sign out
      </Button>
    </>
  );
}
