import { useCallback, useEffect, useState } from 'react';
import { supabase } from '../lib/supabase';

/**
 * Rows from a table, kept live with Supabase Realtime.
 * RLS decides which rows each user gets, for both the query and the live updates,
 * so a booking flips to "paid" on screen the moment the webhook writes it.
 */
export function useLiveRows<T>(table: 'bookings' | 'payouts', select: string, orderBy: string) {
  const [rows, setRows] = useState<T[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  const reload = useCallback(async () => {
    const { data, error } = await supabase.from(table).select(select).order(orderBy, { ascending: false }).limit(50);
    if (error) setError(error.message);
    else {
      setRows(data as T[]);
      setError(null);
    }
    setLoading(false);
  }, [table, select, orderBy]);

  useEffect(() => {
    // Load once the subscription is open, so no change can slip in between the load and the subscribe.
    const channel = supabase
      .channel(`live-${table}`)
      .on('postgres_changes', { event: '*', schema: 'public', table }, () => void reload())
      .subscribe((state) => {
        if (state === 'SUBSCRIBED') void reload();
      });
    return () => void supabase.removeChannel(channel);
  }, [table, reload]);

  return { rows, error, loading, reload };
}
