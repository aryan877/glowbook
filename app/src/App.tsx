import { useState } from 'react';
import { CalendarCheck, House, UserRound, Wallet } from 'lucide-react';
import { Logo } from './components/ui';
import { useSession } from './hooks/useSession';
import { Account } from './screens/Account';
import { CustomerBookings, CustomerHome } from './screens/CustomerHome';
import { ProBookings, ProHome } from './screens/ProHome';
import { SignIn } from './screens/SignIn';
import type { Profile } from './lib/types';

type Tab = 'home' | 'bookings' | 'account';

export default function App() {
  const session = useSession();

  if (session.status === 'loading') return <main className="splash"><Logo size={56} /></main>;
  if (session.status === 'signed-out') return <SignIn />;
  return <SignedIn profile={session.profile} />;
}

function SignedIn({ profile }: { profile: Profile }) {
  const [tab, setTab] = useState<Tab>('home');
  const pro = profile.role === 'pro';

  const tabs: { id: Tab; label: string; icon: typeof House }[] = [
    { id: 'home', label: pro ? 'Earnings' : 'Home', icon: pro ? Wallet : House },
    { id: 'bookings', label: 'Bookings', icon: CalendarCheck },
    { id: 'account', label: 'Account', icon: UserRound },
  ];

  return (
    <div className="shell">
      <main className="screen" key={tab}>
        {tab === 'home' && (pro
          ? <ProHome name={profile.display_name} onSeeBookings={() => setTab('bookings')} />
          : <CustomerHome name={profile.display_name} onSeeBookings={() => setTab('bookings')} />)}
        {tab === 'bookings' && (pro ? <ProBookings /> : <CustomerBookings />)}
        {tab === 'account' && <Account profile={profile} />}
      </main>
      <nav className="tabbar" aria-label="Main">
        {tabs.map(({ id, label, icon: Icon }) => (
          <button key={id} className="tab" aria-current={tab === id ? 'page' : undefined} onClick={() => setTab(id)}>
            <span className="tab-icon"><Icon size={22} strokeWidth={tab === id ? 2.4 : 1.8} /></span>
            {label}
          </button>
        ))}
      </nav>
    </div>
  );
}
