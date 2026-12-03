import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import type { FastifyInstance, LightMyRequestResponse } from 'fastify';
import { loadEnv } from '../src/env.js';
import { openDatabase } from '../src/db/index.js';
import { buildApp } from '../src/app.js';
import { verifyWebhook, type Stripe, type StripeSubscription } from '../src/lib/stripe.js';

// A hosted instance: billing on, with Stripe replaced by an in-memory fake.
const WHSEC = 'whsec_test_secret';
const subs = new Map<string, StripeSubscription>();
const calls: string[] = [];
let custSeq = 0;
const fakeStripe = {
  async createCustomer() { calls.push('customer'); return { id: `cus_${++custSeq}` }; },
  async checkout(i: { customer: string; price: string }) { calls.push(`checkout:${i.customer}:${i.price}`); return { url: 'https://checkout.stripe.test/s' }; },
  async portal(c: string) { calls.push(`portal:${c}`); return { url: 'https://billing.stripe.test/p' }; },
  async subscription(id: string) { const s = subs.get(id); if (!s) throw new Error('no such sub'); return s; },
  async cancelSubscription(id: string) { calls.push(`cancel:${id}`); return { ...subs.get(id)!, status: 'canceled' }; },
} as unknown as Stripe;

let app: FastifyInstance;
let closeDb: () => Promise<void>;
before(async () => {
  const env = loadEnv({
    NODE_ENV: 'test', DATABASE_URL: 'memory://', PUBLIC_URL: 'http://localhost:8080', WORKOS_CLIENT_ID: '', WORKOS_API_KEY: '', PLAID_CLIENT_ID: '', PLAID_SECRET: '',
    STRIPE_SECRET_KEY: 'sk_test_x', STRIPE_WEBHOOK_SECRET: WHSEC, STRIPE_PRICE_MONTHLY: 'price_m', STRIPE_PRICE_YEARLY: 'price_y', FREE_CONNECTIONS: '1',
  });
  const db = await openDatabase(env);
  closeDb = db.close;
  app = (await buildApp(env, db.db, { stripe: fakeStripe })).app;
});
after(async () => { await app.close(); await closeDb(); });

let ipSeq = 1;
function browser() {
  const jar = new Map<string, string>();
  const remoteAddress = `10.9.0.${ipSeq++}`;
  const take = (res: LightMyRequestResponse) => { for (const c of res.cookies) { if (c.maxAge === 0 || c.value === '') jar.delete(c.name); else jar.set(c.name, c.value); } return res; };
  const cookie = () => [...jar].map(([k, v]) => `${k}=${v}`).join('; ');
  return {
    async get(url: string) { return take(await app.inject({ method: 'GET', url, remoteAddress, headers: { cookie: cookie() } })); },
    async send(method: 'POST' | 'DELETE', url: string, body?: unknown) {
      return take(await app.inject({ method, url, remoteAddress, headers: { cookie: cookie(), origin: 'http://localhost:8080', 'x-csrf-token': jar.get('pb_csrf') ?? '' }, payload: body as object }));
    },
  };
}
async function signedUp(email: string) {
  const b = browser();
  await b.get('/api/config');
  assert.equal((await b.send('POST', '/api/auth/signup', { email, password: 'correct horse battery' })).statusCode, 200);
  return b;
}
function signed(payload: object, secret = WHSEC, t = Math.floor(Date.now() / 1000)) {
  const body = JSON.stringify(payload);
  const sig = createHmac('sha256', secret).update(`${t}.${body}`).digest('hex');
  return { body, header: `t=${t},v1=${sig}` };
}
const hook = (p: object, secret?: string) => {
  const { body, header } = signed(p, secret);
  return app.inject({ method: 'POST', url: '/api/billing/webhook', headers: { 'content-type': 'application/json', 'stripe-signature': header }, payload: body });
};

