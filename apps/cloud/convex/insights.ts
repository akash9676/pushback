import { v } from 'convex/values';
import { buildInsights, calendarEvents, buildICS } from '@pushback/core';
import { internalQuery, mutation, query, type QueryCtx } from './_generated/server';
import type { Doc } from './_generated/dataModel';
import { dayNumber, fail, isPro, requireUser } from './lib';
import { logEvent } from './users';
import { latestRates } from './rates';

async function compute(ctx: QueryCtx, u: Doc<'users'>, today: number) {
  const [txs, acts, trs, man, conns] = await Promise.all([
    ctx.db.query('transactions').withIndex('by_user', (q) => q.eq('userId', u._id)).collect(),
    ctx.db.query('actions').withIndex('by_user', (q) => q.eq('userId', u._id)).collect(),
    ctx.db.query('trials').withIndex('by_user', (q) => q.eq('userId', u._id)).collect(),
    ctx.db.query('manualSubs').withIndex('by_user', (q) => q.eq('userId', u._id)).collect(),
    ctx.db.query('connections').withIndex('by_user', (q) => q.eq('userId', u._id)).collect(),
  ]);
  const synced = Math.max(0, ...conns.map((c) => c.lastSyncedAt ?? 0));
  const fx = await latestRates(ctx);
  const currency = u.currency || 'auto';
  return buildInsights({
    currency, rates: fx?.rates ?? null, ratesDate: fx?.date ?? null,
    transactions: txs.map((t) => ({ date: t.date, desc: t.desc, amount: t.amount, pending: t.pending, account: t.account, currency: t.currency ?? null })),
    actions: acts.map(({ _id, _creationTime, userId, updatedAt, ...a }) => ({ ...a, updatedAt: new Date(updatedAt).toISOString() })),
    trials: trs.map((t) => ({ id: t._id, name: t.name, endsOn: t.endsOn, price: t.price })),
    manual: man.map((m) => ({ id: m._id, name: m.name, amount: m.amount, cadence: m.cadence, nextOn: m.nextOn, currency: m.currency ?? null })),
    today,
    lastSyncedAt: synced ? new Date(synced).toISOString() : null,
  });
}

/**
 * Reactive: Convex re-runs this whenever the person's transactions, decisions, trials or manual
 * subscriptions change,
 * and pushes the new result to every open tab and device. `today` comes from the client so the
 * cached result is keyed per day.
 */
export const get = query({ args: { today: v.number() }, handler: async (ctx, a) => {
  const u = await requireUser(ctx);
  const server = dayNumber();
  return compute(ctx, u, Math.abs(a.today - server) <= 1 ? a.today : server);
} });

/** For the calendar feed (HTTP route). The token is the only credential, and the feed is Pro-only. */
export const calendar = internalQuery({ args: { tokenHash: v.string() }, handler: async (ctx, a) => {
  const u = await ctx.db.query('users').withIndex('by_calendar', (q) => q.eq('calendarToken', a.tokenHash)).unique();
  if (!u || !isPro(u)) return null;
  return buildICS(calendarEvents(await compute(ctx, u, dayNumber())));
} });

const nstr = v.optional(v.union(v.string(), v.null()));
export const setAction = mutation({
  args: {
    itemKey: v.string(),
    decision: v.optional(v.union(v.literal('keep'), v.literal('cancel'), v.null())),
    cancelledOn: nstr, method: nstr, confirmation: nstr, notes: nstr, label: nstr,
    dismissed: v.optional(v.boolean()),
  },
  handler: async (ctx, { itemKey, ...patch }) => {
    const u = await requireUser(ctx);
    if (!itemKey || itemKey.length > 200) fail(400, 'That request was not valid.');
    if (patch.cancelledOn && !/^\d{4}-\d{2}-\d{2}$/.test(patch.cancelledOn)) fail(400, 'Use YYYY-MM-DD.');
    const limits: [string | null | undefined, number][] = [[patch.method, 60], [patch.confirmation, 120], [patch.notes, 2000], [patch.label, 80]];
    if (limits.some(([s, n]) => (s?.length ?? 0) > n)) fail(400, 'That text is too long.');
    const ex = await ctx.db.query('actions').withIndex('by_user', (q) => q.eq('userId', u._id).eq('itemKey', itemKey)).unique();
    if (ex) await ctx.db.patch(ex._id, { ...patch, updatedAt: Date.now() });
    else await ctx.db.insert('actions', { userId: u._id, itemKey, ...patch, updatedAt: Date.now() });
    if (patch.decision === 'cancel') await logEvent(ctx, u._id, 'subscription_cancelled', { item: itemKey });
    if (patch.decision === 'keep') await logEvent(ctx, u._id, 'subscription_kept', { item: itemKey });
  },
});

