// Banks in several countries and currencies: statement upload, Enable Banking (mocked), exchange rates.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync, createVerify, type KeyObject } from 'node:crypto';
import type { FastifyInstance, LightMyRequestResponse } from 'fastify';
import { loadEnv } from '../src/env.js';
import { openDatabase } from '../src/db/index.js';
import { buildApp } from '../src/app.js';
import { EnableBanking } from '../src/providers/enablebanking.js';
import { parseRates, setRates } from '../src/services/rates.js';

const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const pkcs8 = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
const pkcs1 = privateKey.export({ type: 'pkcs1', format: 'pem' }).toString();
const APP_ID = '11111111-2222-3333-4444-555555555555';

/** A pretend Enable Banking API. Checks the JWT on every call. */
function fakeBank(pub: KeyObject) {
  const calls: string[] = [];
  const months = (n: number, f: (i: number) => object) => Array.from({ length: n }, (_, i) => f(i));
  const iso = (monthsAgo: number, day: number) => { const d = new Date(); d.setUTCDate(1); d.setUTCMonth(d.getUTCMonth() - monthsAgo); d.setUTCDate(day); return d.toISOString().slice(0, 10); };
  const handler = async (url: string, init: RequestInit = {}) => {
    const u = new URL(url);
    const auth = String((init.headers as Record<string, string>).authorization || '');
    const [h, b, s] = auth.replace('Bearer ', '').split('.');
    const v = createVerify('RSA-SHA256'); v.update(`${h}.${b}`);
    const header = JSON.parse(Buffer.from(h, 'base64url').toString());
    const claims = JSON.parse(Buffer.from(b, 'base64url').toString());
    // Same answers the real API gives (checked against api.enablebanking.com with a throwaway key).
    if (header.kid !== APP_ID) return new Response(JSON.stringify({ code: 403, message: 'Application does not exist' }), { status: 403 });
    if (!v.verify(pub, Buffer.from(s, 'base64url')) || claims.aud !== 'api.enablebanking.com') {
      return new Response(JSON.stringify({ code: 401, message: 'Signature verification failed' }), { status: 401 });
    }
    calls.push(`${init.method || 'GET'} ${u.pathname}`);
    const json = (x: unknown) => new Response(JSON.stringify(x), { status: 200, headers: { 'content-type': 'application/json' } });
    if (u.pathname === '/aspsps') return json({ aspsps: [{ name: 'Sparkasse', country: 'DE', logo: null, maximum_consent_validity: 15552000 }, { name: 'Commerzbank', country: 'DE', logo: null, maximum_consent_validity: 7776000 }] });
    if (u.pathname === '/auth') {
      const body = JSON.parse(String(init.body));
      return json({ url: `https://bank.example/login?state=${encodeURIComponent(body.state)}`, authorization_id: 'a1' });
    }
    if (u.pathname === '/sessions') return json({ session_id: 'sess-1', aspsp: { name: 'Commerzbank', country: 'DE' }, access: { valid_until: new Date(Date.now() + 90 * 86400000).toISOString() }, accounts: [{ uid: 'acc-eur', name: 'Girokonto', currency: 'EUR', account_id: { iban: 'DE89370400440532013000' }, cash_account_type: 'CACC' }] });
    if (u.pathname === '/accounts/acc-eur/transactions') {
      const page1 = !u.searchParams.get('continuation_key');
      const txs = page1
        ? months(4, (i) => ({ entry_reference: `n${i}`, transaction_amount: { currency: 'EUR', amount: '13.99' }, credit_debit_indicator: 'DBIT', status: 'BOOK', booking_date: iso(i + 1, 12), creditor: { name: 'NETFLIX INTERNATIONAL B.V.' }, remittance_information: ['Netflix Abo'] }))
        : [
          ...months(4, (i) => ({ transaction_amount: { currency: 'EUR', amount: '10.99' }, credit_debit_indicator: 'DBIT', status: 'BOOK', booking_date: iso(i + 1, 5), creditor: { name: 'Spotify AB' }, remittance_information: ['Spotify P1234'] })),
          { transaction_amount: { currency: 'EUR', amount: '9.99' }, credit_debit_indicator: 'DBIT', status: 'PDNG', booking_date: iso(0, 2), creditor: { name: 'Pending thing' } },
          { transaction_amount: { currency: 'EUR', amount: '2500.00' }, credit_debit_indicator: 'CRDT', status: 'BOOK', booking_date: iso(1, 28), debtor: { name: 'Employer GmbH' }, remittance_information: ['Gehalt'] },
        ];
      return json({ transactions: txs, continuation_key: page1 ? 'next' : null });
    }
    if (u.pathname === '/accounts/acc-eur/balances') return json({ balances: [{ balance_type: 'CLBD', balance_amount: { currency: 'EUR', amount: '1234.56' } }] });
    if (u.pathname === '/sessions/sess-1' && init.method === 'DELETE') return json({});
    return new Response('{}', { status: 404 });
  };
  return { calls, handler };
}

