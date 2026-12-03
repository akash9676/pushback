import { v } from 'convex/values';
import { action, internalMutation } from './_generated/server';
import { internal } from './_generated/api';
import type { Doc } from './_generated/dataModel';
import { billingEnabled, fail } from './lib';
import { logEvent } from './users';
import { Stripe, PRO_STATUSES } from '../../api/src/lib/stripe';

const stripe = () => (billingEnabled() ? new Stripe(process.env.STRIPE_SECRET_KEY!) : fail(403, 'Billing is not set up.', 'forbidden'));
/** Where the web app lives, for Stripe's return links. */
const appUrl = () => (process.env.APP_URL || '').replace(/\/$/, '') || fail(500, 'APP_URL is not set on the Convex deployment.');

export const checkout = action({ args: { interval: v.union(v.literal('month'), v.literal('year')) }, handler: async (ctx, a): Promise<{ url: string }> => {
  const s = stripe();
  let u: Doc<'users'> = await ctx.runQuery(internal.users.viewer, {});
  const price = a.interval === 'year' ? process.env.STRIPE_PRICE_YEARLY : process.env.STRIPE_PRICE_MONTHLY;
  if (!price) fail(400, 'Yearly billing is not offered here.');
  if (u.plan === 'pro') fail(409, 'You already have Pro. Use “Manage billing” to change it.', 'already_pro');
  if (!u.stripeCustomerId) {
    const c = await s.createCustomer(u.email, u._id);
    await ctx.runMutation(internal.billing.setCustomer, { userId: u._id, customerId: c.id });
    u = await ctx.runQuery(internal.users.viewer, {});
  }
  const session = await s.checkout({
    customer: u.stripeCustomerId!, price: price!, userId: u._id,
    successUrl: `${appUrl()}/#/settings?billing=success`, cancelUrl: `${appUrl()}/#/settings?billing=cancelled`,
  });
  return { url: session.url };
} });

export const portal = action({ args: {}, handler: async (ctx): Promise<{ url: string }> => {
  const u: Doc<'users'> = await ctx.runQuery(internal.users.viewer, {});
  if (!u.stripeCustomerId) fail(403, 'There is no billing account yet.', 'forbidden');
  return { url: (await stripe().portal(u.stripeCustomerId!, `${appUrl()}/#/settings`)).url };
} });

/** First writer wins, so a double-click can't attach two Stripe customers. */
export const setCustomer = internalMutation({ args: { userId: v.id('users'), customerId: v.string() }, handler: async (ctx, a) => {
  const u = await ctx.db.get(a.userId);
  if (u && !u.stripeCustomerId) await ctx.db.patch(u._id, { stripeCustomerId: a.customerId });
} });

/** Applies Stripe's view of a subscription. Idempotent and order-independent (callers re-read it from Stripe). */
export const apply = internalMutation({
  args: { id: v.string(), customer: v.string(), status: v.string(), cancelAtPeriodEnd: v.boolean(), periodEnd: v.union(v.number(), v.null()) },
  handler: async (ctx, s) => {
    const u = await ctx.db.query('users').withIndex('by_stripe', (q) => q.eq('stripeCustomerId', s.customer)).unique();
    if (!u) return;
    const pro = PRO_STATUSES.has(s.status);
    // An old subscription ending must not downgrade someone who has since started a new one.
    if (!pro && u.stripeSubscriptionId && u.stripeSubscriptionId !== s.id) return;
    await ctx.db.patch(u._id, {
      plan: pro ? 'pro' : 'free', planStatus: s.status, planRenewsAt: s.periodEnd ? s.periodEnd * 1000 : undefined,
      planCancelsAtPeriodEnd: s.cancelAtPeriodEnd, stripeSubscriptionId: s.id,
    });
    if ((u.plan === 'pro') !== pro) await logEvent(ctx, u._id, pro ? 'plan_upgraded' : 'plan_downgraded', { status: s.status });
  },
});

