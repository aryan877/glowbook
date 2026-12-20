import { createClient } from '@supabase/supabase-js';

function required(name: string, value: string): string {
  if (!value) throw new Error(`${name} is missing. Add it to the repo's .env.local (see .env.example)`);
  return value;
}

export const config = {
  supabaseUrl: required('SUPABASE_URL', import.meta.env.VITE_SUPABASE_URL),
  supabaseAnonKey: required('SUPABASE_ANON_KEY', import.meta.env.VITE_SUPABASE_ANON_KEY),
  stripePublishableKey: required('STRIPE_PUBLISHABLE_KEY', import.meta.env.VITE_STRIPE_PUBLISHABLE_KEY),
  demoPassword: import.meta.env.VITE_DEMO_PASSWORD,
};

export const supabase = createClient(config.supabaseUrl, config.supabaseAnonKey);
