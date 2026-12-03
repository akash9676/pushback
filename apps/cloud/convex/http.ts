import { httpRouter } from 'convex/server';
import { httpAction } from './_generated/server';
import { internal } from './_generated/api';
import { sha256 } from './lib';
import { Stripe, verifyWebhook, periodEnd } from '../../api/src/lib/stripe';

const http = httpRouter();

// Stripe → subscription changes. Authenticated by signature; each event re-reads the subscription.
http.route({
  path: '/stripe/webhook',
  method: 'POST',
  handler: httpAction(async (ctx, req) => {
    const secret = process.env.STRIPE_WEBHOOK_SECRET;
    if (!secret || !process.env.STRIPE_SECRET_KEY) return new Response('Billing is off', { status: 404 });
    const raw = new Uint8Array(await req.arrayBuffer());
    const event = await verifyWebhook(raw, req.headers.get('stripe-signature'), secret);
    if (!event) return new Response('Invalid signature', { status: 400 });
    const obj = event.data?.object ?? {};
    const subId: string | null =
      event.type === 'checkout.session.completed' && obj.mode === 'subscription' ? obj.subscription
      : event.type.startsWith('customer.subscription.') ? obj.id : null;
    if (subId) {
      try {
        const s = await new Stripe(process.env.STRIPE_SECRET_KEY).subscription(subId);
        await ctx.runMutation(internal.billing.apply, { id: s.id, customer: s.customer, status: s.status, cancelAtPeriodEnd: !!s.cancel_at_period_end, periodEnd: periodEnd(s) });
      } catch (err) {
        console.error('billing webhook failed', event.id, err);
        return new Response('Could not process event', { status: 500 }); // Stripe retries
      }
    }
    return Response.json({ received: true });
  }),
});

// Private calendar feed: subscribe from Google/Apple/Outlook.
http.route({
  pathPrefix: '/cal/',
  method: 'GET',
  handler: httpAction(async (ctx, req) => {
    const m = /\/cal\/([A-Za-z0-9_-]{20,64})\.ics$/.exec(new URL(req.url).pathname);
    const ics = m ? await ctx.runQuery(internal.insights.calendar, { tokenHash: await sha256(m[1]) }) : null;
    if (!ics) return new Response('Not found', { status: 404 });
    return new Response(ics, { headers: { 'content-type': 'text/calendar; charset=utf-8', 'cache-control': 'private, max-age=900', 'x-robots-tag': 'noindex' } });
  }),
});

export default http;
