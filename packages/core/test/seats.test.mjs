import { test } from 'node:test';
import assert from 'node:assert/strict';
import { analyze, parallelStreams } from '../src/detect.js';
import { matchPlan, MERCHANTS } from '../src/merchants.js';
import { dayToISO } from '../src/statement.js';

const D0 = 20500;
const tx = (day, desc, amount, account) => ({ day, date: dayToISO(day), desc, amount, ...(account ? { account } : {}) });
const monthly = (desc, n, amount, start = D0, account) => Array.from({ length: n }, (_, i) => tx(start + Math.round(i * 30.44), desc, amount, account));
const today = D0 + 400;
const claude = MERCHANTS.find((m) => m.id === 'claude');

test('plan tier from amount, tolerating sales tax', () => {
  assert.equal(matchPlan(claude, 200, 'monthly').name, 'Max 20x');
  assert.equal(matchPlan(claude, 216.5, 'monthly').name, 'Max 20x');
  assert.equal(matchPlan(claude, 108.25, 'monthly').name, 'Max 5x');
  assert.equal(matchPlan(claude, 21.65, 'monthly').name, 'Pro');
  assert.equal(matchPlan(claude, 200, 'annual').name, 'Pro (yearly)');
  assert.equal(matchPlan(claude, 61.37, 'monthly'), null);
});

test('three Claude plans on different billing days are three seats, not one weird cadence', () => {
  const t = [
    ...monthly('CLAUDE.AI SUBSCRIPTION', 12, 200, D0 + 2),
    ...monthly('CLAUDE.AI SUBSCRIPTION', 10, 200, D0 + 70),
    ...monthly('ANTHROPIC', 12, 21.65, D0 + 18),
  ];
  const r = analyze(t, { today });
  const subs = r.subscriptions.filter((s) => s.merchant?.id === 'claude');
  assert.equal(subs.length, 3);
  assert.ok(subs.every((s) => s.cadence.id === 'monthly'));
  assert.deepEqual(subs.map((s) => s.seat.n).sort(), [1, 2, 3]);
  assert.deepEqual(subs.map((s) => s.plan.name).sort(), ['Max 20x', 'Max 20x', 'Pro']);
  assert.ok(subs.every((s) => s.duplicates.length === 0));
  // Keys stay unique, and the oldest seat keeps the plain key so saved decisions survive a new seat.
  assert.equal(new Set(subs.map((s) => s.id)).size, 3);
  assert.ok(subs.some((s) => s.id === 'm:claude'));
  const sv = r.services.find((x) => x.id === 'claude');
  assert.equal(sv.seats, 3);
  assert.equal(sv.perMonth, 421.65);
  assert.ok(r.alerts.some((a) => a.type === 'seats' && /3 Claude plans/.test(a.title)));
  assert.ok(!r.alerts.some((a) => a.type === 'duplicate'));
  assert.equal(r.totals.ai.seats, 3);
});

test('two identical same-day charges every month are two seats, not a duplicate', () => {
  const t = [...monthly('OPENAI *CHATGPT SUBSCR', 8, 200, D0 + 5), ...monthly('OPENAI *CHATGPT SUBSCR', 8, 200, D0 + 5)];
  const r = analyze(t, { today: D0 + 250 });
  const subs = r.subscriptions.filter((s) => s.merchant?.id === 'chatgpt');
  assert.equal(subs.length, 2);
  assert.ok(subs.every((s) => s.duplicates.length === 0 && s.plan.name === 'Pro'));
  assert.ok(!r.alerts.some((a) => a.type === 'duplicate'));
});

test('a one-off double charge is still a duplicate', () => {
  const t = monthly('OPENAI *CHATGPT SUBSCR', 6, 20, D0 + 5);
  t.push(tx(t[3].day, 'OPENAI *CHATGPT SUBSCR', 20));
  const r = analyze(t, { today: D0 + 190 });
  const subs = r.subscriptions.filter((s) => s.merchant?.id === 'chatgpt');
  assert.equal(subs.length, 1);
  assert.equal(subs[0].duplicates.length, 1);
  assert.ok(r.alerts.some((a) => a.type === 'duplicate'));
});

test('a plan whose billing day moved is one subscription', () => {
  const t = [...monthly('CLAUDE.AI SUBSCRIPTION', 5, 20, D0 + 4), ...monthly('CLAUDE.AI SUBSCRIPTION', 6, 20, D0 + 4 + 152 + 15)];
  assert.equal(parallelStreams(t), null);
  const r = analyze(t, { today: D0 + 360 });
  assert.equal(r.subscriptions.filter((s) => s.merchant?.id === 'claude').length, 1);
});

test('same plan on two cards at once is two seats; a replaced card is one', () => {
  const both = [...monthly('CURSOR, AI POWERED IDE', 8, 20, D0 + 9, 'Chase 4242'), ...monthly('CURSOR, AI POWERED IDE', 8, 20, D0 + 9, 'Amex 1005')];
  const r = analyze(both, { today: D0 + 250 });
  const subs = r.subscriptions.filter((s) => s.merchant?.id === 'cursor');
  assert.equal(subs.length, 2);
  assert.deepEqual(subs.map((s) => s.account).sort(), ['Amex 1005', 'Chase 4242']);

  const replaced = [...monthly('CURSOR, AI POWERED IDE', 5, 20, D0 + 9, 'Chase 4242'), ...monthly('CURSOR, AI POWERED IDE', 5, 20, D0 + 9 + 152, 'Chase 9911')];
  const r2 = analyze(replaced, { today: D0 + 310 });
  assert.equal(r2.subscriptions.filter((s) => s.merchant?.id === 'cursor').length, 1);
});

test('a weekly or biweekly plan is not mistaken for seats', () => {
  const weekly = Array.from({ length: 30 }, (_, i) => tx(D0 + i * 7, 'HELLOFRESH', 59.99));
  assert.equal(parallelStreams(weekly), null);
  const biweekly = Array.from({ length: 20 }, (_, i) => tx(D0 + i * 14, 'CLAUDE.AI SUBSCRIPTION', 20));
  assert.equal(parallelStreams(biweekly), null);
});

test('API credits are usage, not plans', () => {
  const t = [80, 95, 71, 130, 88, 102].map((a, i) => tx(D0 + i * 30, 'OPENAI *API', a));
  const r = analyze(t, { today: D0 + 170 });
  const api = [...r.subscriptions, ...r.bills].find((s) => s.merchant?.id === 'openai-api');
  assert.ok(api && api.usage);
});
