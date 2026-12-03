// The detection engine: transactions in, subscriptions / bills / fees / alerts out.
import {
  matchMerchant, matchBiller, matchFee, isEveryday, isNonSpend, prettyName, groupKey, CATEGORIES,
} from './merchants.js';
import { dayToISO } from './statement.js';

export const CADENCES = [
  { id: 'weekly', label: 'Weekly', short: '/wk', days: 7, tol: 2, perYear: 52 },
  { id: 'biweekly', label: 'Every 2 weeks', short: '/2wk', days: 14, tol: 3, perYear: 26 },
  { id: 'monthly', label: 'Monthly', short: '/mo', days: 30.44, tol: 5, perYear: 12 },
  { id: 'bimonthly', label: 'Every 2 months', short: '/2mo', days: 60.9, tol: 8, perYear: 6 },
  { id: 'quarterly', label: 'Quarterly', short: '/qtr', days: 91.3, tol: 10, perYear: 4 },
  { id: 'semiannual', label: 'Every 6 months', short: '/6mo', days: 182.6, tol: 15, perYear: 2 },
  { id: 'annual', label: 'Yearly', short: '/yr', days: 365.25, tol: 21, perYear: 1 },
];

const OVERLAP_CATS = new Set(['video', 'music', 'ai', 'news', 'fitness', 'food', 'security', 'learning', 'dating', 'gaming']);
const round2 = (n) => Math.round(n * 100) / 100;
const median = (a) => { const s = [...a].sort((x, y) => x - y); const m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
const near = (a, b, pct = 0.005) => Math.abs(a - b) <= Math.max(0.01, Math.abs(b) * pct);

/** Score how well a list of days fits each cadence. Allows one skipped cycle (k=2) at half weight. */
export function fitCadence(days) {
  const iv = [];
  for (let i = 1; i < days.length; i++) iv.push(days[i] - days[i - 1]);
  if (!iv.length) return null;
  let best = null;
  for (const c of CADENCES) {
    let fit = 0, exact = 0;
    for (const d of iv) {
      const k = Math.max(1, Math.round(d / c.days));
      if (k <= 2 && Math.abs(d - k * c.days) <= c.tol * k) { fit += k === 1 ? 1 : 0.6; if (k === 1) exact++; }
    }
    const score = fit / iv.length;
    if (exact === 0) continue;
    if (!best || score > best.score + 1e-9 || (Math.abs(score - best.score) < 1e-9 && exact > best.exact)) best = { cadence: c, score, exact };
  }
  return best && best.score >= 0.7 ? best : null;
}

/** Describe how an amount series behaves: one price, a few price changes, or genuinely variable. */
export function amountShape(amounts, longCadence = false) {
  const segs = [];
  for (const a of amounts) {
    const last = segs[segs.length - 1];
    if (last && near(a, last.amount, 0.02)) { last.n++; last.amount = a; } else segs.push({ amount: a, n: 1 });
  }
  if (segs.length === 1) return { kind: 'fixed', segs };
  // Trial pattern: one tiny first charge, then a steady price (maybe one later change).
  if (segs[0].n === 1 && segs.length <= 3 && segs[0].amount <= Math.max(1.5, segs[1].amount * 0.35)) {
    const rest = segs.slice(1);
    if (rest.slice(0, -1).every((s) => s.n >= 2)) return { kind: 'trial', segs };
  }
  // Price changes: up to 2 changes, each price held for at least 2 charges (the newest may be fresh).
  const changes = segs.length - 1;
  const held = longCadence || segs.slice(0, -1).every((s) => s.n >= 2);
  const sane = segs.every((s, i) => i === 0 || (s.amount / segs[i - 1].amount < 8 && s.amount / segs[i - 1].amount > 0.4));
  if (changes <= 2 && held && sane) return { kind: 'stepped', segs };
  return { kind: 'variable', segs };
}

/** Split near-duplicate charges (same amount within 3 days) out of a series. */
function splitDuplicates(charges) {
  const kept = [], dups = [];
  for (const c of charges) {
    const prev = kept[kept.length - 1];
    if (prev && c.day - prev.day <= 3 && near(c.amount, prev.amount)) dups.push({ original: prev, duplicate: c });
    else kept.push(c);
  }
  return { kept, dups };
}

/** Cluster charges by amount (for app stores that bill many subscriptions under one name). */
function clusterByAmount(charges) {
  const clusters = [];
  for (const c of [...charges].sort((a, b) => a.amount - b.amount)) {
    const cl = clusters.find((k) => near(c.amount, k.ref, 0.03));
    if (cl) cl.items.push(c); else clusters.push({ ref: c.amount, items: [c] });
  }
  return clusters.map((k) => k.items.sort((a, b) => a.day - b.day));
}

function nextOnOrAfter(lastDay, cadence, fromDay) {
  let n = lastDay + Math.round(cadence.days);
  let guard = 0;
  while (n < fromDay && guard++ < 400) n += Math.round(cadence.days);
  return n;
}

function buildItem({ key, name, merchant, biller, via, category, charges, cadence, shape, dups, dataEnd, today, confidence, kind }) {
  const last = charges[charges.length - 1];
  const amount = last.amount;
  const gap = dataEnd - last.day;
  const active = cadence ? gap <= cadence.days + cadence.tol + 10 : gap <= 45;
  const priceChanges = [];
  if (shape && (shape.kind === 'stepped' || shape.kind === 'trial')) {
    let idx = 0;
    for (let i = 1; i < shape.segs.length; i++) {
      idx += shape.segs[i - 1].n;
      const ch = charges[Math.min(idx, charges.length - 1)];
      priceChanges.push({ day: ch.day, date: ch.date, from: round2(shape.segs[i - 1].amount), to: round2(shape.segs[i].amount) });
    }
  }
  const trial = shape && shape.kind === 'trial' ? priceChanges[0] : null;
  const hikes = priceChanges.filter((p) => p !== trial && p.to > p.from);
  const perYear = cadence ? round2(amount * cadence.perYear) : null;
  const total = round2(charges.reduce((s, c) => s + c.amount, 0)) + round2(dups.reduce((s, d) => s + d.duplicate.amount, 0));
  const nextDay = active && cadence ? nextOnOrAfter(last.day, cadence, Math.max(today, dataEnd + 1)) : null;
  return {
    id: key,
    name,
    merchant: merchant || null,
    biller: biller || null,
    via: via || null,
    category,
    categoryLabel: CATEGORIES[category] || 'Other',
    kind,
    cadence: cadence ? { id: cadence.id, label: cadence.label, short: cadence.short, days: cadence.days, perYear: cadence.perYear } : null,
    charges,
    count: charges.length,
    amount: round2(amount),
    perYear,
    total: round2(total),
    firstDate: charges[0].date,
    lastDate: last.date,
    lastDay: last.day,
    nextDay,
    nextDate: nextDay !== null ? dayToISO(nextDay) : null,
    status: active ? 'active' : 'stopped',
    confidence,
    priceChanges,
    hikes,
    trial,
    duplicates: dups.map((d) => ({ date: d.duplicate.date, day: d.duplicate.day, amount: round2(d.duplicate.amount) })),
    variable: shape ? shape.kind === 'variable' : false,
    sample: last.desc,
  };
}

/**
 * Analyze transactions.
 * @param {Array} transactions from statement.js
 * @param {{today?: number}} opts today = day number (defaults to real today)
 */
export function analyze(transactions, opts = {}) {
  const today = opts.today ?? Math.floor(Date.now() / 86400000);
  const txs = [...transactions].sort((a, b) => a.day - b.day);
  const dataStart = txs.length ? txs[0].day : today;
  const dataEnd = txs.length ? txs[txs.length - 1].day : today;
  const spanDays = dataEnd - dataStart + 1;

  const fees = [];
  const groups = new Map();
  let spendCount = 0;

  for (const t of txs) {
    if (!(t.amount > 0)) continue;
    const { merchant, via, text } = matchMerchant(t.desc);
    const fee = merchant ? null : matchFee(t.desc);
    if (fee) { fees.push({ ...t, fee }); continue; }
    if (!merchant && isNonSpend(t.desc)) continue;
    spendCount++;
    const biller = merchant ? null : matchBiller(t.desc);
    if (!merchant && !biller && isEveryday(t.desc)) continue;
    const key = merchant ? 'm:' + merchant.id : biller ? 'b:' + biller.id : 'u:' + groupKey(text);
    if (!groups.has(key)) groups.set(key, { key, merchant, biller, via, text, charges: [] });
    const g = groups.get(key);
    if (via && !g.via) g.via = via;
    g.charges.push(t);
  }

  const subscriptions = [], bills = [], seenOnce = [];

  for (const g of groups.values()) {
    const name = g.merchant ? g.merchant.name : g.biller ? g.biller.name : prettyName(g.text);
    const category = g.merchant ? g.merchant.cat : g.biller ? g.biller.cat : 'other';
    const known = !!g.merchant;
    const isBill = !!g.biller;
    const base = { merchant: g.merchant, biller: g.biller, via: g.via, category, dataEnd, today };

    const trySeries = (charges, keySuffix, labelSuffix) => {
      const { kept, dups } = splitDuplicates(charges);
      if (kept.length < 2) return null;
      const fit = fitCadence(kept.map((c) => c.day));
      if (!fit) return null;
      const shape = amountShape(kept.map((c) => c.amount), fit.cadence.days >= 85);
      const c = fit.cadence;
      // Evidence rules: how many charges we need before calling it recurring.
      const minCount = known || isBill ? 2 : c.id === 'weekly' ? 4 : c.id === 'biweekly' ? 3 : c.days <= 31 ? 3 : 2;
      if (kept.length < minCount) {
        // Unknown merchant, 2 identical charges a month apart: keep as low-confidence.
        if (!(c.id === 'monthly' && kept.length === 2 && shape.kind === 'fixed' && kept[0].amount >= 3)) return null;
      }
      if (shape.kind === 'variable' && !isBill && !known) {
        // Unknown merchant with changing amounts: treat as a bill only if it is clearly monthly.
        if (!(c.id === 'monthly' && kept.length >= 3)) return null;
      }
      const confidence = known || isBill ? (kept.length >= 2 ? 'high' : 'medium')
        : kept.length >= 4 && shape.kind !== 'variable' ? 'high'
        : kept.length >= 3 ? 'medium' : 'low';
      const kind = isBill || shape.kind === 'variable' ? 'bill' : 'subscription';
      return buildItem({
        ...base, key: g.key + keySuffix, name: name + (labelSuffix || ''), charges: kept, cadence: c, shape, dups,
        confidence, kind,
      });
    };

    let found = [];
    const whole = (!g.merchant || !g.merchant.multi) ? trySeries(g.charges, '', '') : null;
    if (whole && !(whole.variable && !isBill)) found.push(whole);
    else {
      const clusters = clusterByAmount(g.charges);
      const multi = clusters.filter((cl) => cl.length >= 2);
      for (const cl of multi) {
        const suffix = clusters.length > 1 || (g.merchant && g.merchant.multi) ? ` · ${fmtPlain(cl[cl.length - 1].amount)}` : '';
        const item = trySeries(cl, ':' + cl[cl.length - 1].amount.toFixed(2), suffix);
        if (item) found.push(item);
      }
      if (!found.length && whole) found.push(whole);
      // A known service charged once in the window: maybe yearly, maybe a fresh trial conversion.
      if (!found.length && known && g.charges.length >= 1) {
        const last = g.charges[g.charges.length - 1];
        seenOnce.push({
          id: g.key + ':once', name, merchant: g.merchant, via: g.via, category, categoryLabel: CATEGORIES[category] || 'Other',
          amount: round2(last.amount), date: last.date, day: last.day, count: g.charges.length, sample: last.desc,
          likelyAnnual: last.amount >= 30,
        });
      }
    }
    for (const it of found) (it.kind === 'bill' ? bills : subscriptions).push(it);
  }

  subscriptions.sort((a, b) => (b.status === 'active') - (a.status === 'active') || (b.perYear || 0) - (a.perYear || 0));
  bills.sort((a, b) => (b.perYear || 0) - (a.perYear || 0));
  seenOnce.sort((a, b) => b.amount - a.amount);

  const alerts = buildAlerts({ subscriptions, bills, fees, seenOnce, today, dataEnd });
  const active = subscriptions.filter((s) => s.status === 'active');
  const feeTotal = round2(fees.reduce((s, f) => s + f.amount, 0));

  return {
    range: { start: dayToISO(dataStart), end: dayToISO(dataEnd), days: spanDays, months: Math.max(1, Math.round(spanDays / 30.44)) },
    counts: { transactions: txs.length, spend: spendCount },
    subscriptions, bills, seenOnce,
    fees: fees.map((f) => ({ date: f.date, day: f.day, amount: round2(f.amount), desc: f.desc, type: f.fee.id, name: f.fee.name, tip: f.fee.tip })),
    feeTotal,
    alerts,
    totals: {
      activeCount: active.length,
      perYear: round2(active.reduce((s, x) => s + (x.perYear || 0), 0)),
      perMonth: round2(active.reduce((s, x) => s + (x.perYear || 0), 0) / 12),
      billsPerYear: round2(bills.filter((b) => b.status === 'active').reduce((s, x) => s + (x.perYear || 0), 0)),
    },
    warnings: spanDays < 60 ? ['This covers less than 2 months. Add more statements to catch monthly charges reliably, and at least 12 months to catch yearly renewals.'] : spanDays < 330 ? ['Yearly renewals only show up if your statements cover a full year. Add older statements to catch them.'] : [],
  };
}

function fmtPlain(n) { return '$' + n.toFixed(2); }

function buildAlerts({ subscriptions, bills, fees, seenOnce, today, dataEnd }) {
  const alerts = [];
  const ref = Math.max(today, dataEnd);
  for (const s of [...subscriptions, ...bills]) {
    if (s.status !== 'active') continue;
    for (const h of s.hikes) {
      const per = s.cadence ? s.cadence.perYear : 12;
      alerts.push({
        type: 'hike', itemId: s.id, weight: (h.to - h.from) * per + 5,
        title: `${s.name} raised your price`,
        body: `${fmtPlain(h.from)} → ${fmtPlain(h.to)} on ${h.date}. That's +${Math.round(((h.to - h.from) / h.from) * 100)}%, or ${fmtPlain((h.to - h.from) * per)} more a year.`,
        money: round2((h.to - h.from) * per),
      });
    }
    if (s.trial) {
      alerts.push({
        type: 'trial', itemId: s.id, weight: (s.perYear || 0) + 3,
        title: `A trial turned into a paid ${s.name} plan`,
        body: `${fmtPlain(s.trial.from)} at first, then ${fmtPlain(s.trial.to)} from ${s.trial.date}. Did you mean to keep it?`,
        money: s.perYear,
      });
    }
    if (s.duplicates.length) {
      const sum = s.duplicates.reduce((a, d) => a + d.amount, 0);
      alerts.push({
        type: 'duplicate', itemId: s.id, weight: sum * 4 + 400,
        title: `${s.name} charged you twice`,
        body: `${s.duplicates.length === 1 ? 'An extra charge' : s.duplicates.length + ' extra charges'} (${s.duplicates.map((d) => d.date).join(', ')}). Ask the merchant to refund it, or dispute it with your card issuer.`,
        money: round2(sum),
      });
    }
    if (s.cadence && s.cadence.id === 'annual' && s.nextDay !== null && s.nextDay - ref <= 60) {
      alerts.push({
        type: 'renewal', itemId: s.id, weight: s.amount + 20,
        title: `${s.name} renews for ${fmtPlain(s.amount)} in ${s.nextDay - ref} days`,
        body: `Expected around ${s.nextDate}. Decide now, because yearly plans rarely refund after they renew.`,
        money: s.amount,
      });
    }
  }
  // Overlapping services in the same category.
  const byCat = {};
  const seenMerchant = new Set();
  for (const s of subscriptions) {
    if (s.status !== 'active' || !OVERLAP_CATS.has(s.category)) continue;
    const mk = s.merchant ? s.merchant.id : s.id;
    if (seenMerchant.has(mk)) continue;
    seenMerchant.add(mk);
    (byCat[s.category] = byCat[s.category] || []).push(s);
  }
  for (const [cat, list] of Object.entries(byCat)) {
    if (list.length < 2) continue;
    const sum = round2(list.reduce((a, s) => a + (s.perYear || 0), 0));
    alerts.push({
      type: 'overlap', weight: sum / 3,
      title: `${list.length} ${CATEGORIES[cat].toLowerCase()} services at once`,
      body: `${list.map((s) => s.name).join(', ')}: ${fmtPlain(sum)} a year together. Many people rotate: keep one, cancel the rest, switch next month.`,
      money: sum, itemIds: list.map((s) => s.id),
    });
  }
  // Small charges that slip under the radar.
  const small = subscriptions.filter((s) => s.status === 'active' && s.amount < 10 && s.cadence && s.cadence.days <= 31);
  if (small.length >= 3) {
    const sum = round2(small.reduce((a, s) => a + (s.perYear || 0), 0));
    alerts.push({
      type: 'small', weight: sum / 4,
      title: `${small.length} small charges add up to ${fmtPlain(sum)} a year`,
      body: `Each is under $10 a month, which makes them easy to forget: ${small.map((s) => s.name).join(', ')}.`,
      money: sum, itemIds: small.map((s) => s.id),
    });
  }
  if (fees.length) {
    const sum = round2(fees.reduce((a, f) => a + f.amount, 0));
    alerts.push({
      type: 'fees', weight: sum * 2 + 10,
      title: `${fmtPlain(sum)} in bank and card fees`,
      body: `${fees.length} fee${fees.length > 1 ? 's' : ''}. Many banks refund fees when you simply ask. See the Fees section for what to say.`,
      money: sum,
    });
  }
  const annualOnce = seenOnce.filter((o) => o.likelyAnnual);
  if (annualOnce.length) {
    alerts.push({
      type: 'once', weight: annualOnce.reduce((a, o) => a + o.amount, 0) / 4,
      title: `${annualOnce.length} possible yearly plan${annualOnce.length > 1 ? 's' : ''}`,
      body: `${annualOnce.map((o) => `${o.name} (${fmtPlain(o.amount)} on ${o.date})`).join(', ')}. Each was charged once in these statements, but they are known subscription services and often renew yearly at a higher price. Check for auto-renewal.`,
      money: round2(annualOnce.reduce((a, o) => a + o.amount, 0)),
    });
  }
  return alerts.sort((a, b) => b.weight - a.weight);
}

/** Charges for an item that happened after the person logged a cancellation. */
export function chargesAfterCancel(item, cancelDay) {
  if (cancelDay === null || cancelDay === undefined) return [];
  return item.charges.filter((c) => c.day > cancelDay + 1);
}
