// The detection engine: transactions in, subscriptions / bills / fees / alerts out.
import {
  matchMerchant, matchMerchantName, matchBiller, matchFee, matchPlan, isEveryday, isNonSpend, prettyName, groupKey, CATEGORIES,
} from './merchants.js';
import { dayToISO } from './statement.js';
import { convert, formatMoney, niceAmount, normCurrency, pickCurrency } from './money.js';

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

const dom = (c) => Number(c.date.slice(8, 10));
const circ = (a, b) => { const d = Math.abs(a - b); return Math.min(d, 31 - d); };
const overlapDays = (a, b) => Math.min(a[a.length - 1].day, b[b.length - 1].day) - Math.max(a[0].day, b[0].day);

/**
 * Split one merchant's charges into parallel monthly plans ("seats"): e.g. three Claude accounts
 * billed on the 3rd, 11th and 19th, or two identical ChatGPT charges every month on the same day.
 * A same-day double that happens once is a duplicate; one that repeats month after month is a seat.
 * Returns ≥2 streams, or null when the charges look like a single subscription.
 */
export function parallelStreams(charges) {
  if (charges.length < 4) return null;
  const sorted = [...charges].sort((a, b) => a.day - b.day);
  const doms = [...new Set(sorted.map(dom))].sort((a, b) => a - b);
  // Cluster billing days of the month (circular, so the 30th and the 1st are neighbours).
  const groups = [[doms[0]]];
  for (let i = 1; i < doms.length; i++) {
    if (doms[i] - doms[i - 1] <= 3) groups[groups.length - 1].push(doms[i]);
    else groups.push([doms[i]]);
  }
  if (groups.length > 1 && doms[0] + 31 - doms[doms.length - 1] <= 3) groups[0] = [...groups.pop(), ...groups[0]];
  for (const g of groups) for (const a of g) for (const b of g) if (circ(a, b) > 6) return null; // drifting = not monthly phases
  const phaseOf = new Map();
  groups.forEach((g, i) => g.forEach((d) => phaseOf.set(d, i)));

  const streams = [], extras = [];
  groups.forEach((_, gi) => {
    const cs = sorted.filter((c) => phaseOf.get(dom(c)) === gi);
    const periods = new Map();
    for (const c of cs) {
      const p = Math.round((c.day - cs[0].day) / 30.44);
      if (!periods.has(p)) periods.set(p, []);
      periods.get(p).push(c);
    }
    const counts = [...periods.values()].map((a) => a.length);
    // How many same-day seats: the largest count seen in at least two billing periods.
    let k = 1;
    for (let n = Math.max(...counts); n >= 2; n--) if (counts.filter((x) => x >= n).length >= 2) { k = n; break; }
    const lanes = Array.from({ length: k }, () => []);
    for (const p of [...periods.keys()].sort((a, b) => a - b)) {
      const used = new Set();
      for (const c of periods.get(p).sort((a, b) => b.amount - a.amount)) {
        let best = -1, bestScore = Infinity;
        lanes.forEach((lane, li) => {
          if (used.has(li)) return;
          const score = lane.length ? Math.abs(lane[lane.length - 1].amount - c.amount) : 1e6 + li;
          if (score < bestScore) { bestScore = score; best = li; }
        });
        if (best < 0) extras.push(c);
        else { lanes[best].push(c); used.add(best); }
      }
    }
    streams.push(...lanes.filter((l) => l.length));
  });

  const real = streams.filter((s) => s.length >= 2);
  if (real.length < 2) return null;
  for (const s of real) {
    const fit = fitCadence(s.map((c) => c.day));
    if (!fit || fit.cadence.id !== 'monthly') return null;
  }
  // Parallel means at least two plans were running at the same time; a plan whose billing day
  // moved (Jan–May on the 5th, Jun–Dec on the 20th) is still one subscription.
  let concurrent = false;
  for (let i = 0; i < real.length && !concurrent; i++) for (let j = i + 1; j < real.length; j++) if (overlapDays(real[i], real[j]) >= 45) { concurrent = true; break; }
  if (!concurrent) return null;
  // Lone charges and true duplicates go to the stream with the nearest billing day, where
  // duplicate detection can still see them.
  for (const c of [...extras, ...streams.filter((s) => s.length < 2).flat()]) {
    let best = real[0], bd = Infinity;
    for (const s of real) { const d = circ(dom(s[0]), dom(c)); if (d < bd) { bd = d; best = s; } }
    best.push(c);
  }
  real.forEach((s) => s.sort((a, b) => a.day - b.day));
  return real.sort((a, b) => a[0].day - b[0].day);
}

