import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildInsights, toDay, dayToISO, formatMoney, convert, niceAmount, calendarEvents, buildLetter } from '../src/index.js';

const today = toDay(2026, 12, 3);
const rates = { EUR: 1, USD: 1.1, GBP: 0.85, INR: 100 };

/** n monthly charges ending a few days ago. */
function monthly(desc, amount, n, { currency, account, dayOfMonth = 5 } = {}) {
  const out = [];
  for (let i = n; i >= 1; i--) {
    const d = new Date(Date.UTC(2026, 11 - i, dayOfMonth));
    out.push({ date: d.toISOString().slice(0, 10), desc, amount, currency, account });
  }
  return out;
}

test('formats money in any currency without Intl', () => {
  assert.equal(formatMoney(12.99, 'EUR'), '€12.99');
  assert.equal(formatMoney(1234.5, 'USD'), '$1,234.50');
  assert.equal(formatMoney(499, 'INR'), '₹499.00');
  assert.equal(formatMoney(1500, 'JPY'), '¥1,500');
  assert.equal(formatMoney(9.9, 'CHF'), 'CHF 9.90');
  assert.equal(formatMoney(-5, 'GBP'), '-£5.00');
  assert.equal(Math.round(convert(110, 'USD', 'EUR', rates)), 100);
  assert.equal(Math.round(convert(100, 'EUR', 'INR', rates)), 10000);
  assert.equal(convert(5, 'XYZ', 'EUR', rates), 5); // unknown passes through
  assert.equal(niceAmount(10, 'USD', rates), 10);
  assert.equal(niceAmount(10, 'INR', rates), 1000);
});

test('banks in several countries and currencies: own amounts per plan, totals in one currency', () => {
  const transactions = [
    ...monthly('NETFLIX.COM', 15.49, 8, { currency: 'USD', account: 'chase' }),
    ...monthly('NETFLIX INTERNATIONAL B.V.', 13.99, 8, { currency: 'EUR', account: 'n26', dayOfMonth: 12 }),
    ...monthly('SPOTIFY AB', 10.99, 6, { currency: 'EUR', account: 'n26' }),
    ...monthly('NETFLIX ENTERTAINMENT SERVICES INDIA', 649, 6, { currency: 'INR', account: 'hdfc', dayOfMonth: 20 }),
  ];
  const ins = buildInsights({ transactions, today, currency: 'EUR', rates, ratesDate: '2026-12-02' });
  assert.equal(ins.currency, 'EUR');
  assert.deepEqual([...ins.currencies].sort(), ['EUR', 'INR', 'USD']);
  assert.equal(ins.rates.approximate, false);

  const netflix = ins.subscriptions.filter((s) => s.merchant?.id === 'netflix');
  assert.equal(netflix.length, 3, 'one plan per currency');
  const byCur = Object.fromEntries(netflix.map((s) => [s.currency, s]));
  assert.equal(byCur.USD.amount, 15.49);
  assert.equal(byCur.EUR.amount, 13.99);
  assert.equal(byCur.INR.amount, 649);
  // The first currency seen keeps the plain id, so ids are stable for single-currency people.
  assert.ok(netflix.some((s) => s.id === 'm:netflix'));
  assert.ok(netflix.every((s) => s.id === 'm:netflix' || /~(usd|eur|inr)$/.test(s.id.split('@')[0].split('#')[0])));

  // Totals are converted into the display currency.
  const expected = (15.49 * 12) / 1.1 + 13.99 * 12 + 10.99 * 12 + (649 * 12) / 100;
  assert.ok(Math.abs(ins.totals.perYear - expected) < 0.05, `${ins.totals.perYear} vs ${expected}`);
  const svc = ins.services.find((s) => s.id === 'netflix');
  assert.equal(svc.seats, 3);
  assert.ok(svc.plans.includes('$15.49') || svc.plans.some((p) => /Standard|Premium|Basic/.test(p)));
  const seats = ins.alerts.find((a) => a.type === 'seats');
  assert.match(seats.body, /€/);
  // Upcoming renewals carry their own currency, and so does the calendar.
  const up = ins.upcoming.find((u) => u.itemId === byCur.INR.id);
  assert.equal(up.currency, 'INR');
  const ev = calendarEvents(ins).find((e) => e.uid.startsWith(byCur.INR.id + '-'));
  assert.match(ev.title, /₹649\.00/);
});