test('webhook signatures: valid passes; forged, stale and missing fail', async () => {
  const { body, header } = signed({ id: 'evt_1', type: 'x', data: { object: {} } });
  assert.ok(await verifyWebhook(Buffer.from(body), header, WHSEC));
  assert.equal(await verifyWebhook(Buffer.from(body), header, 'whsec_other'), null);
  assert.equal(await verifyWebhook(Buffer.from(body + ' '), header, WHSEC), null);
  assert.equal(await verifyWebhook(Buffer.from(body), undefined, WHSEC), null);
  const old = signed({ id: 'evt_2' }, WHSEC, Math.floor(Date.now() / 1000) - 3600);
  assert.equal(await verifyWebhook(Buffer.from(old.body), old.header, WHSEC), null);
});

test('hosted free plan: one bank, no calendar; config shows prices', async () => {
  const b = await signedUp('free@example.com');
  const cfg = (await b.get('/api/config')).json();
  assert.deepEqual(cfg.billing, { enabled: true, monthly: '$4', yearly: '$36', freeConnections: 1 });
  const me = (await b.get('/api/me')).json().user;
  assert.equal(me.plan.tier, 'free');
  assert.equal(me.plan.connectionLimit, 1);
  // Demo Bank never counts toward the limit.
  assert.equal((await b.send('POST', '/api/connections/demo')).statusCode, 200);
  const cal = await b.send('POST', '/api/me/calendar');
  assert.equal(cal.statusCode, 402);
  assert.equal(cal.json().code, 'plan_required');
});

test('checkout → webhook upgrades to Pro; cancellation downgrades; forged events are ignored', async () => {
  const b = await signedUp('buyer@example.com');
  const r = await b.send('POST', '/api/billing/checkout', { interval: 'year' });
  assert.equal(r.statusCode, 200, r.body);
  assert.equal(r.json().url, 'https://checkout.stripe.test/s');
  const cus = calls.find((c) => c.startsWith('checkout:'))!.split(':')[1];
  assert.ok(calls.includes(`checkout:${cus}:price_y`));

  subs.set('sub_1', { id: 'sub_1', customer: cus, status: 'active', cancel_at_period_end: false, items: { data: [{ current_period_end: 1893456000 }] } });
  // A forged event (wrong secret) changes nothing.
  assert.equal((await hook({ id: 'evt_f', type: 'customer.subscription.updated', data: { object: { id: 'sub_1' } } }, 'whsec_wrong')).statusCode, 400);
  assert.equal((await b.get('/api/me')).json().user.plan.tier, 'free');

  assert.equal((await hook({ id: 'evt_3', type: 'checkout.session.completed', data: { object: { mode: 'subscription', subscription: 'sub_1', customer: cus } } })).statusCode, 200);
  let plan = (await b.get('/api/me')).json().user.plan;
  assert.equal(plan.tier, 'pro');
  assert.equal(plan.connectionLimit, 25);
  assert.equal(new Date(plan.renewsAt).getUTCFullYear(), 2030);
  assert.equal((await b.send('POST', '/api/me/calendar')).statusCode, 200);
  assert.equal((await b.send('POST', '/api/billing/checkout', {})).statusCode, 409);
  assert.equal((await b.send('POST', '/api/billing/portal')).json().url, 'https://billing.stripe.test/p');

  // Stripe ends the subscription: back to free, calendar feed stops resolving.
  subs.set('sub_1', { ...subs.get('sub_1')!, status: 'canceled' });
  await hook({ id: 'evt_4', type: 'customer.subscription.deleted', data: { object: { id: 'sub_1' } } });
  plan = (await b.get('/api/me')).json().user.plan;
  assert.equal(plan.tier, 'free');
});

test('deleting a Pro account cancels the Stripe subscription', async () => {
  const b = await signedUp('leaver@example.com');
  await b.send('POST', '/api/billing/checkout', {});
  const cus = calls.filter((c) => c.startsWith('checkout:')).at(-1)!.split(':')[1];
  subs.set('sub_2', { id: 'sub_2', customer: cus, status: 'active', cancel_at_period_end: false, current_period_end: 1893456000 });
  await hook({ id: 'evt_5', type: 'customer.subscription.created', data: { object: { id: 'sub_2' } } });
  const r = await b.send('DELETE', '/api/me', { confirm: 'leaver@example.com', password: 'correct horse battery' });
  assert.equal(r.statusCode, 200, r.body);
  assert.ok(calls.includes('cancel:sub_2'));
});
