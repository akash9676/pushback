import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildInsights, toDay, sampleAccounts } from '../src/index.js';

const today = toDay(2026, 12, 3);

test('manual subscriptions work with no bank at all', () => {
  const ins = buildInsights({
    transactions: [], today,
    manual: [
      { id: 'a', name: 'Netflix', amount: 13.99, cadence: 'monthly', nextOn: '2026-08-31' },
      { id: 'b', name: 'Claude', amount: 200, cadence: 'monthly', nextOn: '2026-12-25' },
      { id: 'c', name: 'ChatGPT', amount: 20, cadence: 'monthly', nextOn: '2026-12-10' },
      { id: 'd', name: 'My gym', amount: 120, cadence: 'annual', nextOn: '2027-03-01' },
    ],
  });
  assert.equal(ins.subscriptions.length, 4);
  assert.equal(ins.totals.activeCount, 4);
  assert.equal(ins.totals.perYear, 13.99 * 12 + 2400 + 240 + 120);
  const nf = ins.subscriptions.find((s) => s.id === 'manual:a');
  // Rolled forward past today, keeping the day of the month (clamped to short months).
  assert.equal(nf.nextDate, '2026-12-31');
  assert.equal(nf.merchant?.id, 'netflix');
  assert.equal(nf.manual, true);
  const gym = ins.subscriptions.find((s) => s.id === 'manual:d');
  assert.equal(gym.merchant?.id, 'gym'); // a generic match still brings cancel steps
  assert.equal(buildInsights({ transactions: [], today, manual: [{ id: 'z', name: 'Zqxv club', amount: 5, cadence: 'monthly', nextOn: '2026-12-09' }] }).subscriptions[0].merchant, null);
  assert.equal(gym.nextDate, '2027-03-01');
  // Renewals inside 45 days are upcoming, and two AI tools trigger the overlap alert.
  assert.deepEqual(ins.upcoming.map((u) => u.itemId), ['manual:c', 'manual:b', 'manual:a']);
  assert.equal(ins.totals.ai.services, 2);
  assert.ok(ins.alerts.some((a) => a.type === 'overlap'));
  assert.deepEqual(ins.warnings, []);
});

test('cancelling a manual subscription stops it and counts the saving', () => {
  const ins = buildInsights({
    transactions: [], today,
    manual: [{ id: 'a', name: 'Netflix', amount: 10, cadence: 'monthly', nextOn: '2026-12-20' }],
    actions: [{ itemKey: 'manual:a', decision: 'cancel', cancelledOn: '2026-12-01' }],
  });
  assert.equal(ins.subscriptions[0].verification.state, 'confirmed');
  assert.equal(ins.totals.saved.perYear, 120);
  assert.equal(ins.upcoming.length, 0);
});

test('manual entries add to bank-detected ones', () => {
  const txs = sampleAccounts(today).flatMap((a) => a.transactions);
  const bank = buildInsights({ transactions: txs, today });
  const both = buildInsights({ transactions: txs, today, manual: [{ id: 'x', name: 'Local paper', amount: 9, cadence: 'monthly', nextOn: '2026-12-15' }] });
  assert.equal(both.subscriptions.length, bank.subscriptions.length + 1);
  assert.equal(both.totals.activeCount, bank.totals.activeCount + 1);
  assert.equal(both.totals.perYear, Math.round((bank.totals.perYear + 108) * 100) / 100);
});
