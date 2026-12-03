import { v } from 'convex/values';
import { buildInsights, calendarEvents, buildICS } from '@pushback/core';
import { internalQuery, mutation, query, type QueryCtx } from './_generated/server';
import type { Doc } from './_generated/dataModel';
import { dayNumber, fail, isPro, requireUser } from './lib';
import { logEvent } from './users';

async function compute(ctx: QueryCtx, u: Doc<'users'>, today: number) {
  const [txs, acts, trs, conns] = await Promise.all([
    ctx.db.query('transactions').withIndex('by_user', (q) => q.eq('userId', u._id)).collect(),
    ctx.db.query('actions').withIndex('by_user', (q) => q.eq('userId', u._id)).collect(),
    ctx.db.query('trials').withIndex('by_user', (q) => q.eq('userId', u._id)).collect(),
    ctx.db.query('connections').withIndex('by_user', (q) => q.eq('userId', u._id)).collect(),
  ]);
  const synced = Math.max(0, ...conns.map((c) => c.lastSyncedAt ?? 0));
  return buildInsights({
    transactions: txs.map((t) => ({ date: t.date, desc: t.desc, amount: t.amount, pending: t.pending, account: t.account })),
    actions: acts.map(({ _id, _creationTime, userId, updatedAt, ...a }) => ({ ...a, updatedAt: new Date(updatedAt).toISOString() })),
    trials: trs.map((t) => ({ id: t._id, name: t.name, endsOn: t.endsOn, price: t.price })),
    today,
    lastSyncedAt: synced ? new Date(synced).toISOString() : null,
  });
}

/**
 * Reactive: Convex re-runs this whenever the person's transactions, decisions or trials change,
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
