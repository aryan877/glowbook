import { type ReactNode, useState } from 'react';
import { CalendarHeart, Scissors } from 'lucide-react';
import welcome from '../assets/photos/welcome.webp';
import { Button, ErrorNote, Logo } from '../components/ui';
import { useAction } from '../hooks/useAction';
import { config, supabase } from '../lib/supabase';
import type { Role } from '../lib/types';

type Mode = 'sign-up' | 'sign-in';

// Accounts made by `npm run seed`, for a one-tap tour of the app.
const DEMO = [
  { email: 'customer@glowbook.test', label: 'Maya (customer)' },
  { email: 'pro@glowbook.test', label: 'Ava Studio (pro)' },
];

export function SignIn() {
  const [mode, setMode] = useState<Mode>('sign-up');
  const [role, setRole] = useState<Role>('customer');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');

  // The profile (with its role) is created by a database trigger from this sign-up data.
  const submit = useAction(async () => {
    const { error } = mode === 'sign-up'
      ? await supabase.auth.signUp({ email, password, options: { data: { role, display_name: name.trim() } } })
      : await supabase.auth.signInWithPassword({ email, password });
    if (error) throw error;
  });

  const demo = useAction(async (demoEmail: string) => {
    const { error } = await supabase.auth.signInWithPassword({ email: demoEmail, password: config.demoPassword });
    if (error) throw error;
  });

  return (
    <main className="signin">
      <div className="signin-photo" style={{ backgroundImage: `url(${welcome})` }}>
        <div className="signin-brand">
          <Logo size={44} />
          <h1>GlowBook</h1>
          <p>Book hair and nail pros. Pay in the app.</p>
        </div>
      </div>

      <div className="signin-panel">
        <div className="segmented" role="tablist">
          {(['sign-up', 'sign-in'] as const).map((m) => (
            <button key={m} role="tab" aria-selected={mode === m} onClick={() => setMode(m)}>
              {m === 'sign-up' ? 'Create account' : 'Sign in'}
            </button>
          ))}
        </div>

        <form
          className="form"
          onSubmit={(e) => {
            e.preventDefault();
            void submit.run();
          }}
        >
          {mode === 'sign-up' && (
            <>
              <div className="role-pick" role="radiogroup" aria-label="I am">
                <RoleOption value="customer" current={role} onPick={setRole} icon={<CalendarHeart size={22} />} title="I want to book" />
                <RoleOption value="pro" current={role} onPick={setRole} icon={<Scissors size={22} />} title="I'm a pro" />
              </div>
              <Field label={role === 'pro' ? 'Business name' : 'Your name'}>
                <input value={name} onChange={(e) => setName(e.target.value)} required maxLength={80} autoComplete="name" />
              </Field>
            </>
          )}
          <Field label="Email">
            <input
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              required
              autoComplete="email"
              autoCapitalize="none"
            />
          </Field>
          <Field label="Password">
            <input
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              required
              minLength={6}
              autoComplete={mode === 'sign-up' ? 'new-password' : 'current-password'}
            />
          </Field>
          <ErrorNote message={submit.error} />
          <Button type="submit" pending={submit.pending}>{mode === 'sign-up' ? 'Create account' : 'Sign in'}</Button>
        </form>

        {config.demoPassword && (
          <div className="demo">
            <span>Just looking? Try a demo account</span>
            <div className="demo-buttons">
              {DEMO.map((d) => (
                <button key={d.email} className="chip" onClick={() => void demo.run(d.email)} disabled={demo.pending}>
                  {d.label}
                </button>
              ))}
            </div>
            <ErrorNote message={demo.error} />
          </div>
        )}
      </div>
    </main>
  );
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="field">
      <span>{label}</span>
      {children}
    </label>
  );
}

function RoleOption(
  { value, current, onPick, icon, title }: {
    value: Role;
    current: Role;
    onPick: (r: Role) => void;
    icon: ReactNode;
    title: string;
  },
) {
  return (
    <button type="button" role="radio" className="role-option" aria-checked={current === value} onClick={() => onPick(value)}>
      {icon}
      <strong>{title}</strong>
    </button>
  );
}
