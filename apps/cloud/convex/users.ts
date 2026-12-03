import { v } from 'convex/values';
import { action, internalMutation, internalQuery, mutation, query, type MutationCtx } from './_generated/server';
import { internal } from './_generated/api';
import type { Doc, Id } from './_generated/dataModel';
import { currentUser, fail, publicUser, randomToken, requirePro, requireUser, sha256, open } from './lib';
import { Plaid } from '../../api/src/providers/plaid';
import { Stripe } from '../../api/src/lib/stripe';

export async function logEvent(ctx: MutationCtx, userId: Id<'users'>, type: string, meta: Record<string, unknown> = {}) {
  await ctx.db.insert('events', { userId, type, meta });
}

export const me = query({ args: {}, handler: async (ctx) => {
  const u = await currentUser(ctx);
  return u ? publicUser(u) : null;
} });

export const viewer = internalQuery({ args: {}, handler: async (ctx) => requireUser(ctx) });

/**
 * Creates (or refreshes) the account for the signed-in WorkOS user. Email and name come from the
 * WorkOS API with the server key, not from the browser, so nobody can claim someone else's address.
 */
export const syncFromWorkOS = action({ args: {}, handler: async (ctx): Promise<void> => {
  const id = await ctx.auth.getUserIdentity();
  if (!id) return fail(401, 'Please sign in.', 'unauthorized');
  let email = typeof id.email === 'string' ? id.email : '';
  let name = typeof id.name === 'string' ? id.name : '';
  if (process.env.WORKOS_API_KEY) {
    const r = await fetch(`https://api.workos.com/user_management/users/${encodeURIComponent(id.subject)}`, { headers: { authorization: `Bearer ${process.env.WORKOS_API_KEY}` } });
    if (r.ok) {
      const w = (await r.json()) as { email?: string; first_name?: string | null; last_name?: string | null };
      email = w.email || email;
      name = [w.first_name, w.last_name].filter(Boolean).join(' ') || name;
    }
  }
  await ctx.runMutation(internal.users.upsert, { workosId: id.subject, email, name });
} });

export const upsert = internalMutation({
  args: { workosId: v.string(), email: v.string(), name: v.string() },
  handler: async (ctx, a) => {
    const u = await ctx.db.query('users').withIndex('by_workos', (q) => q.eq('workosId', a.workosId)).unique();
    if (u) { if (a.email && a.email !== u.email) await ctx.db.patch(u._id, { email: a.email }); return u._id; }
    const id = await ctx.db.insert('users', {
      workosId: a.workosId, email: a.email, name: a.name, currency: 'auto', preferences: {}, plan: 'free', planCancelsAtPeriodEnd: false,
    });
    await logEvent(ctx, id, 'signup');
    return id;
  },
});

export const updateProfile = mutation({
  args: {
    name: v.optional(v.string()),
    /** A display currency (ISO 4217), or "auto" for the one most charges are in. */
    currency: v.optional(v.string()),
    preferences: v.optional(v.object({ letterName: v.optional(v.string()), last4: v.optional(v.string()), cardType: v.optional(v.union(v.literal('credit'), v.literal('debit'))) })),
  },
  handler: async (ctx, a) => {
    const u = await requireUser(ctx);
    if (a.name !== undefined && a.name.length > 80) fail(400, 'Names can be up to 80 characters.');
    if (a.preferences?.last4 && !/^\d{4}$/.test(a.preferences.last4)) fail(400, 'Use the last 4 digits only.');
    if ((a.preferences?.letterName?.length ?? 0) > 120) fail(400, 'That name is too long.');
    if (a.currency !== undefined && !/^([A-Z]{3}|auto)$/.test(a.currency)) fail(400, 'Pick a currency.');
    await ctx.db.patch(u._id, {
      ...(a.name !== undefined ? { name: a.name.trim() } : {}),
      ...(a.preferences ? { preferences: a.preferences } : {}),
      ...(a.currency ? { currency: a.currency } : {}),
    });
    await logEvent(ctx, u._id, 'profile_updated');
    return publicUser((await ctx.db.get(u._id))!);
  },
});

export const activity = query({ args: {}, handler: async (ctx) => {
  const u = await requireUser(ctx);
  const rows = await ctx.db.query('events').withIndex('by_user', (q) => q.eq('userId', u._id)).order('desc').take(100);
  return rows.map((e, i) => ({ id: i + 1, type: e.type, ip: '', meta: e.meta ?? {}, at: new Date(e._creationTime).toISOString() }));
} });

