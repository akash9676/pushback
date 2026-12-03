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

// European banks (Enable Banking) send people back here after they log in at their bank.
http.route({
  path: '/enablebanking/callback',
  method: 'GET',
  handler: httpAction(async (ctx, req) => {
    const q = new URL(req.url).searchParams;
    const app = (process.env.APP_URL || '').replace(/\/$/, '');
    const back = (params: Record<string, string>) => new Response(null, { status: 302, headers: { location: `${app}/#/accounts?${new URLSearchParams(params)}`, 'cache-control': 'no-store', 'referrer-policy': 'no-referrer' } });
    if (q.get('error')) return back({ bank_error: (q.get('error_description') || q.get('error') || '').slice(0, 200) });
    const code = q.get('code'), state = q.get('state');
    if (!code || !state) return back({ bank_error: 'The bank did not send a permission code. Try again.' });
    try {
      const institution = await ctx.runAction(internal.connections.ebFinish, { code, state });
      return back({ linked: institution });
    } catch (err) {
      const msg = err instanceof Error && err.message && !/Uncaught|Server Error/i.test(err.message) ? err.message : 'Could not finish linking. Try again.';
      return back({ bank_error: msg.slice(0, 200) });
    }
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