/** Different cards/accounts paying the same merchant at the same time are separate plans. */
function splitByAccount(charges) {
  const by = new Map();
  for (const c of charges) {
    const k = c.account || '';
    if (!by.has(k)) by.set(k, []);
    by.get(k).push(c);
  }
  if (by.size < 2) return [charges];
  const parts = [...by.values()].filter((p) => p.length >= 2);
  // A card replacement (old card stops, new card starts) is the same plan; only split when they overlap.
  for (let i = 0; i < parts.length; i++) for (let j = i + 1; j < parts.length; j++) {
    if (overlapDays(parts[i], parts[j]) >= 45) return [...by.values()];
  }
  return [charges];
}

function nextOnOrAfter(lastDay, cadence, fromDay) {
  let n = lastDay + Math.round(cadence.days);
  let guard = 0;
  while (n < fromDay && guard++ < 400) n += Math.round(cadence.days);
  return n;
}

function buildItem({ key, name, merchant, biller, via, category, currency, charges, cadence, shape, dups, dataEnd, today, confidence, kind }) {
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
    currency,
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
    usage: !!(merchant && merchant.usage),
    plan: matchPlan(merchant, amount, cadence && cadence.id),
    seat: null,
    account: last.account || null,
    billingDay: dom(last),
    sample: last.desc,
  };
}

function usageItem({ key, name, merchant, via, category, currency, charges, dataEnd, today }) {
  if (!charges.length) return null;
  const first = charges[0], last = charges[charges.length - 1];
  const span = Math.max(30.44, dataEnd - first.day + 1);
  const total = round2(charges.reduce((n, c) => n + c.amount, 0));
  const perMonth = round2((total / span) * 30.44);
  const active = dataEnd - last.day <= 60;
  return {
    id: key, name, merchant: merchant || null, biller: null, via: via || null, category,
    categoryLabel: CATEGORIES[category] || 'Other', kind: 'bill', currency,
    cadence: { id: 'usage', label: 'Usage-based', short: '/mo avg', days: 30.44, perYear: 12 },
    charges, count: charges.length, amount: perMonth, perYear: active ? round2(perMonth * 12) : null, total,
    firstDate: first.date, lastDate: last.date, lastDay: last.day, nextDay: null, nextDate: null,
    status: active ? 'active' : 'stopped', confidence: 'high', priceChanges: [], hikes: [], trial: null, duplicates: [],
    variable: true, usage: true, plan: null, seat: null, account: last.account || null, billingDay: null, sample: last.desc,
  };
}

/**
 * Analyze transactions.
 * @param {Array} transactions from statement.js, each optionally with a `currency` (ISO 4217)
 * @param {{today?: number, currency?: string, rates?: Record<string, number>}} opts
 *   today = day number (defaults to real today); currency = what totals are shown in ('auto' or
 *   missing: the currency most charges are in); rates = units per 1 EUR (built-in rates if missing)
 */