export const exportData = query({ args: {}, handler: async (ctx) => {
  const u = await requireUser(ctx);
  const by = <T extends 'connections' | 'accounts' | 'transactions' | 'trials' | 'manualSubs' | 'events'>(t: T) =>
    ctx.db.query(t).withIndex('by_user' as never, (q: any) => q.eq('userId', u._id)).collect();
  const conns = (await by('connections')).map(({ secret: _s, cursor: _c, ...c }) => c); // never export credentials
  const acts = await ctx.db.query('actions').withIndex('by_user', (q) => q.eq('userId', u._id)).collect();
  return {
    exportedAt: new Date().toISOString(), user: publicUser(u), connections: conns, accounts: await by('accounts'),
    transactions: await by('transactions'), subscriptionActions: acts, trials: await by('trials'), manualSubscriptions: await by('manualSubs'), activity: await by('events'),
  };
} });

// ── Calendar feed (Pro) ─────────────────────────────────────────────────────────
export const createCalendarFeed = action({ args: {}, handler: async (ctx): Promise<{ url: string }> => {
  const u: Doc<'users'> = await ctx.runQuery(internal.users.viewer, {});
  requirePro(u, 'The calendar feed');
  const token = randomToken(24);
  await ctx.runMutation(internal.users.setCalendar, { userId: u._id, hash: await sha256(token) });
  return { url: `${process.env.CONVEX_SITE_URL}/cal/${token}.ics` };
} });
export const setCalendar = internalMutation({
  args: { userId: v.id('users'), hash: v.union(v.string(), v.null()) },
  handler: async (ctx, a) => {
    await ctx.db.patch(a.userId, { calendarToken: a.hash ?? undefined });
    if (a.hash) await logEvent(ctx, a.userId, 'calendar_rotated');
  },
});
export const disableCalendarFeed = mutation({ args: {}, handler: async (ctx) => {
  const u = await requireUser(ctx);
  await ctx.db.patch(u._id, { calendarToken: undefined });
} });

// ── Delete everything ──────────────────────────────────────────────────────────
export const deleteAccount = action({ args: { confirm: v.string() }, handler: async (ctx, a): Promise<void> => {
  const u: Doc<'users'> = await ctx.runQuery(internal.users.viewer, {});
  if (a.confirm.trim().toLowerCase() !== u.email.toLowerCase()) fail(400, 'Type your email address exactly to confirm.', 'confirm_mismatch');
  // Revoke bank access at Plaid, and stop paying, before deleting our copy.
  const conns: Doc<'connections'>[] = await ctx.runQuery(internal.connections.secretsFor, { userId: u._id });
  if (process.env.PLAID_CLIENT_ID && process.env.PLAID_SECRET) {
    const plaid = new Plaid({ clientId: process.env.PLAID_CLIENT_ID, secret: process.env.PLAID_SECRET, env: process.env.PLAID_ENV === 'production' ? 'production' : 'sandbox', countryCodes: process.env.PLAID_COUNTRY_CODES || 'US,CA' });
    for (const c of conns) if (c.provider === 'plaid' && c.secret) await plaid.remove(await open(c.secret));
  }
  if (u.stripeSubscriptionId && u.plan === 'pro' && process.env.STRIPE_SECRET_KEY) {
    await new Stripe(process.env.STRIPE_SECRET_KEY).cancelSubscription(u.stripeSubscriptionId).catch(() => undefined);
  }
  while (!(await ctx.runMutation(internal.users.purge, { userId: u._id }))) { /* batches until everything is gone */ }
} });

/** One-off: people created before currencies could be chosen got 'USD'; make that "follow my charges". */
export const migrateCurrency = internalMutation({ args: {}, handler: async (ctx) => {
  let n = 0;
  for (const u of await ctx.db.query('users').collect()) if (u.currency === 'USD') { await ctx.db.patch(u._id, { currency: 'auto' }); n++; }
  return n;
} });

/** Deletes a user's data in batches (Convex caps writes per mutation). Returns true when done. */
export const purge = internalMutation({ args: { userId: v.id('users') }, handler: async (ctx, a) => {
  let budget = 2000;
  for (const t of ['transactions', 'accounts', 'connections', 'trials', 'manualSubs', 'events'] as const) {
    const rows = await ctx.db.query(t).withIndex('by_user' as never, (q: any) => q.eq('userId', a.userId)).take(budget);
    for (const r of rows) await ctx.db.delete(r._id);
    budget -= rows.length;
    if (budget <= 0) return false;
  }
  const acts = await ctx.db.query('actions').withIndex('by_user', (q) => q.eq('userId', a.userId)).take(budget);
  for (const r of acts) await ctx.db.delete(r._id);
  if (acts.length === budget) return false;
  await ctx.db.delete(a.userId);
  return true;
} });
