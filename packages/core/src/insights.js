// Everything the dashboard shows, built from raw bank transactions plus what the person decided.
// Shared by the server and by the in-browser demo so both behave identically.
import { analyze, chargesAfterCancel, withManual } from './detect.js';
import { toDay, dayToISO } from './statement.js';
import { cancelSearchUrl } from './merchants.js';
import { convert, formatMoney, normCurrency } from './money.js';

const round2 = (n) => Math.round(n * 100) / 100;
const isoToDay = (iso) => { const [y, m, d] = iso.split('-').map(Number); return toDay(y, m, d); };

function publicMerchant(m) {
  if (!m) return null;
  return { id: m.id, name: m.name, cat: m.cat, url: m.url || null, diff: m.diff || null, steps: m.steps || [], note: m.note || null, usage: !!m.usage, searchUrl: cancelSearchUrl(m.name) };
}

/**
 * Did the cancellation actually stick? We know from the bank feed:
 * - charged-after-cancel: a charge landed after the cancel date (dispute it)
 * - confirmed: the next expected charge date passed with no charge
 * - watching: waiting for the next expected date
 */
export function verifyCancellation(item, cancelDay, dataEnd) {
  const after = chargesAfterCancel(item, cancelDay);
  if (after.length) return { state: 'charged-after-cancel', charges: after.map((c) => ({ date: c.date, amount: round2(c.amount) })), amount: round2(after.reduce((n, c) => n + c.amount, 0)) };
  if (!item.cadence || item.cadence.id === 'usage') return { state: dataEnd > cancelDay + 45 ? 'confirmed' : 'watching', expectedBy: dayToISO(cancelDay + 45) };
  let expected = item.lastDay + Math.round(item.cadence.days);
  while (expected <= cancelDay) expected += Math.round(item.cadence.days);
  const settle = expected + Math.max(3, Math.round(item.cadence.tol || 5));
  return dataEnd >= settle ? { state: 'confirmed', since: dayToISO(expected) } : { state: 'watching', expectedBy: dayToISO(settle) };
}

/**
 * @param {{ transactions: {date:string, desc:string, amount:number, account?:string, pending?:boolean}[],
 *   actions?: {itemKey:string, decision?:'keep'|'cancel'|null, cancelledOn?:string|null, method?:string|null,
 *   confirmation?:string|null, notes?:string|null, label?:string|null, dismissed?:boolean}[],
 *   trials?: {id:string, name:string, endsOn:string, price?:number|null}[],
 *   manual?: {id:string, name:string, amount:number, cadence:string, nextOn:string, startedOn?:string|null}[],
 *   today?: number, lastSyncedAt?: string|null }} input
 */
/**
 * The expensive part (detection over every transaction). It depends only on the transactions and the
 * day, not on decisions, so callers can compute it once and reuse it across many buildInsights calls.
 * The same transactions array is cached automatically.
 */
const analysisCache = new WeakMap();
/**
 * @param {object[]} transactions raw transactions, each optionally with `currency`
 * @param {number} [today]
 * @param {{currency?: string, rates?: Record<string, number>|null}} [money] display currency ('auto' = most used) and rates per EUR
 */
export function analyzeTransactions(transactions, today = Math.floor(Date.now() / 86400000), money = {}) {
  const currency = money.currency || 'auto';
  const rates = money.rates || null;
  const hit = analysisCache.get(transactions);
  if (hit && hit.today === today && hit.currency === currency && hit.rates === rates) return hit;
  let dataEnd = -Infinity;
  const txs = [];
  for (const t of transactions) {
    if (t.pending || !t.date || !Number.isFinite(t.amount)) continue;
    const day = isoToDay(t.date);
    if (day > dataEnd) dataEnd = day;
    txs.push({ day, date: t.date, desc: t.desc, amount: t.amount, account: t.account || undefined, currency: normCurrency(t.currency) || undefined });
  }
  const prepared = { today, currency, rates, analysis: analyze(txs, { today, currency, rates }), dataEnd: txs.length ? dataEnd : today };
  analysisCache.set(transactions, prepared);
  return prepared;
}