export function analyze(transactions, opts = {}) {
  const today = opts.today ?? Math.floor(Date.now() / 86400000);
  const fallbackCur = normCurrency(opts.currency) || 'USD';
  const txs = [...transactions].sort((a, b) => a.day - b.day).map((t) => (t.currency ? t : { ...t, currency: fallbackCur }));
  const dataStart = txs.length ? txs[0].day : today;
  const dataEnd = txs.length ? txs[txs.length - 1].day : today;
  const spanDays = dataEnd - dataStart + 1;

  const fees = [];
  const groups = new Map();
  const home = new Map();
  const used = {};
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
    used[t.currency] = (used[t.currency] || 0) + 1;
    const baseKey = merchant ? 'm:' + merchant.id : biller ? 'b:' + biller.id : 'u:' + groupKey(text);
    // One service paid in two currencies (a US and a German account) is two plans. The first currency
    // seen keeps the plain id, so ids stay stable for everyone paying in one currency.
    if (!home.has(baseKey)) home.set(baseKey, t.currency);
    const key = home.get(baseKey) === t.currency ? baseKey : baseKey + '~' + t.currency.toLowerCase();
    if (!groups.has(key)) groups.set(key, { key, merchant, biller, via, text, currency: t.currency, charges: [] });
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
    const base = { merchant: g.merchant, biller: g.biller, via: g.via, category, currency: g.currency, dataEnd, today };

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

    const found = [];
    // Lanes: separate plans paid at the same time (different cards, or parallel billing days).
    const lanes = [];
    for (const part of splitByAccount(g.charges)) {
      const par = (known || isBill) && !g.merchant?.multi ? parallelStreams(part) : null;
      if (par) lanes.push(...par); else lanes.push(part);
    }
    const laneTag = (lane, li) => {
      if (li === 0) return '';
      const acct = lane[0].account ? '#' + String(lane[0].account).toLowerCase().replace(/[^a-z0-9]/g, '').slice(-12) : '';
      return acct + '@d' + dom(lane[0]);
    };
    lanes.forEach((lane, li) => {
      const tag = laneTag(lane, li);
      const before = found.length;
      if (g.merchant && g.merchant.usage) {
        // Pay-as-you-go credits (API, OpenRouter): one line with the average monthly spend.
        const usage = usageItem({ ...base, key: g.key + tag, name, charges: lane });
        if (usage) found.push(usage);
        return;
      }
      const whole = (!g.merchant || !g.merchant.multi) ? trySeries(lane, tag, '') : null;
      if (whole && !(whole.variable && !isBill)) { whole.lane = li; found.push(whole); return; }
      const clusters = clusterByAmount(lane);
      const multi = clusters.filter((cl) => cl.length >= 2);
      for (const cl of multi) {
        // App stores bill many plans under one name; the same store can also bill two seats of one price.
        const subLanes = g.merchant && g.merchant.multi ? (parallelStreams(cl) || [cl]) : [cl];
        subLanes.forEach((sl, si) => {
          const suffix = clusters.length > 1 || (g.merchant && g.merchant.multi) ? ` · ${formatMoney(sl[sl.length - 1].amount, g.currency)}` : '';
          const item = trySeries(sl, tag + ':' + sl[sl.length - 1].amount.toFixed(2) + (si ? '@d' + dom(sl[0]) : ''), suffix);
          if (item) found.push(item);
        });
      }
      if (found.length === before && whole) found.push(whole);
      for (let k = before; k < found.length; k++) found[k].lane = li;
      // A known service charged once in the window: maybe yearly, maybe a fresh trial conversion.
      if (found.length === before && known && lanes.length === 1 && g.charges.length >= 1) {
        const last = g.charges[g.charges.length - 1];
        seenOnce.push({
          id: g.key + ':once', name, merchant: g.merchant, via: g.via, category, categoryLabel: CATEGORIES[category] || 'Other',
          currency: g.currency, amount: round2(last.amount), date: last.date, day: last.day, count: g.charges.length, sample: last.desc,
          likelyAnnual: convert(last.amount, g.currency, 'USD', opts.rates) >= 30,
        });
      }
    });
    // Seats: number the parallel plans of one service so "3 × Claude" reads clearly.
    if (known && !g.merchant.multi) {
      const subs = found.filter((it) => it.kind === 'subscription');
      // Only parallel billing makes seats; a monthly fee plus a yearly fee is one membership.
      if (new Set(subs.map((it) => it.lane)).size > 1) {
        const activeSubs = subs.filter((it) => it.status === 'active');
        subs.sort((a, b) => a.charges[0].day - b.charges[0].day).forEach((it, n) => {
          it.seat = { n: n + 1, of: subs.length, active: activeSubs.length };
        });
      }
    }
    for (const it of found) (it.kind === 'bill' ? bills : subscriptions).push(it);
  }

  subscriptions.sort(bySpend);
  bills.sort((a, b) => (b.perYear || 0) - (a.perYear || 0));
  seenOnce.sort((a, b) => b.amount - a.amount);

  const money = { preferred: opts.currency || 'auto', used, rates: opts.rates || null };
  const feeList = fees.map((f) => ({ date: f.date, day: f.day, amount: round2(f.amount), currency: f.currency, desc: f.desc, type: f.fee.id, name: f.fee.name, tip: f.fee.tip }));
  return {
    range: { start: dayToISO(dataStart), end: dayToISO(dataEnd), days: spanDays, months: Math.max(1, Math.round(spanDays / 30.44)) },
    counts: { transactions: txs.length, spend: spendCount },
    subscriptions, bills, seenOnce,
    fees: feeList,
    money,
    ...summarize({ subscriptions, bills, seenOnce, fees: feeList, today, dataEnd, money }),
    warnings: spanDays < 60 ? ['This covers less than 2 months. Add more statements to catch monthly charges reliably, and at least 12 months to catch yearly renewals.'] : spanDays < 330 ? ['Yearly renewals only show up if your statements cover a full year. Add older statements to catch them.'] : [],
  };
}

