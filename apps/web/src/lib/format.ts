const fmtCache = new Map<string, Intl.NumberFormat>();
function nf(currency: string, digits: number) {
  const k = currency + digits;
  if (!fmtCache.has(k)) fmtCache.set(k, new Intl.NumberFormat(undefined, { style: 'currency', currency, minimumFractionDigits: digits, maximumFractionDigits: digits }));
  return fmtCache.get(k)!;
}
// Totals are shown in the person's display currency (set from insights as they load); a single
// plan's prices are shown in the currency it's actually paid in (pass `currency`).
let display = 'USD';
export function setDisplayCurrency(c: string | null | undefined) { if (c && /^[A-Z]{3}$/.test(c)) display = c; }
export const displayCurrency = () => display;

/** $1,234 for big round figures, $12.99 for prices. */
export function money(n: number | null | undefined, opts: { cents?: boolean; currency?: string | null } = {}) {
  if (n === null || n === undefined || !Number.isFinite(n)) return '—';
  const cents = opts.cents ?? Math.abs(n) < 1000;
  try { return nf(opts.currency || display, cents ? 2 : 0).format(n); } catch { return `${opts.currency || display} ${n.toFixed(cents ? 2 : 0)}`; }
}

const DAY = 86_400_000;
const parseISO = (iso: string) => { const [y, m, d] = iso.slice(0, 10).split('-').map(Number); return new Date(Date.UTC(y, m - 1, d)); };
export function shortDate(iso: string | null | undefined) {
  if (!iso) return '—';
  const d = parseISO(iso);
  const thisYear = d.getUTCFullYear() === new Date().getFullYear();
  return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', ...(thisYear ? {} : { year: 'numeric' }), timeZone: 'UTC' });
}
export function longDate(iso: string | null | undefined) {
  if (!iso) return '—';
  return parseISO(iso).toLocaleDateString(undefined, { month: 'long', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
}
export function inDays(n: number) {
  if (n === 0) return 'Today';
  if (n === 1) return 'Tomorrow';
  if (n < 0) return `${-n} days ago`;
  if (n < 14) return `In ${n} days`;
  return `In ${Math.round(n / 7)} weeks`;
}
export function ago(ts: string | null | undefined) {
  if (!ts) return 'never';
  const s = (Date.now() - new Date(ts).getTime()) / 1000;
  if (s < 45) return 'just now';
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86400) return `${Math.round(s / 3600)} h ago`;
  if (s < 86400 * 30) return `${Math.round(s / 86400)} d ago`;
  return new Date(ts).toLocaleDateString();
}
export const todayISO = () => new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10);
export const ordinal = (n: number) => n + (n % 100 >= 11 && n % 100 <= 13 ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] || 'th');
export const perMonth = (perYear: number | null | undefined) => (perYear ? perYear / 12 : 0);
export { DAY };
