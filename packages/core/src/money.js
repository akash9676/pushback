// Money in many currencies. Every charge keeps the currency it was paid in; totals are converted to
// one display currency with exchange rates (the ECB reference rates, refreshed daily by the server).

/** ECB reference rates (units per 1 EUR). Used when the server can't fetch fresh ones. */
export const FALLBACK_RATES = {
  date: '2026-12-02',
  rates: {
    EUR: 1, AUD: 1.6386, BRL: 6.0715, CAD: 1.5477, CHF: 0.9223, CNY: 7.2306, CZK: 24.337, DKK: 7.4734, GBP: 0.83385,
    HKD: 8.5072, HUF: 368.83, IDR: 19988.12, ILS: 3.5439, INR: 100.949, ISK: 137.0, JPY: 175.17, KRW: 1441.01, MXN: 21.2887,
    MYR: 4.5194, NOK: 10.684, NZD: 2.0022, PHP: 69.466, PLN: 4.4228, RON: 5.3379, SEK: 11.228, SGD: 1.4055, THB: 36.97,
    TRY: 55.2163, USD: 1.0856, ZAR: 18.9029,
  },
};

/** Currencies people can pick for display, in a sensible order. */
export const CURRENCIES = ['USD', 'EUR', 'GBP', 'INR', 'CAD', 'AUD', 'CHF', 'JPY', 'SEK', 'NOK', 'DKK', 'PLN', 'CZK', 'HUF', 'RON', 'NZD', 'SGD', 'HKD', 'BRL', 'MXN', 'ZAR', 'TRY', 'ILS', 'KRW', 'CNY', 'THB', 'MYR', 'IDR', 'PHP', 'ISK'];

const SYMBOLS = { USD: '$', EUR: '€', GBP: '£', INR: '₹', JPY: '¥', KRW: '₩', CNY: 'CN¥', CAD: 'CA$', AUD: 'A$', NZD: 'NZ$', HKD: 'HK$', SGD: 'S$', BRL: 'R$', MXN: 'MX$', ILS: '₪', TRY: '₺', THB: '฿', PHP: '₱', PLN: 'zł', ZAR: 'R' };
const NO_CENTS = new Set(['JPY', 'KRW', 'HUF', 'ISK', 'IDR']);

/** A tidy ISO 4217 code, or null. */
export function normCurrency(c) {
  const s = typeof c === 'string' ? c.trim().toUpperCase() : '';
  return /^[A-Z]{3}$/.test(s) ? s : null;
}

/** Rates may come from the server (fresh) or fall back to the built-in table. */
function rateOf(cur, rates) {
  if (cur === 'EUR') return 1;
  const r = (rates && rates[cur]) || FALLBACK_RATES.rates[cur];
  return Number.isFinite(r) && r > 0 ? r : null;
}

/** Convert between currencies. Unknown currencies pass through unchanged rather than vanish. */
export function convert(amount, from, to, rates) {
  if (!amount || !from || !to || from === to) return amount;
  const a = rateOf(from, rates), b = rateOf(to, rates);
  if (!a || !b) return amount;
  return (amount / a) * b;
}

export function canConvert(cur, rates) { return !!rateOf(cur, rates); }

/** "€12.99", "$1,234.00", "₹499.00", "¥1,500", "CHF 9.90". Plain JS so it works in any runtime. */
export function formatMoney(n, currency = 'USD', opts = {}) {
  const cur = normCurrency(currency) || 'USD';
  const digits = NO_CENTS.has(cur) || opts.cents === false ? 0 : 2;
  const abs = Math.abs(Number(n) || 0);
  const fixed = abs.toFixed(digits);
  const [int, dec] = fixed.split('.');
  const grouped = int.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  const num = dec ? grouped + '.' + dec : grouped;
  const sym = SYMBOLS[cur];
  return (n < 0 ? '-' : '') + (sym ? sym + num : cur + ' ' + num);
}

/** A round-looking threshold in any currency: $10 becomes €10, £8, ₹1,000, ¥1,500. */
export function niceAmount(usd, currency, rates) {
  const v = convert(usd, 'USD', currency, rates);
  if (!v) return usd;
  const p = Math.pow(10, Math.floor(Math.log10(v)));
  const steps = [1, 1.5, 2, 2.5, 3, 5, 8, 10];
  return steps.map((s) => s * p).reduce((best, x) => (Math.abs(x - v) < Math.abs(best - v) ? x : best), p);
}

/**
 * The currency to show totals in: the person's choice, or (on "auto") the one most of their
 * recurring spending is in.
 */
export function pickCurrency(preferred, used) {
  const p = normCurrency(preferred);
  if (p) return p;
  let best = null, n = -1;
  for (const [cur, count] of Object.entries(used || {})) if (count > n) { best = cur; n = count; }
  return best || 'USD';
}