const bySpend = (a, b) => (b.status === 'active') - (a.status === 'active') || (b.perYear || 0) - (a.perYear || 0);

/**
 * Money helpers for one analysis: `cur` is the display currency, `cv` converts an amount into it,
 * `fmt` formats in any currency.
 */
export function moneyContext({ preferred = 'auto', used = {}, rates = null } = {}) {
  const cur = pickCurrency(preferred, used);
  const cv = (n, from) => convert(n || 0, from || cur, cur, rates);
  return { cur, rates, cv, fmt: (n, c = cur) => formatMoney(n, c), currencies: Object.keys(used).sort((a, b) => used[b] - used[a]) };
}

/** Services, alerts and totals for a set of items. analyze() uses it, and so do manual entries. */
export function summarize({ subscriptions, bills, seenOnce, fees, today, dataEnd, money }) {
  const mc = moneyContext(money);
  const { cv } = mc;
  const active = subscriptions.filter((s) => s.status === 'active');
  const services = summarizeServices([...active, ...bills.filter((b) => b.status === 'active' && b.usage)], mc);
  const alerts = buildAlerts({ subscriptions, bills, fees, seenOnce, today, dataEnd, services, mc });
  const ai = services.filter((x) => x.category === 'ai');
  const yearly = (list) => list.reduce((s, x) => s + cv(x.perYear || 0, x.currency), 0);
  return {
    currency: mc.cur,
    currencies: mc.currencies,
    services,
    feeTotal: round2(fees.reduce((s, f) => s + cv(f.amount, f.currency), 0)),
    alerts,
    totals: {
      activeCount: active.length,
      perYear: round2(yearly(active)),
      perMonth: round2(yearly(active) / 12),
      billsPerYear: round2(yearly(bills.filter((b) => b.status === 'active'))),
      ai: { services: ai.length, seats: ai.reduce((n, x) => n + x.seats, 0), perMonth: round2(ai.reduce((n, x) => n + x.perMonth, 0)), perYear: round2(ai.reduce((n, x) => n + x.perYear, 0)) },
    },
  };
}

/**
 * The k-th renewal after an anchor date. Monthly-style plans keep the anchor's day of the month
 * (clamped in short months, so Aug 31 renews Sep 30, then Oct 31), not every 30.44 days.
 */
