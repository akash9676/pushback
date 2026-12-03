import { internalAction, internalMutation, type QueryCtx } from './_generated/server';
import { internal } from './_generated/api';
import { v } from 'convex/values';
import { parseRates } from '../../api/src/services/rates';

// Daily ECB reference rates (via Frankfurter: free, no key, nothing about anyone is sent), so totals
// can be shown in one currency. Until the first fetch, the engine uses its built-in rates.
const URL = () => process.env.RATES_URL ?? 'https://api.frankfurter.dev/v1/latest?base=EUR';

export async function latestRates(ctx: QueryCtx) {
  const r = await ctx.db.query('rates').order('desc').first();
  return r ? { date: r.date, rates: r.rates as Record<string, number> } : null;
}

export const refresh = internalAction({ args: {}, handler: async (ctx): Promise<boolean> => {
  const url = URL();
  if (!url) return false;
  const res = await fetch(url, { headers: { accept: 'application/json' } }).catch(() => null);
  const parsed = res && res.ok ? parseRates(await res.json().catch(() => null)) : null;
  if (!parsed) { console.warn('could not refresh exchange rates'); return false; }
  await ctx.runMutation(internal.rates.store, parsed);
  return true;
} });

export const store = internalMutation({ args: { date: v.string(), rates: v.record(v.string(), v.number()) }, handler: async (ctx, a) => {
  const last = await ctx.db.query('rates').order('desc').first();
  // Only a new day's rates change anything; the reactive insights query re-runs when they do.
  if (last && last.date === a.date) return;
  await ctx.db.insert('rates', a);
  // Keep a short history only.
  for (const old of await ctx.db.query('rates').order('desc').collect().then((x) => x.slice(5))) await ctx.db.delete(old._id);
} });
