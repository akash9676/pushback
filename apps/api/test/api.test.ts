import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import type { FastifyInstance, LightMyRequestResponse } from 'fastify';
import { loadEnv } from '../src/env.js';
import { openDatabase } from '../src/db/index.js';
import { buildApp } from '../src/app.js';

let app: FastifyInstance;
let closeDb: () => Promise<void>;

before(async () => {
  const env = loadEnv({ NODE_ENV: 'test', DATABASE_URL: 'memory://', PUBLIC_URL: 'http://localhost:8080', WORKOS_CLIENT_ID: '', WORKOS_API_KEY: '', PLAID_CLIENT_ID: '', PLAID_SECRET: '' });
  const db = await openDatabase(env);
  closeDb = db.close;
  app = (await buildApp(env, db.db)).app;
});
after(async () => { await app.close(); await closeDb(); });

/** A tiny cookie-jar browser so each test acts like a real person. */
let ipSeq = 1;
function browser() {
  const jar = new Map<string, string>();
  const remoteAddress = `10.0.${Math.floor(ipSeq / 250)}.${(ipSeq++ % 250) + 1}`;
  const take = (res: LightMyRequestResponse) => {
    for (const c of res.cookies) {
      if (c.maxAge === 0 || c.value === '') jar.delete(c.name); else jar.set(c.name, c.value);
    }
    return res;
  };
  const cookie = () => [...jar].map(([k, v]) => `${k}=${v}`).join('; ');
  return {
    jar,
    async get(url: string) { return take(await app.inject({ method: 'GET', url, remoteAddress, headers: { cookie: cookie() } })); },
    async send(method: 'POST' | 'PUT' | 'PATCH' | 'DELETE', url: string, body?: unknown, opts: { csrf?: boolean; origin?: string } = {}) {
      const headers: Record<string, string> = { cookie: cookie(), origin: opts.origin ?? 'http://localhost:8080' };
      if (opts.csrf !== false && jar.get('pb_csrf')) headers['x-csrf-token'] = jar.get('pb_csrf')!;
      return take(await app.inject({ method, url, remoteAddress, headers, payload: body === undefined ? undefined : (body as object) }));
    },
  };
}

async function signedUp(email: string) {
  const b = browser();
  await b.get('/api/config');
  const r = await b.send('POST', '/api/auth/signup', { email, password: 'correct horse battery', name: 'Sam' });
  assert.equal(r.statusCode, 200, r.body);
  return b;
}

test('config hands out a CSRF cookie and describes the server', async () => {
  const b = browser();
  const r = await b.get('/api/config');
  assert.equal(r.statusCode, 200);
  assert.ok(b.jar.get('pb_csrf'));
  const j = r.json();
  assert.equal(j.auth.password, true);
  assert.equal(j.auth.workos, false);
  assert.equal(j.providers.demo, true);
  assert.match(String(r.headers['content-security-policy']), /frame-ancestors 'none'/);
});

test('sign-up rejects weak passwords and never leaks whether an email exists', async () => {
  const b = browser();
  await b.get('/api/config');
  let r = await b.send('POST', '/api/auth/signup', { email: 'weak@example.com', password: 'password123' });
  assert.equal(r.statusCode, 400);
  r = await b.send('POST', '/api/auth/signup', { email: 'weak@example.com', password: 'short' });
  assert.equal(r.statusCode, 400);
  await signedUp('taken@example.com');
  r = await b.send('POST', '/api/auth/signup', { email: 'TAKEN@example.com', password: 'another long passphrase' });
  assert.equal(r.statusCode, 400);
  assert.doesNotMatch(r.json().error, /already|exists/i);
});

test('sessions: sign in, sign out, wrong password, and the cookie is HttpOnly', async () => {
  await signedUp('login@example.com');
  const b = browser();
  await b.get('/api/config');
  let r = await b.send('POST', '/api/auth/login', { email: 'login@example.com', password: 'wrong password!!' });
  assert.equal(r.statusCode, 401);
  r = await b.send('POST', '/api/auth/login', { email: 'Login@Example.com', password: 'correct horse battery' });
  assert.equal(r.statusCode, 200);
  const sc = r.cookies.find((c) => c.name === 'pb_session')!;
  assert.equal(sc.httpOnly, true);
  assert.equal(sc.sameSite, 'Lax');
  assert.equal((await b.get('/api/me')).json().user.email, 'login@example.com');
  r = await b.send('POST', '/api/auth/logout');
  assert.equal(r.statusCode, 200);
  assert.equal((await b.get('/api/me')).statusCode, 401);
});

