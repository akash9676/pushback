import { test } from 'node:test';
import assert from 'node:assert/strict';
import { analyze, fitCadence, amountShape, chargesAfterCancel } from '../src/detect.js';
import { matchMerchant, cleanDescriptor, prettyName } from '../src/merchants.js';
import { parseStatement, dayToISO } from '../src/statement.js';
import { sampleCSV } from '../src/sample.js';

const D0 = 20500; // an arbitrary day number
const tx = (day, desc, amount) => ({ day, date: dayToISO(day), desc, amount });
const monthly = (desc, amounts, start = D0, step = 30) => amounts.map((a, i) => tx(start + i * step + (i % 3 === 0 ? 1 : 0), desc, a));

test('cadence fitting', () => {
  assert.equal(fitCadence([0, 30, 61, 91, 122]).cadence.id, 'monthly');
  assert.equal(fitCadence([0, 7, 14, 21]).cadence.id, 'weekly');
  assert.equal(fitCadence([0, 365]).cadence.id, 'annual');
  assert.equal(fitCadence([0, 91, 183]).cadence.id, 'quarterly');
  assert.equal(fitCadence([0, 30, 91, 121]).cadence.id, 'monthly'); // one skipped month is tolerated
  assert.equal(fitCadence([0, 3, 50, 52, 140]), null);
});

test('amount shapes', () => {
  assert.equal(amountShape([9.99, 9.99, 9.99]).kind, 'fixed');
  assert.equal(amountShape([15.49, 15.49, 15.49, 17.99, 17.99]).kind, 'stepped');
  assert.equal(amountShape([0.99, 14.95, 14.95, 14.95]).kind, 'trial');
  assert.equal(amountShape([4, 4, 4, 25, 25]).kind, 'stepped'); // intro price ended
  assert.equal(amountShape([80, 95, 71, 130, 88, 102]).kind, 'variable');
});

test('descriptor cleaning keeps the merchant, drops the noise', () => {
  assert.equal(cleanDescriptor('PURCHASE AUTHORIZED ON 11/04 NETFLIX.COM CA S38630').text, 'NETFLIX.COM');
  assert.equal(cleanDescriptor('Audible*2K4LM93 Amzn.com/bill NJ').text.startsWith('AUDIBLE'), true);
  assert.equal(cleanDescriptor('PAYPAL *HULU').via, 'PayPal');
  assert.equal(matchMerchant('PAYPAL *HULU').merchant.id, 'hulu');
  assert.equal(matchMerchant('APPLE.COM/BILL 866-712-7753 CA').merchant.id, 'apple');
  assert.equal(matchMerchant('GOOGLE *YouTubePremium g.co/helppay#').merchant.id, 'youtube');
  assert.equal(matchMerchant('GOOGLE *Gemini').merchant.id, 'gemini');
  assert.equal(matchMerchant('OPENAI *CHATGPT SUBSCR').merchant.id, 'chatgpt');
  assert.equal(matchMerchant('TRADER JOE S #123').merchant, null);
  assert.equal(prettyName('NAMECHEAP.COM'), 'Namecheap');
});

test('finds a monthly subscription and its price hike', () => {
  const r = analyze(monthly('NETFLIX.COM 866-579-7172 CA', [15.49, 15.49, 15.49, 15.49, 17.99, 17.99]), { today: D0 + 180 });
  assert.equal(r.subscriptions.length, 1);
  const s = r.subscriptions[0];
  assert.equal(s.name, 'Netflix');
  assert.equal(s.cadence.id, 'monthly');
  assert.equal(s.amount, 17.99);
  assert.equal(s.perYear, 215.88);
  assert.equal(s.hikes.length, 1);
  assert.ok(r.alerts.some((a) => a.type === 'hike'));
});

test('a double charge is split out and flagged, not mistaken for a new cadence', () => {
  const t = monthly('Spotify USA', [11.99, 11.99, 11.99, 11.99]);
  t.push(tx(t[2].day + 1, 'Spotify USA', 11.99));
  const r = analyze(t, { today: D0 + 120 });
  const s = r.subscriptions[0];
  assert.equal(s.cadence.id, 'monthly');
  assert.equal(s.duplicates.length, 1);
  assert.ok(r.alerts.some((a) => a.type === 'duplicate'));
});

