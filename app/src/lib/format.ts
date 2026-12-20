const WHEN = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
const DAY = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric' });

/** "Dec 20, 11:22 AM" */
export const formatWhen = (iso: string) => WHEN.format(new Date(iso));

/** "Dec 22" */
export const formatDay = (iso: string) => DAY.format(new Date(iso));

/** How long a small error under a list row stays on screen. */
export const ROW_ERROR_MS = 8000;

// Stripe names what it still needs as field paths ("individual.dob.day").
// Pros should read plain words, once each.
const REQUIREMENT_LABELS: [prefix: string, label: string][] = [
  ['external_account', 'bank account'],
  ['individual.first_name', 'legal name'],
  ['individual.last_name', 'legal name'],
  ['individual.dob', 'date of birth'],
  ['individual.address', 'home address'],
  ['individual.phone', 'phone number'],
  ['individual.email', 'email'],
  ['individual.ssn_last_4', 'last 4 of SSN'],
  ['individual.id_number', 'ID number'],
  ['individual.verification', 'photo ID'],
  ['business_profile', 'business details'],
  ['settings.payments.statement_descriptor', 'name on card statements'],
  ['tos_acceptance', "Stripe's terms"],
];

/** ["individual.dob.day", "external_account"] -> "date of birth, bank account" */
export function describeRequirements(fields: string[]): string {
  const labels = fields.map((f) => REQUIREMENT_LABELS.find(([prefix]) => f.startsWith(prefix))?.[1] ?? 'a few details');
  return [...new Set(labels)].join(', ');
}
