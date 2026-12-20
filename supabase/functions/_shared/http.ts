// Small HTTP layer so every function handles CORS, JSON and errors the same way.
import { log } from './log.ts';

export class HttpError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

export function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  });
}

/** Wrap a POST handler: CORS preflight, JSON body, typed errors. */
export function serveJson<T>(handler: (req: Request, body: T) => Promise<unknown>) {
  Deno.serve(async (req) => {
    if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
    if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405);
    try {
      return json(await handler(req, await readJson<T>(req)));
    } catch (err) {
      if (err instanceof HttpError) return json({ error: err.message }, err.status);
      if (isStripeError(err)) {
        const path = new URL(req.url).pathname;
        // Card problems ("Your card was declined") are written for customers. Everything
        // else is our bug or Stripe being down: log the details, show a plain message.
        if (err.type === 'StripeCardError') {
          log.warn('Card error', { path, code: err.code });
          return json({ error: err.message }, 402);
        }
        log.error('Stripe request failed', { path, type: err.type, code: err.code, error: err.message });
        return json({ error: 'Payments are having a problem right now. Please try again.' }, 502);
      }
      log.error('Unhandled error', { path: new URL(req.url).pathname, error: err });
      return json({ error: 'Something went wrong' }, 500);
    }
  });
}

async function readJson<T>(req: Request): Promise<T> {
  const raw = await req.text();
  try {
    return (raw ? JSON.parse(raw) : {}) as T;
  } catch {
    throw new HttpError(400, 'Body must be JSON');
  }
}

interface StripeLikeError {
  type: string;
  message: string;
  code?: string;
  statusCode?: number;
}

function isStripeError(err: unknown): err is StripeLikeError {
  return typeof err === 'object' && err !== null && String((err as StripeLikeError).type).startsWith('Stripe');
}

export function env(name: string): string {
  const value = Deno.env.get(name);
  if (!value) throw new Error(`Missing env var ${name}`);
  return value;
}