test('auto display currency follows where most charges are', () => {
  const transactions = [
    ...monthly('SPOTIFY AB', 10.99, 6, { currency: 'EUR' }),
    ...monthly('NETFLIX INTERNATIONAL B.V.', 13.99, 6, { currency: 'EUR' }),
    ...monthly('NETFLIX.COM', 15.49, 4, { currency: 'USD' }),
  ];
  assert.equal(buildInsights({ transactions, today }).currency, 'EUR');
  assert.equal(buildInsights({ transactions, today, currency: 'GBP' }).currency, 'GBP');
  // No currency on anything: dollars, as before.
  const plain = buildInsights({ transactions: monthly('NETFLIX.COM', 15.49, 4), today });
  assert.equal(plain.currency, 'USD');
  assert.equal(plain.subscriptions[0].currency, 'USD');
  assert.equal(plain.rates.approximate, true);
});

test('price hikes and letters use the plan’s own currency; alert money uses the display currency', () => {
  const tx = monthly('SPOTIFY AB', 10.99, 8, { currency: 'EUR' }).map((t, i) => (i >= 5 ? { ...t, amount: 12.99 } : t));
  const ins = buildInsights({ transactions: tx, today, currency: 'USD', rates });
  const hike = ins.alerts.find((a) => a.type === 'hike');
  assert.match(hike.body, /€10\.99 → €12\.99/);
  assert.ok(Math.abs(hike.money - 2 * 12 * 1.1) < 0.01);
  const item = ins.subscriptions[0];
  assert.equal(item.currency, 'EUR');
  const letter = buildLetter('cancel', { item, todayISO: dayToISO(today) });
  assert.match(letter.body, /€12\.99/);
  assert.doesNotMatch(letter.body, /\$/);
});

test('manual subscriptions keep their currency', () => {
  const ins = buildInsights({
    transactions: [], today, currency: 'EUR', rates,
    manual: [
      { id: 'a', name: 'Netflix', amount: 649, cadence: 'monthly', nextOn: '2026-12-20', currency: 'INR' },
      { id: 'b', name: 'Spotify', amount: 10.99, cadence: 'monthly', nextOn: '2026-12-21', currency: 'EUR' },
      { id: 'c', name: 'iCloud+', amount: 2.99, cadence: 'monthly', nextOn: '2026-12-22' },
    ],
  });
  const a = ins.subscriptions.find((s) => s.id === 'manual:a');
  assert.equal(a.currency, 'INR');
  assert.equal(ins.subscriptions.find((s) => s.id === 'manual:c').currency, 'EUR'); // default: display currency
  assert.ok(Math.abs(ins.totals.perMonth - (6.49 + 10.99 + 2.99)) < 0.01);
  // Auto with only manual entries: the currency most of them use.
  const auto = buildInsights({ transactions: [], today, manual: [{ id: 'x', name: 'Netflix', amount: 649, cadence: 'monthly', nextOn: '2026-12-20', currency: 'INR' }] });
  assert.equal(auto.currency, 'INR');
});

test('statements say which currency they are in', async () => {
  const { parseStatement } = await import('../src/index.js');
  const de = parseStatement('Buchungstag;Beschreibung;Betrag\n01.10.2026;SPOTIFY AB;-10,99 €\n01.11.2026;SPOTIFY AB;-10,99 €\n', 'umsaetze.csv');
  assert.equal(de.transactions.length, 2);
  assert.equal(de.currency, 'EUR');
  const multi = parseStatement('Date,Description,Amount,Currency\n2026-10-01,NETFLIX,15.49,USD\n2026-10-02,SPOTIFY,10.99,EUR\n2026-11-01,NETFLIX,15.49,USD\n', 'wise.csv');
  assert.deepEqual(multi.transactions.map((t) => t.currency), ['USD', 'EUR', 'USD']);
  assert.equal(multi.currency, 'USD');
  const inr = parseStatement('05/10/2026 NETFLIX ENTERTAINMENT Rs. 649.00\n05/11/2026 NETFLIX ENTERTAINMENT Rs. 649.00\n', 'hdfc.txt');
  assert.equal(inr.currency, 'INR');
  assert.equal(inr.transactions[0].amount, 649);
  const plain = parseStatement('Date,Description,Amount\n2026-10-01,NETFLIX,15.49\n', 'x.csv');
  assert.equal(plain.currency, null);
});