const MONTHS_PER = { monthly: 1, bimonthly: 2, quarterly: 3, semiannual: 6, annual: 12 };
function renewal(anchorISO, cadence, k) {
  const [y, m, d] = anchorISO.split('-').map(Number);
  const months = MONTHS_PER[cadence.id];
  if (!months) return Math.floor(Date.UTC(y, m - 1, d) / 86400000) + k * Math.round(cadence.days);
  const t = new Date(Date.UTC(y, m - 1 + k * months, 1));
  const last = new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth() + 1, 0)).getUTCDate();
  return Math.floor(Date.UTC(t.getUTCFullYear(), t.getUTCMonth(), Math.min(d, last)) / 86400000);
}

/**
 * Subscriptions someone typed in instead of linking a bank: name, price, how often, next renewal.
 * They become ordinary items (cancel guides, plans, renewals, overlap alerts), marked manual.
 * @param {{id:string, name:string, amount:number, cadence:string, nextOn:string, startedOn?:string|null, currency?:string|null}[]} list
 */
export function manualItems(list, today, fallbackCurrency = 'USD') {
  return list.map((e) => {
    const cadence = CADENCES.find((c) => c.id === e.cadence) || CADENCES.find((c) => c.id === 'monthly');
    const merchant = matchMerchantName(e.name);
    let k = 0;
    while (renewal(e.nextOn, cadence, k) < today && k < 5000) k++;
    const next = renewal(e.nextOn, cadence, k);
    const prev = renewal(e.nextOn, cadence, k - 1);
    const amount = round2(e.amount);
    const category = merchant ? merchant.cat : 'other';
    return {
      id: 'manual:' + e.id,
      name: e.name.trim() || (merchant ? merchant.name : 'Subscription'),
      merchant: merchant || null, biller: null, via: null,
      category, categoryLabel: CATEGORIES[category] || 'Other',
      kind: 'subscription', currency: normCurrency(e.currency) || fallbackCurrency,
      cadence: { id: cadence.id, label: cadence.label, short: cadence.short, days: cadence.days, perYear: cadence.perYear },
      charges: [], count: 0, amount, perYear: round2(amount * cadence.perYear), total: 0,
      firstDate: e.startedOn || dayToISO(prev), lastDate: dayToISO(prev), lastDay: prev,
      nextDay: next, nextDate: dayToISO(next),
      status: 'active', confidence: 'high',
      priceChanges: [], hikes: [], trial: null, duplicates: [], variable: false,
      usage: false, plan: matchPlan(merchant, amount, cadence.id), seat: null, account: null,
      billingDay: Number(dayToISO(next).slice(8, 10)), sample: 'Added by you', manual: true,
    };
  });
}

/** Merge manual entries into an analysis and recompute what depends on the full list. */
export function withManual(analysis, list, today, dataEnd) {
  if (!list || !list.length) return analysis;
  const items = manualItems(list, today, analysis.currency || 'USD');
  const used = { ...(analysis.money && analysis.money.used) };
  for (const it of items) used[it.currency] = (used[it.currency] || 0) + 1;
  const money = { ...analysis.money, used };
  const subscriptions = [...analysis.subscriptions, ...items].sort(bySpend);
  return { ...analysis, subscriptions, money, ...summarize({ ...analysis, subscriptions, today, dataEnd, money }) };
}
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
/** "2026-08-11" -> "Aug 11, 2026" (alerts are read by people, not parsers). */
const human = (iso) => { const [y, m, d] = iso.split('-').map(Number); return `${MONTHS[m - 1]} ${d}, ${y}`; };
const OVERLAP_NOUN = { video: 'streaming services', music: 'music services', ai: 'AI tools', news: 'news subscriptions', fitness: 'fitness memberships', food: 'delivery memberships', security: 'security apps', learning: 'learning apps', dating: 'dating apps', gaming: 'gaming subscriptions' };
const ordinal = (n) => n + (n % 100 >= 11 && n % 100 <= 13 ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] || 'th');