export const clearAction = mutation({ args: { itemKey: v.string() }, handler: async (ctx, a) => {
  const u = await requireUser(ctx);
  const ex = await ctx.db.query('actions').withIndex('by_user', (q) => q.eq('userId', u._id).eq('itemKey', a.itemKey)).unique();
  if (ex) await ctx.db.delete(ex._id);
} });

export const addTrial = mutation({
  args: { name: v.string(), endsOn: v.string(), price: v.optional(v.union(v.number(), v.null())) },
  handler: async (ctx, a) => {
    const u = await requireUser(ctx);
    const name = a.name.trim();
    if (!name || name.length > 80 || !/^\d{4}-\d{2}-\d{2}$/.test(a.endsOn)) fail(400, 'Give the trial a name and an end date.');
    if (a.price != null && (a.price < 0 || a.price > 100000)) fail(400, 'That price looks wrong.');
    const n = (await ctx.db.query('trials').withIndex('by_user', (q) => q.eq('userId', u._id)).take(200)).length;
    if (n >= 200) fail(400, 'Too many trials. Remove some first.');
    await ctx.db.insert('trials', { userId: u._id, name, endsOn: a.endsOn, price: a.price ?? null });
  },
});

export const removeTrial = mutation({ args: { id: v.id('trials') }, handler: async (ctx, a) => {
  const u = await requireUser(ctx);
  const t = await ctx.db.get(a.id);
  if (t && t.userId === u._id) await ctx.db.delete(t._id);
} });

const cadence = v.union(v.literal('weekly'), v.literal('biweekly'), v.literal('monthly'), v.literal('quarterly'), v.literal('semiannual'), v.literal('annual'));
/** No bank needed: free on every plan, since it costs nothing to run. */
export const addManual = mutation({
  args: { name: v.string(), amount: v.number(), cadence, nextOn: v.string(), currency: v.optional(v.union(v.string(), v.null())) },
  handler: async (ctx, a) => {
    const u = await requireUser(ctx);
    const name = a.name.trim();
    if (!name || name.length > 80) fail(400, 'Give the subscription a name (up to 80 characters).');
    if (!Number.isFinite(a.amount) || a.amount < 0 || a.amount > 100000) fail(400, 'That price looks wrong.');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(a.nextOn)) fail(400, 'Use YYYY-MM-DD for the next renewal.');
    if (a.currency && !/^[A-Z]{3}$/.test(a.currency)) fail(400, 'Pick a currency.');
    const n = (await ctx.db.query('manualSubs').withIndex('by_user', (q) => q.eq('userId', u._id)).take(300)).length;
    if (n >= 300) fail(400, 'Too many subscriptions. Remove some first.');
    const id = await ctx.db.insert('manualSubs', { userId: u._id, name, amount: Math.round(a.amount * 100) / 100, cadence: a.cadence, nextOn: a.nextOn, currency: a.currency ?? null });
    await logEvent(ctx, u._id, 'subscription_added', { name });
    return id;
  },
});

export const removeManual = mutation({ args: { id: v.id('manualSubs') }, handler: async (ctx, a) => {
  const u = await requireUser(ctx);
  const m = await ctx.db.get(a.id);
  if (!m || m.userId !== u._id) return;
  await ctx.db.delete(m._id);
  // Its decision (keep / cancel / label) goes with it.
  const act = await ctx.db.query('actions').withIndex('by_user', (q) => q.eq('userId', u._id).eq('itemKey', `manual:${m._id}`)).unique();
  if (act) await ctx.db.delete(act._id);
} });