test('trial conversion is detected', () => {
  const r = analyze(monthly('Audible*X1 Amzn.com/bill', [0.99, 14.95, 14.95, 14.95]), { today: D0 + 100 });
  assert.ok(r.subscriptions[0].trial);
  assert.ok(r.alerts.some((a) => a.type === 'trial'));
});

test('Apple bills are split by price into separate subscriptions', () => {
  const t = [...monthly('APPLE.COM/BILL', [2.99, 2.99, 2.99, 2.99]), ...monthly('APPLE.COM/BILL', [9.99, 9.99, 9.99], D0 + 5)];
  const r = analyze(t, { today: D0 + 120 });
  assert.equal(r.subscriptions.length, 2);
  assert.deepEqual(r.subscriptions.map((s) => s.amount).sort(), [2.99, 9.99]);
});

test('groceries and coffee every week are not subscriptions', () => {
  const t = [];
  for (let i = 0; i < 20; i++) t.push(tx(D0 + i * 7, 'STARBUCKS STORE 05832', 5.45));
  for (let i = 0; i < 10; i++) t.push(tx(D0 + i * 7 + 1, 'TRADER JOE S #123', 60 + i));
  assert.equal(analyze(t, { today: D0 + 150 }).subscriptions.length, 0);
});

test('unknown merchant needs enough evidence', () => {
  assert.equal(analyze(monthly('ACME WIDGETS', [20, 20]), { today: D0 + 60 }).subscriptions[0].confidence, 'low');
  assert.equal(analyze(monthly('ACME WIDGETS', [20, 20, 20, 20]), { today: D0 + 120 }).subscriptions[0].confidence, 'high');
  assert.equal(analyze(monthly('ACME WIDGETS', [20, 35]), { today: D0 + 60 }).subscriptions.length, 0);
});

test('stopped subscriptions are marked stopped', () => {
  const r = analyze([...monthly('HULU 877-8244858 CA', [7.99, 7.99, 7.99]), tx(D0 + 300, 'TRADER JOE S', 30)], { today: D0 + 300 });
  assert.equal(r.subscriptions[0].status, 'stopped');
});

test('yearly renewal coming up raises an alert', () => {
  const r = analyze([tx(D0, 'AMAZON PRIME*2K4', 139), tx(D0 + 365, 'AMAZON PRIME*8RT', 139), tx(D0 + 700, 'TRADER JOE S', 30)], { today: D0 + 700 });
  const s = r.subscriptions[0];
  assert.equal(s.cadence.id, 'annual');
  assert.ok(r.alerts.some((a) => a.type === 'renewal'));
});

test('bank fees are collected, merchant fees are not', () => {
  const r = analyze([tx(D0, 'OVERDRAFT FEE', 35), tx(D0 + 3, 'MONTHLY SERVICE FEE', 12), tx(D0 + 5, 'PLANET FITNESS ANNUAL FEE', 49)], { today: D0 + 10 });
  assert.equal(r.fees.length, 2);
  assert.equal(r.feeTotal, 47);
});

test('payments and transfers are never subscriptions', () => {
  const t = [...monthly('ZELLE TO JOHN SMITH', [500, 500, 500, 500]), ...monthly('ONLINE TRANSFER TO SAVINGS', [200, 200, 200, 200])];
  assert.equal(analyze(t, { today: D0 + 120 }).subscriptions.length, 0);
});

test('charges after a logged cancellation are found', () => {
  const r = analyze(monthly('NETFLIX.COM', [17.99, 17.99, 17.99, 17.99]), { today: D0 + 120 });
  const s = r.subscriptions[0];
  assert.equal(chargesAfterCancel(s, s.charges[1].day).length, 2);
});

test('the bundled sample finds the issues it was built to show', () => {
  const today = 20800;
  const r = analyze(parseStatement(sampleCSV(today), 'sample.csv').transactions, { today });
  const names = r.subscriptions.map((s) => s.name);
  for (const n of ['Netflix', 'Spotify', 'Disney+', 'Adobe', 'Audible', 'Amazon Prime', 'Riverside Yoga Studio']) assert.ok(names.includes(n), n);
  const types = new Set(r.alerts.map((a) => a.type));
  for (const t of ['hike', 'trial', 'duplicate', 'renewal', 'overlap', 'fees']) assert.ok(types.has(t), t);
  assert.equal(r.subscriptions.find((s) => s.name === 'Hulu').status, 'stopped');
  assert.ok(r.bills.some((b) => b.name === 'Xfinity / Comcast'));
});
