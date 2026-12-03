// Exchange rates for showing totals in one currency. The ECB reference rates (via Frankfurter: free,
// no key, nothing about the person is sent) are refreshed twice a day. Offline servers set
// RATES_URL= (empty) and use the rates built into @pushback/core.
import type { FastifyBaseLogger } from 'fastify';
import { FALLBACK_RATES, type Rates } from '@pushback/core';

let current: { date: string; rates: Rates; live: boolean } = { date: FALLBACK_RATES.date, rates: FALLBACK_RATES.rates, live: false };

/** live: false means the built-in table is in use (shown as "approximate"). */
export function getRates() { return current; }

/** Accepts Frankfurter / ECB-style JSON: { base: 'EUR', date, rates: { USD: 1.08, … } }. */
export function parseRates(data: any): { date: string; rates: Rates } | null {
  if (!data || typeof data !== 'object' || !data.rates || typeof data.rates !== 'object') return null;
  const base = typeof data.base === 'string' ? data.base.toUpperCase() : 'EUR';
  const raw: Record<string, number> = { [base]: 1 };
  for (const [k, v] of Object.entries(data.rates)) if (/^[A-Z]{3}$/.test(k) && typeof v === 'number' && v > 0 && Number.isFinite(v)) raw[k] = v;
  // Store everything per 1 EUR, whatever base the source used.
  const eur = raw.EUR;
  if (!eur) return null;
  const rates: Rates = {};
  for (const [k, v] of Object.entries(raw)) rates[k] = v / eur;
  rates.EUR = 1;
  return { date: typeof data.date === 'string' ? data.date.slice(0, 10) : new Date().toISOString().slice(0, 10), rates };
}

export async function refreshRates(url: string, log?: FastifyBaseLogger) {
  if (!url) return false;
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(15_000), headers: { accept: 'application/json' } });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const parsed = parseRates(await res.json());
    if (!parsed) throw new Error('unexpected response');
    current = { ...parsed, live: true };
    return true;
  } catch (err) {
    log?.warn({ err: String(err) }, 'could not refresh exchange rates; using the last known ones');
    return false;
  }
}

export function startRates(url: string, log: FastifyBaseLogger) {
  if (!url) return () => undefined;
  void refreshRates(url, log);
  const timer = setInterval(() => { void refreshRates(url, log); }, 12 * 3_600_000);
  timer.unref();
  return () => clearInterval(timer);
}

/** For tests. */
export function setRates(r: { date: string; rates: Rates; live: boolean }) { current = r; }