const realFetch = globalThis.fetch;
const bank = fakeBank(publicKey);
let app: FastifyInstance;
let closeDb: () => Promise<void>;

before(async () => {
  globalThis.fetch = (async (input: any, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input.url ?? String(input);
    if (url.startsWith('https://api.enablebanking.com')) return bank.handler(url, init);
    return realFetch(input, init);
  }) as typeof fetch;
  const env = loadEnv({
    NODE_ENV: 'test', DATABASE_URL: 'memory://', PUBLIC_URL: 'http://localhost:8080', WORKOS_CLIENT_ID: '', WORKOS_API_KEY: '', PLAID_CLIENT_ID: '', PLAID_SECRET: '',
    ENABLE_BANKING_APP_ID: APP_ID, ENABLE_BANKING_PRIVATE_KEY: pkcs8.replace(/\n/g, '\\n'),
  });
  const db = await openDatabase(env);
  closeDb = db.close;
  app = (await buildApp(env, db.db)).app;
});
after(async () => { globalThis.fetch = realFetch; await app.close(); await closeDb(); });

let ipSeq = 1;
function browser() {
  const jar = new Map<string, string>();
  const remoteAddress = `10.9.0.${ipSeq++}`;
  const take = (res: LightMyRequestResponse) => {
    for (const c of res.cookies) { if (c.maxAge === 0 || c.value === '') jar.delete(c.name); else jar.set(c.name, c.value); }
    return res;
  };
  const cookie = () => [...jar].map(([k, v]) => `${k}=${v}`).join('; ');
  return {
    async get(url: string) { return take(await app.inject({ method: 'GET', url, remoteAddress, headers: { cookie: cookie() } })); },
    async send(method: 'POST' | 'PATCH' | 'DELETE', url: string, body?: unknown) {
      const headers: Record<string, string> = { cookie: cookie(), origin: 'http://localhost:8080' };
      if (jar.get('pb_csrf')) headers['x-csrf-token'] = jar.get('pb_csrf')!;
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

const monthsAgo = (n: number, day: number) => { const d = new Date(); d.setUTCDate(1); d.setUTCMonth(d.getUTCMonth() - n); d.setUTCDate(day); return d.toISOString().slice(0, 10); };

test('config lists every way to bring in a bank', async () => {
  const r = await browser().get('/api/config');
  const p = r.json().providers;
  assert.equal(p.enablebanking, true);
  assert.equal(p.upload, true);
  assert.deepEqual(p.plaidCountries, ['US', 'CA']);
});

test('rates: any base is stored per 1 EUR', () => {
  const r = parseRates({ base: 'USD', date: '2026-12-02', rates: { EUR: 0.5, INR: 50 } })!;
  assert.equal(r.rates.EUR, 1);
  assert.equal(r.rates.USD, 2);
  assert.equal(r.rates.INR, 100);
  assert.equal(parseRates({ nope: 1 }), null);
});

test('statements from banks in different countries: each keeps its currency, totals in one', async () => {
  setRates({ date: '2026-12-02', rates: { EUR: 1, USD: 1.1, INR: 100 }, live: true });
  const b = await signedUp('world@example.com');
  // A German CSV: semicolons, comma decimals, € symbols.
  const de = ['Buchungstag;Beschreibung;Betrag', ...[1, 2, 3, 4, 5].map((i) => `${monthsAgo(i, 7).split('-').reverse().join('.')};SPOTIFY AB;-10,99 €`)].join('\n');
  let r = await b.send('POST', '/api/connections/upload', { text: de, filename: 'umsaetze.csv', name: 'Sparkasse Giro' });
  assert.equal(r.statusCode, 200, r.body);
  assert.equal(r.json().currency, 'EUR');
  assert.equal(r.json().added, 5);
  // An Indian statement pasted as text.
  const inr = [1, 2, 3, 4, 5].map((i) => `${monthsAgo(i, 20)} NETFLIX ENTERTAINMENT SERVICES INDIA Rs. 649.00`).join('\n');
  r = await b.send('POST', '/api/connections/upload', { text: inr, filename: 'hdfc.txt', name: 'HDFC savings' });
  assert.equal(r.statusCode, 200, r.body);
  assert.equal(r.json().currency, 'INR');
  // A US card with no symbols: the person says it's dollars.
  const us = ['Date,Description,Amount', ...[1, 2, 3, 4].map((i) => `${monthsAgo(i, 3)},CHATGPT SUBSCRIPTION,20.00`)].join('\n');
  r = await b.send('POST', '/api/connections/upload', { text: us, filename: 'chase.csv', name: 'Chase Sapphire', currency: 'USD' });
  assert.equal(r.statusCode, 200, r.body);
  const usId = r.json().id;
  // Uploading an overlapping export again stores nothing twice.
  r = await b.send('POST', '/api/connections/upload', { text: us, filename: 'chase.csv', name: 'Chase Sapphire', currency: 'USD', connectionId: usId });
  assert.equal(r.statusCode, 200);

  r = await b.send('PATCH', '/api/me', { currency: 'EUR' });
  assert.equal(r.statusCode, 200, r.body);
  const ins = (await b.get('/api/insights')).json();
  assert.equal(ins.currency, 'EUR');
  assert.deepEqual([...ins.currencies].sort(), ['EUR', 'INR', 'USD']);
  const cur = Object.fromEntries(ins.subscriptions.map((s: any) => [s.merchant?.id, s.currency]));
  assert.deepEqual(cur, { spotify: 'EUR', netflix: 'INR', chatgpt: 'USD' });
  assert.equal(ins.subscriptions.find((s: any) => s.merchant?.id === 'chatgpt').count, 4);
  const expected = 10.99 * 12 + (649 * 12) / 100 + (20 * 12) / 1.1;
  assert.ok(Math.abs(ins.totals.perYear - expected) < 0.05, `${ins.totals.perYear} vs ${expected}`);
  assert.equal(ins.rates.approximate, false);

  // Manual subscriptions take a currency too.
  r = await b.send('POST', '/api/manual', { name: 'Deutschlandticket', amount: 58, cadence: 'monthly', nextOn: monthsAgo(-1, 1), currency: 'EUR' });
  assert.equal(r.statusCode, 200, r.body);
  const after = (await b.get('/api/insights')).json();
  assert.equal(after.subscriptions.find((s: any) => s.manual).currency, 'EUR');

  // Switching the display currency converts totals.
  await b.send('PATCH', '/api/me', { currency: 'USD' });
  const usd = (await b.get('/api/insights')).json();
  assert.equal(usd.currency, 'USD');
  assert.ok(Math.abs(usd.totals.perYear - after.totals.perYear * 1.1) < 0.1);
  // Uploads never count toward the bank-connection limit, and garbage is refused.
  r = await b.send('POST', '/api/connections/upload', { text: 'hello there, nothing here', filename: 'x.txt', name: 'Nope' });
  assert.equal(r.statusCode, 400);
});

test('Enable Banking: JWT works with PKCS#1 keys too', async () => {
  const eb = new EnableBanking({ appId: APP_ID, privateKey: Buffer.from(pkcs1).toString('base64'), redirectUrl: 'http://localhost:8080/cb' });
  const banks = await eb.banks('de');
  assert.deepEqual(banks.map((x) => x.name), ['Commerzbank', 'Sparkasse']);
  assert.equal(banks[1].maxConsentDays, 180);
});

test('Enable Banking: a wrong app id or key says which one is wrong', async () => {
  const unknown = new EnableBanking({ appId: '99999999-2222-3333-4444-555555555555', privateKey: pkcs8, redirectUrl: 'http://localhost:8080/cb' });
  await assert.rejects(unknown.banks('de'), /doesn’t know this ENABLE_BANKING_APP_ID/);
  const other = generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
  const wrongKey = new EnableBanking({ appId: APP_ID, privateKey: other, redirectUrl: 'http://localhost:8080/cb' });
  await assert.rejects(wrongKey.banks('de'), /couldn’t verify this server’s key/);
});

test('Enable Banking: pick a bank, log in there, come back linked with euro transactions', async () => {
  const b = await signedUp('germany@example.com');
  let r = await b.get('/api/connections/enablebanking/banks?country=de');
  assert.equal(r.statusCode, 200, r.body);
  assert.equal(r.json().banks.length, 2);
  r = await b.send('POST', '/api/connections/enablebanking/start', { country: 'DE', bank: 'Commerzbank', maxConsentDays: 90 });
  assert.equal(r.statusCode, 200, r.body);
  const state = new URL(r.json().url).searchParams.get('state')!;
  assert.ok(state.startsWith('v1:'));

  // Someone else can't finish this person's link.
  const other = await signedUp('other@example.com');
  r = await other.get(`/api/connections/enablebanking/callback?code=abc&state=${encodeURIComponent(state)}`);
  assert.equal(r.statusCode, 302);
  assert.match(r.headers.location as string, /bank_error=/);
  // A forged state is refused.
  r = await b.get('/api/connections/enablebanking/callback?code=abc&state=v1:forged');
  assert.match(r.headers.location as string, /bank_error=/);
  // The bank's own error comes back to the app.
  r = await b.get('/api/connections/enablebanking/callback?error=access_denied&error_description=Cancelled%20by%20user');
  assert.equal(new URLSearchParams(String(r.headers.location).split("?")[1]).get("bank_error"), "Cancelled by user");

  r = await b.get(`/api/connections/enablebanking/callback?code=abc&state=${encodeURIComponent(state)}`);
  assert.equal(r.statusCode, 302);
  assert.equal(r.headers.location, 'http://localhost:8080/#/accounts?linked=Commerzbank');

  const conns = (await b.get('/api/connections')).json().connections;
  assert.equal(conns.length, 1);
  assert.equal(conns[0].provider, 'enablebanking');
  assert.equal(conns[0].status, 'active');
  assert.deepEqual(conns[0].accounts.map((a: any) => [a.name, a.mask, a.currency, a.balance]), [['Girokonto', '3000', 'EUR', 1234.56]]);

  const ins = (await b.get('/api/insights')).json();
  assert.equal(ins.currency, 'EUR');
  const names = ins.subscriptions.map((s: any) => s.merchant?.id).sort();
  assert.deepEqual(names, ['netflix', 'spotify']);
  assert.equal(ins.subscriptions.find((s: any) => s.merchant?.id === 'spotify').amount, 10.99);
  // Paginated (continuation key), pending skipped, income ignored.
  assert.ok(bank.calls.filter((c) => c === 'GET /accounts/acc-eur/transactions').length >= 2);

  r = await b.send('DELETE', `/api/connections/${conns[0].id}`);
  assert.equal(r.statusCode, 200);
  assert.ok(bank.calls.includes('DELETE /sessions/sess-1'));
});