test('state changes need the CSRF header and a same-origin request', async () => {
  const b = await signedUp('csrf@example.com');
  let r = await b.send('PATCH', '/api/me', { name: 'X' }, { csrf: false });
  assert.equal(r.statusCode, 403);
  r = await b.send('PATCH', '/api/me', { name: 'X' }, { origin: 'https://evil.example' });
  assert.equal(r.statusCode, 403);
  r = await b.send('PATCH', '/api/me', { name: 'Sam Lee', preferences: { last4: '4242', cardType: 'credit' } });
  assert.equal(r.statusCode, 200);
  assert.equal(r.json().user.preferences.last4, '4242');
  r = await b.send('PATCH', '/api/me', { preferences: { last4: '4242424242424242' } });
  assert.equal(r.statusCode, 400, 'full card numbers are refused');
});

test('link Demo Bank → insights with seats, decisions, verification and calendar feed', async () => {
  const b = await signedUp('demo@example.com');
  let r = await b.send('POST', '/api/connections/demo');
  assert.equal(r.statusCode, 200, r.body);
  assert.equal(r.json().ok, true);
  r = await b.get('/api/connections');
  const conns = r.json().connections;
  assert.equal(conns.length, 1);
  assert.equal(conns[0].accounts.length, 2);
  assert.equal(conns[0].secret, undefined);

  r = await b.get('/api/insights');
  assert.equal(r.statusCode, 200);
  const ins = r.json();
  const claude = ins.services.find((s: any) => s.id === 'claude');
  assert.equal(claude.seats, 2);
  assert.ok(ins.alerts.some((a: any) => a.type === 'seats'));
  const netflix = ins.subscriptions.find((s: any) => s.merchant?.id === 'netflix');
  assert.ok(netflix.merchant.steps.length);

  const today = new Date().toISOString().slice(0, 10);
  r = await b.send('PUT', `/api/actions/${encodeURIComponent(netflix.id)}`, { decision: 'cancel', cancelledOn: today, method: 'website', confirmation: 'NFX-123' });
  assert.equal(r.statusCode, 200, r.body);
  r = await b.get('/api/insights');
  const n2 = r.json().subscriptions.find((s: any) => s.id === netflix.id);
  assert.equal(n2.verification.state, 'watching');
  assert.equal(n2.action.confirmation, 'NFX-123');

  r = await b.send('PUT', `/api/actions/${encodeURIComponent(claude.itemIds[1])}`, { label: 'work@company.com' });
  assert.equal(r.statusCode, 200);
  r = await b.get('/api/insights');
  assert.equal(r.json().subscriptions.find((s: any) => s.id === claude.itemIds[1]).label, 'work@company.com');

  r = await b.send('POST', '/api/trials', { name: 'Duolingo Max', endsOn: today, price: 13.99 });
  assert.equal(r.statusCode, 200);

  r = await b.send('POST', '/api/me/calendar');
  const url = new URL(r.json().url);
  const cal = await app.inject({ method: 'GET', url: url.pathname });
  assert.equal(cal.statusCode, 200);
  assert.match(cal.body, /BEGIN:VCALENDAR/);
  assert.match(cal.body, /Trial ends: Duolingo Max/);
  assert.equal((await app.inject({ method: 'GET', url: '/cal/' + 'x'.repeat(32) + '.ics' })).statusCode, 404);

  r = await b.send('POST', `/api/connections/${conns[0].id}/sync`);
  assert.equal(r.json().ok, true);
  r = await b.get('/api/insights');
  assert.equal(r.json().services.find((s: any) => s.id === 'claude').seats, 2, 're-sync does not duplicate');
});

