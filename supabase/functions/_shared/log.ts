// One JSON line per log entry, so Supabase's log explorer can filter by field
// (event_id, booking_id, account...). Never log card data, secrets or tokens.

type Level = 'info' | 'warn' | 'error';

function write(level: Level, message: string, fields: Record<string, unknown> = {}) {
  const entry = { level, message, ...fields, at: new Date().toISOString() };
  const line = JSON.stringify(entry, (_key, value) => (value instanceof Error ? value.message : value));
  if (level === 'error') console.error(line);
  else if (level === 'warn') console.warn(line);
  else console.log(line);
}

export const log = {
  info: (message: string, fields?: Record<string, unknown>) => write('info', message, fields),
  warn: (message: string, fields?: Record<string, unknown>) => write('warn', message, fields),
  error: (message: string, fields?: Record<string, unknown>) => write('error', message, fields),
};