export function buildInsights({ transactions, actions = [], trials = [], manual = [], today = Math.floor(Date.now() / 86400000), lastSyncedAt = null, prepared = null, currency = 'auto', rates = null, ratesDate = null }) {
  const p = prepared && prepared.today === today && prepared.currency === (currency || 'auto') && prepared.rates === (rates || null)
    ? prepared : analyzeTransactions(transactions, today, { currency, rates });
  const dataEnd = p.dataEnd;
  // Manual entries change only when someone edits them, so they're merged after the cached analysis.
  const a = withManual(p.analysis, manual, today, dataEnd);
  const byKey = new Map(actions.map((x) => [x.itemKey, x]));
  const cur = a.currency || 'USD';
  const cv = (n, from) => convert(n || 0, from || cur, cur, rates);

  const decorate = (it) => {
    const act = byKey.get(it.id) || null;
    const cancelled = act && act.decision === 'cancel' && act.cancelledOn;
    // Without bank data there's nothing to check a manual entry against: cancelling it ends it.
    const verification = !cancelled ? null : it.manual ? { state: 'confirmed', since: act.cancelledOn } : verifyCancellation(it, isoToDay(act.cancelledOn), dataEnd);
    return {
      ...it,
      merchant: publicMerchant(it.merchant),
      biller: it.biller ? { id: it.biller.id, name: it.biller.name } : null,
      charges: (it.charges || []).map((c) => ({ date: c.date, amount: round2(c.amount), desc: c.desc, account: c.account || null })),
      action: act,
      verification,
      label: act && act.label ? act.label : null,
      dismissed: !!(act && act.dismissed),
      // The same price in the display currency, for adding up plans paid in different currencies.
      inDisplay: { amount: round2(cv(it.amount, it.currency)), perYear: it.perYear === null || it.perYear === undefined ? null : round2(cv(it.perYear, it.currency)) },
    };
  };

  const subscriptions = a.subscriptions.map(decorate);
  const bills = a.bills.map(decorate);
  const seenOnce = a.seenOnce.map((o) => ({ ...o, merchant: publicMerchant(o.merchant), action: byKey.get(o.id) || null }));
  const all = [...subscriptions, ...bills];

  const cancelled = all.filter((i) => i.action && i.action.decision === 'cancel');
  const saved = cancelled.filter((i) => i.verification && i.verification.state !== 'charged-after-cancel');
  const yearlyOf = (i) => cv(i.perYear || (i.cadence ? i.amount * i.cadence.perYear : 0), i.currency);
  const savedPerYear = round2(saved.reduce((n, i) => n + yearlyOf(i), 0));
  const savedSoFar = round2(saved.reduce((n, i) => {
    const days = Math.max(0, today - isoToDay(i.action.cancelledOn));
    const perDay = yearlyOf(i) / 365.25;
    return n + days * perDay;
  }, 0));

  const live = subscriptions.filter((s) => s.status === 'active' && !(s.verification && s.verification.state === 'confirmed'));
  const upcoming = [];
  for (const it of [...live, ...bills.filter((b) => b.status === 'active')]) {
    if (it.nextDay === null || it.nextDay === undefined) continue;
    const inDays = it.nextDay - today;
    if (inDays >= 0 && inDays <= 45) upcoming.push({ itemId: it.id, name: it.name, plan: it.plan ? it.plan.name : null, date: it.nextDate, inDays, amount: it.amount, currency: it.currency || cur, kind: it.kind, cancelling: !!(it.action && it.action.decision === 'cancel') });
  }
  const trialList = trials.map((t) => ({ ...t, daysLeft: isoToDay(t.endsOn) - today })).sort((x, y) => x.daysLeft - y.daysLeft);
  for (const t of trialList) if (t.daysLeft >= 0 && t.daysLeft <= 45) upcoming.push({ itemId: 'trial:' + t.id, name: t.name, plan: 'Free trial ends', date: t.endsOn, inDays: t.daysLeft, amount: t.price || 0, currency: normCurrency(t.currency) || cur, kind: 'trial', cancelling: false });
  upcoming.sort((x, y) => x.inDays - y.inDays);

  const attention = all.filter((i) => i.verification && i.verification.state === 'charged-after-cancel');
  const dismissedAlerts = new Set(actions.filter((x) => x.itemKey.startsWith('alert:') && x.dismissed).map((x) => x.itemKey.slice(6)));
  const alertKey = (al) => `${al.type}:${al.itemId || (al.itemIds || []).join(',')}`;
  const alerts = a.alerts.map((al) => ({ ...al, key: alertKey(al) })).filter((al) => !dismissedAlerts.has(al.key));
  for (const i of attention) {
    alerts.unshift({
      type: 'charged-after-cancel', key: 'cac:' + i.id, itemId: i.id, weight: 1e6,
      title: `${i.name} charged you after you cancelled`,
      body: `${i.verification.charges.length} charge${i.verification.charges.length > 1 ? 's' : ''} (${i.verification.charges.map((c) => c.date).join(', ')}) after you cancelled on ${i.action.cancelledOn}. Send the dispute letter: you have strong rights here.`,
      money: round2(cv(i.verification.amount, i.currency)),
    });
  }

  return {
    generatedAt: dayToISO(today),
    lastSyncedAt,
    // Totals, services and alert amounts are in `currency`; each item's own amounts are in item.currency.
    currency: cur,
    currencies: a.currencies || [],
    rates: { date: ratesDate, approximate: !rates },
    range: a.range,
    counts: a.counts,
    totals: {
      ...a.totals,
      saved: { perYear: savedPerYear, soFar: savedSoFar, count: saved.length },
      cancelling: cancelled.filter((i) => i.verification && i.verification.state === 'watching').length,
    },
    subscriptions,
    bills,
    seenOnce,
    services: a.services,
    fees: a.fees,
    feeTotal: a.feeTotal,
    alerts,
    upcoming,
    trials: trialList,
    // Statement-coverage warnings mean nothing to someone who only typed subscriptions in.
    warnings: a.counts.transactions ? a.warnings : [],
  };
}

/** Calendar events for the private ICS feed: renewals, trial ends, and cancellation checks. */
export function calendarEvents(insights) {
  const ev = [];
  for (const u of insights.upcoming) {
    const day = isoToDay(u.date);
    ev.push({
      uid: `${u.itemId}-${u.date}@pushback`,
      day,
      title: u.kind === 'trial' ? `Trial ends: ${u.name}` : `${u.name}${u.plan ? ' ' + u.plan : ''} renews (${formatMoney(u.amount, u.currency)})`,
      description: u.kind === 'trial' ? 'Cancel before today if you do not want to be charged.' : u.cancelling ? 'You cancelled this. Check that no charge arrives.' : 'Expected charge. Keep it or cancel before it renews.',
      alarmDaysBefore: u.kind === 'trial' || convert(u.amount, u.currency, 'USD') >= 50 ? 3 : 1,
    });
  }
  return ev;
}
