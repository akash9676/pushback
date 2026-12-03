import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { and, eq, isNull } from 'drizzle-orm';
import { users } from '../db/schema.js';
import { billingEnabled } from '../env.js';
import { parse, badRequest, conflict, forbidden, HttpError } from '../lib/http.js';
import { requireUser } from '../lib/session.js';
import { audit } from '../lib/audit.js';
import { verifyWebhook, PRO_STATUSES, periodEnd, type StripeSubscription } from '../lib/stripe.js';
import type { Ctx } from '../app.js';

const Checkout = z.object({ interval: z.enum(['month', 'year']).default('month') });
export const WEBHOOK_PATH = '/api/billing/webhook';

export async function billingRoutes(app: FastifyInstance, ctx: Ctx) {
  const { env, db, stripe } = ctx;
  if (!billingEnabled(env) || !stripe) return;
  const strict = { config: { rateLimit: { max: 10, timeWindow: '1 minute' } } };

  app.post('/api/billing/checkout', strict, async (req) => {
    let u = requireUser(req);
    const { interval } = parse(Checkout, req.body ?? {});
    const price = interval === 'year' ? env.STRIPE_PRICE_YEARLY : env.STRIPE_PRICE_MONTHLY;
    if (!price) throw badRequest('Yearly billing is not offered here.');
    if (u.plan === 'pro') throw conflict('You already have Pro. Use “Manage billing” to change it.', 'already_pro');
    if (!u.stripeCustomerId) {
      const c = await stripe.createCustomer(u.email, u.id);
      // Only the first concurrent request wins, so a double-click can't leave two customers attached.
      await db.update(users).set({ stripeCustomerId: c.id }).where(and(eq(users.id, u.id), isNull(users.stripeCustomerId)));
      [u] = await db.select().from(users).where(eq(users.id, u.id));
    }
    const base = ctx.publicUrl(req);
    const s = await stripe.checkout({
      customer: u.stripeCustomerId!, price, userId: u.id,
      successUrl: `${base}/#/settings?billing=success`, cancelUrl: `${base}/#/settings?billing=cancelled`,
    });
    return { url: s.url };
  });

  app.post('/api/billing/portal', strict, async (req) => {
    const u = requireUser(req);
    if (!u.stripeCustomerId) throw forbidden('There is no billing account yet.');
    const s = await stripe.portal(u.stripeCustomerId, `${ctx.publicUrl(req)}/#/settings`);
    return { url: s.url };
  });

  /** Applies Stripe's view of a subscription to the user it belongs to. Safe to run any number of times, in any order. */
  async function apply(sub: StripeSubscription) {
    const [u] = await db.select().from(users).where(eq(users.stripeCustomerId, sub.customer));
    if (!u) return;
    const pro = PRO_STATUSES.has(sub.status);
    // An old subscription ending must not downgrade someone who has since started a new one.
    if (!pro && u.stripeSubscriptionId && u.stripeSubscriptionId !== sub.id) return;
    const end = periodEnd(sub);
    await db.update(users).set({
      plan: pro ? 'pro' : 'free',
      planStatus: sub.status,
      planRenewsAt: end ? new Date(end * 1000) : null,
      planCancelsAtPeriodEnd: !!sub.cancel_at_period_end,
      stripeSubscriptionId: sub.id,
    }).where(eq(users.id, u.id));
    if ((u.plan === 'pro') !== pro) await audit(db, { userId: u.id, type: pro ? 'plan_upgraded' : 'plan_downgraded', meta: { status: sub.status } });
  }

  // Stripe signs the exact bytes it sends, so this route keeps the raw body instead of parsed JSON.
  await app.register(async (scope) => {
    scope.addContentTypeParser('application/json', { parseAs: 'buffer' }, (_req, body, done) => done(null, body));
    scope.post(WEBHOOK_PATH, { config: { rateLimit: { max: 600, timeWindow: '1 minute' } } }, async (req, reply) => {
      const sig = req.headers['stripe-signature'];
      const event = Buffer.isBuffer(req.body) ? await verifyWebhook(req.body, Array.isArray(sig) ? sig[0] : sig, env.STRIPE_WEBHOOK_SECRET) : null;
      if (!event) return reply.status(400).send({ error: 'Invalid signature.', code: 'bad_signature' });
      const obj = event.data?.object ?? {};
      let subId: string | null = null;
      if (event.type === 'checkout.session.completed' && obj.mode === 'subscription') subId = obj.subscription;
      else if (event.type.startsWith('customer.subscription.')) subId = obj.id;
      if (subId) {
        // Always re-read from Stripe: events can arrive late or out of order, the API never is.
        try { await apply(await stripe.subscription(subId)); } catch (err) {
          req.log.error({ err, event: event.id }, 'billing webhook failed');
          throw new HttpError(500, 'Could not process event.', 'webhook_failed'); // Stripe retries
        }
      }
      return { received: true };
    });
  });
}