/** One row per service you pay: seats, plan mix, combined cost, and when each seat renews. */
function summarizeServices(items, mc) {
  const by = new Map();
  for (const it of items) {
    const k = it.merchant ? it.merchant.id : it.biller ? it.biller.id : it.id;
    if (!by.has(k)) by.set(k, { id: k, name: it.merchant ? it.merchant.name : it.name, category: it.category, categoryLabel: it.categoryLabel, items: [] });
    by.get(k).items.push(it);
  }
  return [...by.values()].map((sv) => {
    const plans = sv.items.filter((i) => !i.usage);
    const perYear = round2(sv.items.reduce((n, i) => n + mc.cv(i.perYear || 0, i.currency), 0));
    return {
      id: sv.id, name: sv.name, category: sv.category, categoryLabel: sv.categoryLabel,
      // Plans paid in different currencies (from banks in different countries) are separate seats too.
      seats: Math.max(plans.filter((i) => i.seat).length, new Set(plans.map((i) => i.currency)).size > 1 ? plans.length : 0) || Math.min(1, plans.length),
      usage: sv.items.some((i) => i.usage),
      plans: plans.map((i) => (i.plan ? i.plan.name : formatMoney(i.amount, i.currency))),
      itemIds: sv.items.map((i) => i.id),
      renewals: plans.filter((i) => i.nextDate).map((i) => ({ itemId: i.id, date: i.nextDate, day: i.nextDay, billingDay: i.billingDay, amount: i.amount, currency: i.currency })).sort((a, b) => a.day - b.day),
      perYear, perMonth: round2(perYear / 12),
    };
  }).sort((a, b) => b.perYear - a.perYear);
}

