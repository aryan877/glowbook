import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import { defineConfig, loadEnv } from 'vite';

const repoRoot = fileURLToPath(new URL('..', import.meta.url));

// One env file for the whole repo (../.env.local). Only these public values
// reach the browser bundle; the service-role and Stripe secret keys never do.
const PUBLIC_ENV = ['SUPABASE_URL', 'SUPABASE_ANON_KEY', 'STRIPE_PUBLISHABLE_KEY', 'DEMO_PASSWORD'] as const;

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, repoRoot, '');
  return {
    plugins: [react()],
    resolve: { alias: { '@shared': fileURLToPath(new URL('../supabase/functions/_shared', import.meta.url)) } },
    define: Object.fromEntries(
      PUBLIC_ENV.map((key) => [`import.meta.env.VITE_${key}`, JSON.stringify(env[key] ?? '')]),
    ),
    test: { environment: 'node' },
  };
});