test('manual subscriptions: no bank needed, private, and removable', async () => {
  const a = await signedUp('manual@example.com');
  const m = await signedUp('manual-other@example.com');
  let r = await a.send('POST', '/api/manual', { name: 'Claude Max', amount: 100, cadence: 'monthly', nextOn: '2030-01-15' });
  assert.equal(r.statusCode, 200, r.body);
  const id = r.json().subscription.id;
  assert.equal((await a.send('POST', '/api/manual', { name: 'X', amount: -1, cadence: 'monthly', nextOn: '2030-01-15' })).statusCode, 400);
  assert.equal((await a.send('POST', '/api/manual', { name: 'X', amount: 1, cadence: 'daily', nextOn: '2030-01-15' })).statusCode, 400);
  let ins = (await a.get('/api/insights')).json();
  assert.equal(ins.subscriptions.length, 1);
  assert.equal(ins.subscriptions[0].merchant.id, 'claude');
  assert.equal(ins.totals.perYear, 1200);
  await a.send('PUT', `/api/actions/${encodeURIComponent('manual:' + id)}`, { decision: 'cancel', cancelledOn: '2026-12-01' });
  assert.equal((await a.get('/api/insights')).json().totals.saved.perYear, 1200);
  // Someone else can't see or delete it.
  assert.equal((await m.get('/api/insights')).json().subscriptions.length, 0);
  await m.send('DELETE', `/api/manual/${id}`);
  assert.equal((await a.get('/api/insights')).json().subscriptions.length, 1);
  r = await a.send('DELETE', `/api/manual/${id}`);
  assert.equal(r.statusCode, 200);
  ins = (await a.get('/api/insights')).json();
  assert.equal(ins.subscriptions.length, 0);
  assert.equal(ins.totals.saved.perYear, 0);
});

test('people cannot see or touch each other’s data', async () => {
  const a = await signedUp('alice@example.com');
  const m = await signedUp('mallory@example.com');
  await a.send('POST', '/api/connections/demo');
  const aliceConn = (await a.get('/api/connections')).json().connections[0].id;
  assert.equal((await m.get('/api/connections')).json().connections.length, 0);
  assert.equal((await m.send('POST', `/api/connections/${aliceConn}/sync`)).statusCode, 404);
  assert.equal((await m.send('DELETE', `/api/connections/${aliceConn}`)).statusCode, 404);
  assert.equal((await m.get('/api/insights')).json().subscriptions.length, 0);
  const sessions = (await a.get('/api/me/sessions')).json().sessions;
  assert.equal((await m.send('DELETE', `/api/me/sessions/${sessions[0].id}`)).statusCode, 404);
});

test('sign out other devices, export, and delete account', async () => {
  const one = await signedUp('multi@example.com');
  const two = browser();
  await two.get('/api/config');
  await two.send('POST', '/api/auth/login', { email: 'multi@example.com', password: 'correct horse battery' });
  assert.equal((await one.get('/api/me/sessions')).json().sessions.length, 2);
  const r0 = await one.send('POST', '/api/me/sessions/revoke-others');
  assert.equal(r0.json().count, 1);
  assert.equal((await two.get('/api/me')).statusCode, 401);

  await one.send('POST', '/api/connections/demo');
  const ex = await one.get('/api/me/export');
  assert.equal(ex.statusCode, 200);
  assert.match(String(ex.headers['content-disposition']), /attachment/);
  const data = ex.json();
  assert.ok(data.transactions.length > 100);
  assert.ok(!JSON.stringify(data).includes('password_hash') && !JSON.stringify(data).includes('passwordHash'));

  let r = await one.send('DELETE', '/api/me', { confirm: 'nope@example.com', password: 'correct horse battery' });
  assert.equal(r.statusCode, 400);
  r = await one.send('DELETE', '/api/me', { confirm: 'multi@example.com', password: 'wrong' });
  assert.equal(r.statusCode, 401);
  r = await one.send('DELETE', '/api/me', { confirm: 'multi@example.com', password: 'correct horse battery' });
  assert.equal(r.statusCode, 200);
  assert.equal((await one.get('/api/me')).statusCode, 401);
  const again = browser();
  await again.get('/api/config');
  assert.equal((await again.send('POST', '/api/auth/login', { email: 'multi@example.com', password: 'correct horse battery' })).statusCode, 401);
});

test('SimpleFIN tokens may only point at allowlisted https hosts (no SSRF)', async () => {
  const b = await signedUp('sfin@example.com');
  for (const target of ['http://169.254.169.254/latest/meta-data', 'https://localhost:5432/claim', 'https://evil.example/claim/abc']) {
    const r = await b.send('POST', '/api/connections/simplefin', { setupToken: Buffer.from(target).toString('base64') });
    assert.equal(r.statusCode, 502, target);
    assert.match(r.json().error, /not valid|not an allowed/);
  }
});

test('the login endpoint is rate limited', async () => {
  const b = browser();
  await b.get('/api/config');
  let last = 0;
  for (let i = 0; i < 14; i++) last = (await b.send('POST', '/api/auth/login', { email: `rl${i}@example.com`, password: 'whatever123' })).statusCode;
  assert.equal(last, 429);
});