function buildAlerts({ subscriptions, bills, fees, seenOnce, today, dataEnd, services = [], mc }) {
  const alerts = [];
  const { cv, fmt } = mc;
  // In the item's own currency (what the bank shows), e.g. "€12.99 → €13.99".
  const own = (s) => (n) => fmt(n, s.currency);
  // Several paid plans of one service (common with AI tools rotated behind a CLI proxy).
  for (const sv of services) {
    if (sv.seats < 2) continue;
    const days = [...new Set(sv.renewals.map((r) => r.billingDay))].sort((a, b) => a - b).map(ordinal);
    const mix = Object.entries(sv.plans.reduce((m, p) => ((m[p] = (m[p] || 0) + 1), m), {})).map(([p, n]) => (n > 1 ? `${n} × ${p}` : p)).join(', ');
    alerts.push({
      type: 'seats', weight: sv.perYear / 6, itemIds: sv.itemIds,
      title: `You pay for ${sv.seats} ${sv.name} plans`,
      body: `${mix}: ${fmt(sv.perMonth)} a month together${days.length ? `, renewing on the ${days.length > 1 ? days.slice(0, -1).join(', ') + ' and ' + days[days.length - 1] : days[0]}` : ''}. These aren't duplicates, so nothing to dispute. But if you rotate them, check each one still earns its keep.`,
      money: sv.perYear,
    });
  }
  const ref = Math.max(today, dataEnd);
  for (const s of [...subscriptions, ...bills]) {
    if (s.status !== 'active') continue;
    const f = own(s);
    for (const h of s.hikes) {
      const per = s.cadence ? s.cadence.perYear : 12;
      const more = cv((h.to - h.from) * per, s.currency);
      alerts.push({
        type: 'hike', itemId: s.id, weight: more + 5,
        title: `${s.name} raised your price`,
        body: `${f(h.from)} → ${f(h.to)} on ${human(h.date)}. That's +${Math.round(((h.to - h.from) / h.from) * 100)}%, or ${f((h.to - h.from) * per)} more a year.`,
        money: round2(more),
      });
    }
    if (s.trial) {
      const yearly = cv(s.perYear || 0, s.currency);
      alerts.push({
        type: 'trial', itemId: s.id, weight: yearly + 3,
        title: `A trial turned into a paid ${s.name} plan`,
        body: `${f(s.trial.from)} at first, then ${f(s.trial.to)} from ${human(s.trial.date)}. Did you mean to keep it?`,
        money: s.perYear === null ? null : round2(yearly),
      });
    }
    if (s.duplicates.length) {
      const sum = cv(s.duplicates.reduce((a, d) => a + d.amount, 0), s.currency);
      alerts.push({
        type: 'duplicate', itemId: s.id, weight: sum * 4 + 400,
        title: `${s.name} charged you twice`,
        body: `${s.duplicates.length === 1 ? 'An extra charge' : s.duplicates.length + ' extra charges'} (${s.duplicates.map((d) => human(d.date)).join(', ')}). Ask the merchant to refund it, or dispute it with your card issuer.`,
        money: round2(sum),
      });
    }
    if (s.cadence && s.cadence.id === 'annual' && s.nextDay !== null && s.nextDay - ref <= 60) {
      const amt = cv(s.amount, s.currency);
      alerts.push({
        type: 'renewal', itemId: s.id, weight: amt + 20,
        title: `${s.name} renews for ${f(s.amount)} in ${s.nextDay - ref} days`,
        body: `Expected around ${human(s.nextDate)}. Decide now, because yearly plans rarely refund after they renew.`,
        money: round2(amt),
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
    const sum = round2(list.reduce((a, s) => a + cv(s.perYear || 0, s.currency), 0));
    alerts.push({
      type: 'overlap', weight: sum / 3,
      title: `${list.length} ${OVERLAP_NOUN[cat] || CATEGORIES[cat].toLowerCase()} at once`,
      body: cat === 'ai'
        ? `${list.map((s) => s.name).join(', ')}: ${fmt(sum)} a year together. If one tool does most of your work, the others may be dead weight.`
        : `${list.map((s) => s.name).join(', ')}: ${fmt(sum)} a year together. Many people rotate: keep one, cancel the rest, switch next month.`,
      money: sum, itemIds: list.map((s) => s.id),
    });
  }
  // Small charges that slip under the radar.
  const tiny = niceAmount(10, mc.cur, mc.rates);
  const small = subscriptions.filter((s) => s.status === 'active' && cv(s.amount, s.currency) < tiny && s.cadence && s.cadence.days <= 31);
  if (small.length >= 3) {
    const sum = round2(small.reduce((a, s) => a + cv(s.perYear || 0, s.currency), 0));
    alerts.push({
      type: 'small', weight: sum / 4,
      title: `${small.length} small charges add up to ${fmt(sum)} a year`,
      body: `Each is under ${formatMoney(tiny, mc.cur, { cents: false })} a month, which makes them easy to forget: ${small.map((s) => s.name).join(', ')}.`,
      money: sum, itemIds: small.map((s) => s.id),
    });
  }
  if (fees.length) {
    const sum = round2(fees.reduce((a, f) => a + cv(f.amount, f.currency), 0));
    alerts.push({
      type: 'fees', weight: sum * 2 + 10,
      title: `${fmt(sum)} in bank and card fees`,
      body: `${fees.length} fee${fees.length > 1 ? 's' : ''}. Many banks refund fees when you simply ask. See the Fees section for what to say.`,
      money: sum,
    });
  }
  const annualOnce = seenOnce.filter((o) => o.likelyAnnual);
  if (annualOnce.length) {
    alerts.push({
      type: 'once', weight: annualOnce.reduce((a, o) => a + cv(o.amount, o.currency), 0) / 4,
      title: `${annualOnce.length} possible yearly plan${annualOnce.length > 1 ? 's' : ''}`,
      body: `${annualOnce.map((o) => `${o.name} (${fmt(o.amount, o.currency)} on ${human(o.date)})`).join(', ')}. Each was charged once in these statements, but they are known subscription services and often renew yearly at a higher price. Check for auto-renewal.`,
      money: round2(annualOnce.reduce((a, o) => a + cv(o.amount, o.currency), 0)),
    });
  }
  return alerts.sort((a, b) => b.weight - a.weight);
}

/** Charges for an item that happened after the person logged a cancellation. */
export function chargesAfterCancel(item, cancelDay) {
  if (cancelDay === null || cancelDay === undefined) return [];
  return item.charges.filter((c) => c.day > cancelDay + 1);
}
