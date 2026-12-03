import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildLetter, LETTERS } from '../src/letters.js';
import { buildICS } from '../src/ics.js';

const item = {
  name: 'Netflix', amount: 17.99, sample: 'NETFLIX.COM 866-579-7172 CA', cadence: { label: 'Monthly' },
  charges: [{ day: 20500, date: '2026-02-15', amount: 17.99, desc: 'NETFLIX.COM' }], duplicates: [],
};

test('every letter renders with the details filled in', () => {
  for (const l of LETTERS) {
    const r = buildLetter(l.id, { item, profile: { name: 'Sam Lee', email: 'sam@example.com', last4: '4417' }, log: { date: '2026-02-01', confirmation: 'CX-1' }, todayISO: '2026-03-01', badCharges: item.charges });
    assert.ok(r.subject.length > 10, l.id);
    assert.ok(r.body.includes('Sam Lee'), l.id);
    assert.ok(!/undefined|NaN|\[object/.test(r.body), l.id + ' has no broken placeholders');
  }
});

test('letters cite the right rules', () => {
  const ctx = { item, profile: {}, log: {}, todayISO: '2026-03-01' };
  assert.match(buildLetter('cancel', ctx).body, /15 U\.S\.C\. § 8403/);
  assert.match(buildLetter('stop', ctx).body, /1005\.10\(c\)/);
  const d = buildLetter('dispute', ctx);
  assert.match(d.body, /15 U\.S\.C\. § 1666/);
  assert.match(d.deadline, /60 days/);
});

test('calendar file is valid-looking iCalendar', () => {
  const ics = buildICS([{ uid: 'x1', day: 20500, title: 'Netflix charges $17.99, tomorrow; maybe', description: 'Line one\nLine two' }]);
  assert.match(ics, /^BEGIN:VCALENDAR\r\n/);
  assert.match(ics, /DTSTART;VALUE=DATE:\d{8}\r\n/);
  assert.match(ics, /SUMMARY:Netflix charges \$17\.99\\, tomorrow\\; maybe/);
  assert.match(ics, /TRIGGER:-P2D/);
  assert.ok(ics.split('\r\n').every((l) => l.length <= 75));
});
