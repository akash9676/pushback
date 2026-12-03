import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildInsights, calendarEvents, sampleAccounts, dayToISO, buildICS } from '../src/index.js';

const today = 20800;
const txs = () => sampleAccounts(today).flatMap((a) => a.transactions.map((t) => ({ ...t, account: `${a.name} ${a.mask}` })));

test('insights from demo accounts: seats, AI spend, upcoming', () => {
  const r = buildInsights({ transactions: txs(), today });
  assert.ok(r.subscriptions.length >= 15);
  assert.ok(r.services.find((s) => s.id === 'claude').seats === 2);
  assert.ok(r.totals.ai.perMonth > 600);
  assert.ok(r.upcoming.length > 3);
  assert.ok(r.upcoming.every((u, i, a) => i === 0 || a[i - 1].inDays <= u.inDays));
  assert.equal(JSON.parse(JSON.stringify(r)).subscriptions[0].merchant.re, undefined);
});

test('cancellation verification: watching, confirmed, charged after cancel', () => {
  const t = txs();
  const base = buildInsights({ transactions: t, today });
  const netflix = base.subscriptions.find((s) => s.merchant?.id === 'netflix');
  // Cancelled 3 months ago: the bank feed shows charges after that, so it did not stick.
  const early = dayToISO(today - 95);
  let r = buildInsights({ transactions: t, today, actions: [{ itemKey: netflix.id, decision: 'cancel', cancelledOn: early }] });
  let n = r.subscriptions.find((s) => s.id === netflix.id);
  assert.equal(n.verification.state, 'charged-after-cancel');
  assert.equal(r.alerts[0].type, 'charged-after-cancel');
  // Cancelled yesterday: still waiting for the next billing date.
  r = buildInsights({ transactions: t, today, actions: [{ itemKey: netflix.id, decision: 'cancel', cancelledOn: dayToISO(today - 1) }] });
  n = r.subscriptions.find((s) => s.id === netflix.id);
  assert.equal(n.verification.state, 'watching');
  assert.equal(r.totals.cancelling, 1);
  // Drop the charges after an older cancel date: the expected date passes quietly, so it's confirmed.
  const cancelDay = today - 70;
  const trimmed = t.filter((x) => !(/NETFLIX/.test(x.desc) && x.date > dayToISO(cancelDay)));
  r = buildInsights({ transactions: trimmed, today, actions: [{ itemKey: netflix.id, decision: 'cancel', cancelledOn: dayToISO(cancelDay) }] });
  n = r.subscriptions.find((s) => s.id === netflix.id);
  assert.equal(n.verification.state, 'confirmed');
  assert.ok(r.totals.saved.perYear > 200 && r.totals.saved.soFar > 30);
});

test('dismissed alerts stay hidden; trials join the timeline and the calendar', () => {
  const base = buildInsights({ transactions: txs(), today });
  const first = base.alerts[0];
  const r = buildInsights({
    transactions: txs(), today,
    actions: [{ itemKey: 'alert:' + first.key, dismissed: true }],
    trials: [{ id: 't1', name: 'Duolingo Max', endsOn: dayToISO(today + 4), price: 13.99 }],
  });
  assert.ok(!r.alerts.some((a) => a.key === first.key));
  assert.equal(r.trials[0].daysLeft, 4);
  assert.ok(r.upcoming.some((u) => u.kind === 'trial'));
  const ics = buildICS(calendarEvents(r));
  assert.match(ics, /Trial ends: Duolingo Max/);
  assert.match(ics, /BEGIN:VALARM/);
});
