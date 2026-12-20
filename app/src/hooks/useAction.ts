import { useCallback, useEffect, useRef, useState } from 'react';

/**
 * Wraps an async handler with pending and error state, and ignores taps while
 * it runs. `run` keeps the same identity across renders, so it is safe in effect deps.
 */
export function useAction<A extends unknown[]>(
  handler: (...args: A) => Promise<unknown>,
  /** Hide the error after this long. For small inline errors that would otherwise go stale. */
  { clearErrorAfterMs }: { clearErrorAfterMs?: number } = {},
) {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const handlerRef = useRef(handler);
  const busy = useRef(false);

  useEffect(() => {
    handlerRef.current = handler;
  });

  useEffect(() => {
    if (!error || !clearErrorAfterMs) return;
    const timer = setTimeout(() => setError(null), clearErrorAfterMs);
    return () => clearTimeout(timer);
  }, [error, clearErrorAfterMs]);

  const run = useCallback(async (...args: A) => {
    if (busy.current) return;
    busy.current = true;
    setPending(true);
    setError(null);
    try {
      await handlerRef.current(...args);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      busy.current = false;
      setPending(false);
    }
  }, []);

  return { run, pending, error };
}
