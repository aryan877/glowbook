import { useEffect, useState } from 'react';
import { supabase } from '../lib/supabase';
import type { Profile } from '../lib/types';

type SessionState = { status: 'loading' } | { status: 'signed-out' } | { status: 'signed-in'; profile: Profile };

export function useSession(): SessionState {
  const [state, setState] = useState<SessionState>({ status: 'loading' });

  useEffect(() => {
    const load = async (userId: string | undefined) => {
      if (!userId) return setState({ status: 'signed-out' });
      const { data } = await supabase.from('profiles').select('id, role, display_name').eq('id', userId).single();
      setState(data ? { status: 'signed-in', profile: data as Profile } : { status: 'signed-out' });
    };

    const { data: sub } = supabase.auth.onAuthStateChange((event, session) => {
      // Token refreshes don't change who is signed in.
      if (event === 'INITIAL_SESSION' || event === 'SIGNED_IN' || event === 'SIGNED_OUT') {
        // Run outside the auth callback, as supabase-js recommends.
        setTimeout(() => void load(session?.user.id), 0);
      }
    });
    return () => sub.subscription.unsubscribe();
  }, []);

  return state;
}
