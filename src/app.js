import { parseStatement, parseTextStatement, parseOFX, mergeTransactions, dayToISO, toDay } from './statement.js';
import { analyze, chargesAfterCancel } from './detect.js';
import { cancelSearchUrl, MERCHANTS } from './merchants.js';
import { LETTERS, buildLetter, phoneScript } from './letters.js';
import { buildICS } from './ics.js';
import { BANKS } from './banks.js';
import { sampleCSV } from './sample.js';

// ---------------------------------------------------------------------------------------------
// State. Everything stays in this tab; "remember" keeps it in this browser's localStorage only.
// ---------------------------------------------------------------------------------------------
const STORE_KEY = 'pushback:v1';
const TODAY = Math.floor((Date.now() - new Date().getTimezoneOffset() * 60000) / 86400000);
const state = {
  txs: [], files: [], report: null, isSample: false,
  decisions: {}, logs: {}, dismissed: [], trials: [], profile: {}, currency: 'USD', remember: true,
  filter: 'active', sort: 'year', query: '', drawerId: null, letterKind: 'cancel', showHidden: false,
};
const itemsById = new Map();

function load() {
  try {
    const raw = localStorage.getItem(STORE_KEY);
    if (!raw) return;
    const s = JSON.parse(raw);
    Object.assign(state, {
      decisions: s.decisions || {}, logs: s.logs || {}, dismissed: s.dismissed || [], trials: s.trials || [],
      profile: s.profile || {}, currency: s.currency || 'USD', remember: s.remember !== false,
      txs: s.remember !== false && Array.isArray(s.txs) ? s.txs : [], files: s.files || [], isSample: !!s.isSample,
    });
  } catch { /* storage blocked or corrupt: start fresh */ }
}
function save() {
  try {
    const s = {
      decisions: state.decisions, logs: state.logs, dismissed: state.dismissed, trials: state.trials,
      profile: state.profile, currency: state.currency, remember: state.remember,
      txs: state.remember ? state.txs : [], files: state.remember ? state.files : [], isSample: state.isSample,
    };
    localStorage.setItem(STORE_KEY, JSON.stringify(s));
  } catch { /* private mode etc. */ }
}
function forgetEverything() {
  try { localStorage.removeItem(STORE_KEY); } catch { /* ignore */ }
  Object.assign(state, { txs: [], files: [], report: null, decisions: {}, logs: {}, dismissed: [], trials: [], profile: {}, isSample: false });
  showLanding();
  toast('Everything was cleared from this device.');
}

// ---------------------------------------------------------------------------------------------
// Formatting helpers
// ---------------------------------------------------------------------------------------------
const $ = (s, el = document) => el.querySelector(s);
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmtCache = {};
function money(n, { whole = false } = {}) {
  const key = state.currency + whole;
  if (!fmtCache[key]) fmtCache[key] = new Intl.NumberFormat(undefined, { style: 'currency', currency: state.currency, minimumFractionDigits: whole ? 0 : 2, maximumFractionDigits: whole ? 0 : 2 });
  return fmtCache[key].format(n || 0);
}
const isoToDay = (iso) => { const [y, m, d] = iso.split('-').map(Number); return toDay(y, m, d); };
function fmtDate(iso, opts = { month: 'short', day: 'numeric', year: 'numeric' }) {
  if (!iso) return '';
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString(undefined, { ...opts, timeZone: 'UTC' });
}
const shortDate = (iso) => fmtDate(iso, { month: 'short', day: 'numeric' });
function rel(day) {
  const d = day - TODAY;
  if (d === 0) return 'today';
  if (d === 1) return 'tomorrow';
  if (d === -1) return 'yesterday';
  if (d > 0) return d < 60 ? `in ${d} days` : `in ${Math.round(d / 30.4)} months`;
  return -d < 60 ? `${-d} days ago` : `${Math.round(-d / 30.4)} months ago`;
}
function hue(str) { let h = 0; for (const c of str) h = (h * 31 + c.charCodeAt(0)) % 360; return h; }
const CAT_HUE = { video: 350, music: 145, software: 210, ai: 265, news: 30, fitness: 175, food: 15, shopping: 45, gaming: 285, dating: 330, security: 195, telecom: 225, learning: 95, creator: 310, home: 120, store: 0, utilities: 60, insurance: 240, other: 220 };
const catDot = (cat) => `hsl(${CAT_HUE[cat] ?? hue(cat)} 70% 50%)`;

let toastTimer;
function toast(msg, { error = false, ms = 3200 } = {}) {
  const t = $('#toast');
  t.textContent = msg;
  t.classList.toggle('error', error);
  t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.hidden = true; }, ms);
}

function download(filename, text, type = 'text/plain') {
  const blob = new Blob([text], { type: type + ';charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = filename; a.rel = 'noopener';
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

async function copy(text, el) {
  try { await navigator.clipboard.writeText(text); toast('Copied.'); }
  catch {
    if (el && el.select) { el.focus(); el.select(); toast('Press Ctrl+C / ⌘C to copy the selected text.'); }
    else toast('Copy is blocked here. Select the text and copy it manually.', { error: true });
  }
}

// ---------------------------------------------------------------------------------------------
// Reading files
// ---------------------------------------------------------------------------------------------
async function readFiles(fileList) {
  const files = [...fileList];
  if (!files.length) return;
  const drop = $('#dropzone');
  drop?.classList.add('busy');
  const lists = [];
  const notes = [];
  for (const f of files) {
    try {
      const name = f.name || 'statement';
      if (/\.(xlsx?|numbers)$/i.test(name)) { notes.push(`${name}: Excel files can't be read directly. In Excel, use File → Save As → CSV, then drop the CSV here.`); continue; }
      let parsed;
      if (/\.pdf$/i.test(name) || f.type === 'application/pdf') {
        toast(`Reading ${name}…`, { ms: 20000 });
        const { pdfToText } = await import('./pdf.js');
        const buf = await f.arrayBuffer();
        let text;
        try { text = await pdfToText(buf); }
        catch (e) {
          if (e.code === 'password') {
            const pw = await askPassword(name);
            if (!pw) { notes.push(`${name}: skipped (password-protected).`); continue; }
            try { text = await pdfToText(buf, { password: pw }); }
            catch { notes.push(`${name}: wrong password, skipped.`); continue; }
          } else if (e.code === 'scanned') { notes.push(`${name}: this PDF is a scanned image with no text. Download a CSV from your bank instead.`); continue; }
          else { notes.push(`${name}: couldn't be opened as a PDF.`); continue; }
        }
        parsed = parseTextStatement(text);
      } else {
        const text = await f.text();
        parsed = /<OFX>|OFXHEADER/i.test(text.slice(0, 2000)) ? parseOFX(text) : parseStatement(text, name);
      }
      if (!parsed.transactions.length) { notes.push(`${name}: no transactions found. ${parsed.warnings[0] || ''}`); continue; }
      lists.push(parsed.transactions);
      state.files.push({ name, count: parsed.transactions.length });
      for (const w of parsed.warnings) notes.push(`${name}: ${w}`);
    } catch (err) {
      console.error(err);
      notes.push(`${f.name}: something went wrong reading this file.`);
    }
  }
  drop?.classList.remove('busy');
  if (!lists.length) { toast(notes[0] || 'No transactions found.', { error: true, ms: 7000 }); return; }
  if (state.isSample) { state.txs = []; state.files = state.files.filter((x) => !x.sample); state.isSample = false; }
  state.txs = mergeTransactions([state.txs, ...lists]);
  runAnalysis();
  if (notes.length) toast(notes.join(' '), { ms: 9000 });
}

function askPassword(name) {
  return new Promise((resolve) => {
    const dlg = $('#password-dialog');
    $('#pw-file').textContent = name;
    $('#pw-input').value = '';
    dlg.returnValue = '';
    dlg.showModal();
    dlg.addEventListener('close', () => resolve(dlg.returnValue === 'ok' ? $('#pw-input').value : null), { once: true });
  });
}

function loadSample() {
  state.txs = [];
  state.files = [];
  const csv = sampleCSV(TODAY);
  const parsed = parseStatement(csv, 'sample.csv');
  state.txs = parsed.transactions;
  state.files = [{ name: 'Sample card statement (made up)', count: parsed.transactions.length, sample: true }];
  state.isSample = true;
  runAnalysis();
}

// ---------------------------------------------------------------------------------------------
// Analysis + render
// ---------------------------------------------------------------------------------------------
function runAnalysis() {
  state.report = analyze(state.txs, { today: TODAY });
  itemsById.clear();
  for (const s of [...state.report.subscriptions, ...state.report.bills]) itemsById.set(s.id, s);
  save();
  showResults();
}

function showLanding() {
  $('#landing').hidden = false;
  $('#results').hidden = true;
  $('#new-analysis').hidden = true;
  closeDrawer();
  window.scrollTo({ top: 0 });
}

function showResults() {
  $('#landing').hidden = true;
  $('#results').hidden = false;
  $('#new-analysis').hidden = false;
  renderResults();
  window.scrollTo({ top: 0 });
  $('#main').focus({ preventScroll: true });
}

const isCancelled = (id) => !!state.logs[id] || state.decisions[id] === 'cancel';

function savings() {
  let perYear = 0, count = 0;
  for (const [id, it] of itemsById) {
    if (it.status !== 'active') continue;
    if (isCancelled(id)) { perYear += it.perYear || 0; count++; }
  }
  return { perYear, count };
}

function afterCancelCharges(item) {
  const log = state.logs[item.id];
  return log && log.date ? chargesAfterCancel(item, isoToDay(log.date)) : [];
}

function renderResults() {
  const r = state.report;
  const root = $('#results');
  if (!r) return;
  const sv = savings();
  const subs = r.subscriptions.filter((s) => !state.dismissed.includes(s.id));
  const hiddenCount = r.subscriptions.length - subs.length;
  const afterCancel = [...itemsById.values()].filter((it) => afterCancelCharges(it).length);
  const counts = {
    active: subs.filter((s) => s.status === 'active').length,
    stopped: subs.filter((s) => s.status === 'stopped').length,
    cancel: subs.filter((s) => isCancelled(s.id)).length,
    all: subs.length,
  };
  root.innerHTML = `
  <div class="wrap results">
    ${state.isSample ? `<div class="warnbar" role="note"><span>This is a made-up sample statement so you can see how Pushback works. <button class="linkish" data-action="choose-files">Use your own statement</button>.</span></div>` : ''}
    <section class="summary" aria-label="Summary">
      <div class="summary-main">
        <div>
          <div class="label">You pay for ${r.totals.activeCount} active subscription${r.totals.activeCount === 1 ? '' : 's'}</div>
          <div class="big-number">${money(r.totals.perYear, { whole: true })}<small>a year</small></div>
          <div class="summary-meta"><span>${money(r.totals.perMonth)} a month</span><span>${fmtDate(r.range.start)} – ${fmtDate(r.range.end)}</span><span>${r.counts.transactions.toLocaleString()} transactions · ${state.files.length} file${state.files.length === 1 ? '' : 's'}</span></div>
        </div>
        <div class="summary-actions">
          <button class="btn small" data-action="choose-files">Add statements</button>
          <button class="btn small" data-action="export-csv">Export CSV</button>
          <button class="btn small" data-action="export-ics">Renewals to calendar</button>
        </div>
      </div>
      <div class="summary-side">
        <div class="stat save wide"><span class="k">Saved by cancelling</span><span class="v num">${money(sv.perYear, { whole: true })}<span class="s"> /yr</span></span><span class="s">${sv.count ? `${sv.count} marked or logged as cancelled` : 'Mark subscriptions "Cancel" to add them up'}</span></div>
        <div class="stat"><span class="k">Bills</span><span class="v num">${money(r.totals.billsPerYear, { whole: true })}</span><span class="s">a year · ${r.bills.length} recurring</span></div>
        <div class="stat"><span class="k">Fees</span><span class="v num">${money(r.feeTotal, { whole: true })}</span><span class="s">${r.fees.length} in this period</span></div>
      </div>
    </section>
    ${r.warnings.map((w) => `<div class="warnbar" role="note">${esc(w)}</div>`).join('')}

    ${renderAlerts(r, afterCancel)}

    <div class="layout">
      <div style="display:grid;gap:28px;min-width:0">
        <section aria-labelledby="subs-title">
          <div class="section-head"><h2 id="subs-title">Subscriptions</h2><p>Tap one for cancel steps, proof log and letters.</p></div>
          <div class="toolbar">
            <div class="chips" role="group" aria-label="Filter subscriptions">
              ${[['active', 'Active'], ['cancel', 'To cancel'], ['stopped', 'Stopped'], ['all', 'All']].map(([k, l]) => `<button class="chip" aria-pressed="${state.filter === k}" data-action="filter" data-v="${k}">${l}<span class="count">${counts[k]}</span></button>`).join('')}
            </div>
            <label class="sr-only" for="sort-sel">Sort</label>
            <select id="sort-sel" data-action="sort">
              <option value="year" ${state.sort === 'year' ? 'selected' : ''}>Highest yearly cost</option>
              <option value="next" ${state.sort === 'next' ? 'selected' : ''}>Next charge</option>
              <option value="name" ${state.sort === 'name' ? 'selected' : ''}>Name</option>
            </select>
          </div>
          ${renderList(subs)}
          ${hiddenCount ? `<p class="fine" style="margin-top:8px">${hiddenCount} hidden as "not a subscription". <button class="linkish" data-action="unhide-all">Show them again</button></p>` : ''}
        </section>
        ${renderOnce(r)}
        ${renderBills(r)}
        ${renderFees(r)}
      </div>
      <aside class="side" aria-label="Upcoming and trials">
        ${renderUpcoming(r)}
        ${renderTrials()}
        ${renderSettings()}
      </aside>
    </div>
  </div>`;
}

const ICONS = {
  hike: '<path d="M2 12 6 8l3 3 5-6" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/><path d="M10 5h4v4" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>',
  duplicate: '<rect x="2" y="4" width="8" height="10" rx="1.5" fill="none" stroke="currentColor" stroke-width="1.6"/><path d="M6 2h7a1 1 0 0 1 1 1v9" fill="none" stroke="currentColor" stroke-width="1.6"/>',
  trial: '<circle cx="8" cy="8" r="6" fill="none" stroke="currentColor" stroke-width="1.6"/><path d="M8 4.5V8l2.5 1.5" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/>',
  renewal: '<rect x="2" y="3" width="12" height="11" rx="2" fill="none" stroke="currentColor" stroke-width="1.6"/><path d="M2 7h12M5 1.5v3M11 1.5v3" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/>',
  overlap: '<circle cx="6" cy="8" r="4" fill="none" stroke="currentColor" stroke-width="1.6"/><circle cx="10" cy="8" r="4" fill="none" stroke="currentColor" stroke-width="1.6"/>',
  small: '<path d="M3 13h2V9H3zM7 13h2V6H7zM11 13h2V3h-2z" fill="currentColor"/>',
  fees: '<path d="M8 1.5v13M11 4.5H6.5a2 2 0 0 0 0 4h3a2 2 0 0 1 0 4H5" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/>',
  once: '<circle cx="8" cy="8" r="6" fill="none" stroke="currentColor" stroke-width="1.6"/><path d="M8 5v3.5M8 11h.01" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/>',
  chargedafter: '<path d="M8 1.5 15 14H1z" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/><path d="M8 6v4M8 12h.01" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/>',
};

function renderAlerts(r, afterCancel) {
  const list = [
    ...afterCancel.map((it) => {
      const bad = afterCancelCharges(it);
      return { type: 'chargedafter', itemId: it.id, title: `${it.name} charged you after you cancelled`, body: `${bad.length} charge${bad.length > 1 ? 's' : ''} after ${fmtDate(state.logs[it.id].date)}. Open it for a ready-to-send dispute letter.`, money: bad.reduce((s, c) => s + c.amount, 0) };
    }),
    ...r.alerts,
  ];
  if (!list.length) return `<section><div class="section-head"><h2>Look at these first</h2></div><p class="muted">Nothing unusual: no price hikes, double charges or surprise renewals found.</p></section>`;
  return `<section aria-labelledby="alerts-title">
    <div class="section-head"><h2 id="alerts-title">Look at these first</h2><p>${list.length} thing${list.length > 1 ? 's' : ''} worth money, biggest first</p></div>
    <div class="alerts">${list.slice(0, state.allAlerts ? 99 : 6).map((a) => `
      <button class="alert ${a.type}" ${a.itemId ? `data-action="open" data-id="${esc(a.itemId)}"` : a.type === 'fees' ? 'data-action="goto" data-target="fees-title"' : a.type === 'once' ? 'data-action="goto" data-target="once-title"' : 'data-action="goto" data-target="subs-title"'}>
        <span class="ico"><svg viewBox="0 0 16 16" aria-hidden="true">${ICONS[a.type] || ICONS.once}</svg></span>
        <b>${esc(a.title)}</b>
        ${a.money ? `<span class="money">${a.type === 'hike' || a.type === 'overlap' || a.type === 'small' ? '' : ''}${money(a.money)}${a.type === 'hike' || a.type === 'overlap' || a.type === 'small' || a.type === 'trial' ? '/yr' : ''}</span>` : '<span></span>'}
        <p>${esc(a.body).replace(/d{4}-d{2}-d{2}/g, (iso) => esc(fmtDate(iso)))}</p>
      </button>`).join('')}
    </div>
    ${list.length > 6 ? `<button class="btn small more-btn" data-action="toggle-alerts">${state.allAlerts ? 'Show fewer' : `Show all ${list.length}`}</button>` : ''}
  </section>`;
}

function sortItems(list) {
  const s = [...list];
  if (state.sort === 'name') s.sort((a, b) => a.name.localeCompare(b.name));
  else if (state.sort === 'next') s.sort((a, b) => (a.nextDay ?? 1e9) - (b.nextDay ?? 1e9));
  else s.sort((a, b) => (b.status === 'active') - (a.status === 'active') || (b.perYear || 0) - (a.perYear || 0));
  return s;
}

function rowTags(it) {
  const tags = [];
  const bad = afterCancelCharges(it);
  if (bad.length) tags.push('<span class="tag leak">charged after cancel</span>');
  else if (state.logs[it.id]) tags.push(`<span class="tag save">cancelled ${esc(shortDate(state.logs[it.id].date))}</span>`);
  if (it.duplicates.length) tags.push('<span class="tag leak">double charge</span>');
  if (it.hikes.length) { const h = it.hikes[it.hikes.length - 1]; tags.push(`<span class="tag leak">+${Math.round(((h.to - h.from) / h.from) * 100)}%</span>`); }
  if (it.trial) tags.push('<span class="tag warn">was a trial</span>');
  if (it.status === 'stopped') tags.push('<span class="tag">stopped</span>');
  if (it.confidence === 'low') tags.push('<span class="tag">possible</span>');
  if (it.via) tags.push(`<span class="tag">via ${esc(it.via)}</span>`);
  if (it.merchant && it.status === 'active' && !state.logs[it.id]) tags.push(`<span class="tag ${it.merchant.diff}">${it.merchant.diff} to cancel</span>`);
  return tags.join('');
}

function renderList(subs) {
  let list = subs;
  if (state.filter === 'active') list = subs.filter((s) => s.status === 'active');
  if (state.filter === 'stopped') list = subs.filter((s) => s.status === 'stopped');
  if (state.filter === 'cancel') list = subs.filter((s) => isCancelled(s.id));
  list = sortItems(list);
  if (!list.length) {
    const msg = state.filter === 'cancel' ? 'Nothing marked yet. Press "Cancel" on a subscription you want gone.' : state.filter === 'stopped' ? 'No subscriptions that stopped charging.' : 'No subscriptions found in this statement. Try adding more months.';
    return `<div class="list"><div class="empty">${msg}</div></div>`;
  }
  return `<div class="list" role="list">${list.map((it) => {
    const d = state.decisions[it.id];
    const cut = isCancelled(it.id);
    return `<div class="row ${cut ? 'cancel' : ''} ${it.status}" role="listitem" data-action="open" data-id="${esc(it.id)}" tabindex="0" aria-label="${esc(it.name)}, ${money(it.amount)} ${it.cadence ? it.cadence.label.toLowerCase() : ''}">
      <span class="avatar" aria-hidden="true">${esc(it.name.replace(/^the /i, '').charAt(0).toUpperCase())}<i style="background:${catDot(it.category)}"></i></span>
      <span class="row-main"><span class="row-name">${esc(it.name)}</span><span class="row-desc">${esc(it.sample)}</span><span class="tags">${rowTags(it)}</span></span>
      <span class="row-amt"><span class="a">${money(it.amount)}<span class="y">${it.cadence ? esc(it.cadence.short) : ''}</span></span><span class="y">${it.perYear ? money(it.perYear, { whole: true }) + '/yr' : ''}</span></span>
      <span class="row-next">${it.status === 'active' && it.nextDate ? `<span>Next</span><b>${esc(shortDate(it.nextDate))}</b><span>${rel(it.nextDay)}</span>` : `<span>Last</span><b>${esc(shortDate(it.lastDate))}</b>`}</span>
      <span class="seg" role="group" aria-label="Decision for ${esc(it.name)}">
        <button class="keep" data-action="decide" data-id="${esc(it.id)}" data-v="keep" aria-pressed="${d === 'keep'}">Keep</button>
        <button class="cut" data-action="decide" data-id="${esc(it.id)}" data-v="cancel" aria-pressed="${cut}">Cancel</button>
      </span>
    </div>`;
  }).join('')}</div>`;
}

function renderOnce(r) {
  if (!r.seenOnce.length) return '';
  return `<section aria-labelledby="once-title">
    <div class="section-head"><h2 id="once-title">Charged once, worth a look</h2><p>Known subscription services charged a single time. Often a yearly plan, or a trial that just converted.</p></div>
    <div class="panel"><div class="subrows">${r.seenOnce.map((o) => `
      <div class="mini-row clickable" data-action="open-once" data-id="${esc(o.id)}">
        <span><span class="name"><b>${esc(o.name)}</b></span><br><span class="when">${esc(fmtDate(o.date))} · ${esc(o.sample)}</span></span>
        <span class="amt">${money(o.amount)}</span>
      </div>`).join('')}</div></div>
  </section>`;
}

function renderBills(r) {
  if (!r.bills.length) return '';
  return `<section aria-labelledby="bills-title">
    <div class="section-head"><h2 id="bills-title">Bills</h2><p>Recurring and necessary, but often negotiable. Internet, phone and insurance prices creep up every year.</p></div>
    <div class="list">${sortItems(r.bills).map((it) => `
      <div class="row ${it.status}" data-action="open" data-id="${esc(it.id)}" tabindex="0">
        <span class="avatar" aria-hidden="true">${esc(it.name.charAt(0))}<i style="background:${catDot(it.category)}"></i></span>
        <span class="row-main"><span class="row-name">${esc(it.name)}</span><span class="row-desc">${esc(it.sample)}</span><span class="tags">${it.hikes.length ? `<span class="tag leak">up ${money(it.hikes[it.hikes.length - 1].to - it.hikes[it.hikes.length - 1].from)}/mo</span>` : ''}${it.variable ? '<span class="tag">varies</span>' : ''}${it.status === 'stopped' ? '<span class="tag">stopped</span>' : ''}</span></span>
        <span class="row-amt"><span class="a">${money(it.amount)}</span><span class="y">${money(it.perYear, { whole: true })}/yr</span></span>
        <span class="row-next">${it.nextDate ? `<span>Next</span><b>${esc(shortDate(it.nextDate))}</b>` : ''}</span>
        <span></span>
      </div>`).join('')}</div>
  </section>`;
}

function renderFees(r) {
  if (!r.fees.length) return '';
  const byType = {};
  for (const f of r.fees) (byType[f.type] = byType[f.type] || { name: f.name, tip: f.tip, items: [] }).items.push(f);
  return `<section aria-labelledby="fees-title">
    <div class="section-head"><h2 id="fees-title">Fees you can ask to get back</h2><p>${money(r.feeTotal)} in this period. A one-time courtesy refund is often granted just for asking.</p></div>
    <div class="panel"><div class="subrows">${Object.entries(byType).map(([type, g]) => {
      const sum = g.items.reduce((s, f) => s + f.amount, 0);
      const last = g.items[g.items.length - 1];
      return `<div class="mini-row feerow">
        <span><b>${esc(g.name)}</b> <span class="when">× ${g.items.length} · last ${esc(shortDate(last.date))}</span></span>
        <span class="amt">${money(sum)}</span>
        <p>${esc(g.tip)}</p>
        <p><button class="linkish" data-action="copy-script" data-type="${esc(type)}">Copy what to say on the phone</button></p>
      </div>`;
    }).join('')}</div></div>
  </section>`;
}

function renderUpcoming(r) {
  const horizon = TODAY + 45;
  const ups = [...r.subscriptions, ...r.bills]
    .filter((s) => s.status === 'active' && s.nextDay !== null && s.nextDay <= horizon && !state.dismissed.includes(s.id))
    .sort((a, b) => a.nextDay - b.nextDay);
  const trials = state.trials.filter((t) => isoToDay(t.end) >= TODAY && isoToDay(t.end) <= horizon);
  const rows = [
    ...ups.map((s) => ({ day: s.nextDay, html: `<div class="mini-row clickable ${isCancelled(s.id) ? 'cut' : ''}" data-action="open" data-id="${esc(s.id)}"><span><span class="name"><b>${esc(s.name)}</b></span><br><span class="when">${esc(shortDate(s.nextDate))} · ${rel(s.nextDay)}</span></span><span class="amt">${money(s.amount)}</span></div>` })),
    ...trials.map((t) => ({ day: isoToDay(t.end), html: `<div class="mini-row"><span><span class="name"><b>${esc(t.name)}</b> <span class="tag warn">trial ends</span></span><br><span class="when">${esc(shortDate(t.end))} · ${rel(isoToDay(t.end))}</span></span><span class="amt">${t.price ? money(+t.price) : ''}</span></div>` })),
  ].sort((a, b) => a.day - b.day);
  const total = ups.filter((s) => !isCancelled(s.id)).reduce((a, s) => a + s.amount, 0);
  return `<section class="panel" aria-labelledby="up-title">
    <h3 id="up-title">Coming up · next 45 days</h3>
    ${rows.length ? `<div class="subrows">${rows.slice(0, state.allUpcoming ? 99 : 8).map((x) => x.html).join('')}</div>${rows.length > 8 ? `<button class="linkish" data-action="toggle-upcoming">${state.allUpcoming ? 'Show fewer' : `Show all ${rows.length}`}</button>` : ''}<p class="fine">Expected ${money(total)} from subscriptions and bills you're keeping. Dates are estimated from past charges.</p>` : '<p class="muted">No charges expected in the next 45 days.</p>'}
  </section>`;
}

function renderTrials() {
  const list = [...state.trials].sort((a, b) => a.end.localeCompare(b.end));
  return `<section class="panel" aria-labelledby="trials-title">
    <h3 id="trials-title">Free trials you're in</h3>
    <p class="fine">Trials don't show on statements until they charge you. Add one and get a calendar reminder 2 days before it converts.</p>
    ${list.length ? `<div class="subrows">${list.map((t, i) => `<div class="mini-row"><span><b>${esc(t.name)}</b><br><span class="when">ends ${esc(fmtDate(t.end))} · ${rel(isoToDay(t.end))}</span></span><span style="display:flex;gap:6px;align-items:center"><button class="btn small" data-action="trial-ics" data-i="${i}">Reminder</button><button class="btn small ghost" data-action="trial-del" data-i="${i}" aria-label="Remove ${esc(t.name)}">✕</button></span></div>`).join('')}</div>` : ''}
    <form class="trial-form" id="trial-form">
      <label>Service<input type="text" id="trial-name" required placeholder="e.g. Paramount+" autocomplete="off"></label>
      <label>Trial ends<input type="date" id="trial-end" required value="${dayToISO(TODAY + 7)}"></label>
      <label>Then costs<input type="number" id="trial-price" min="0" step="0.01" placeholder="9.99" inputmode="decimal"></label>
      <button class="btn" type="submit">Add trial</button>
    </form>
  </section>`;
}

function renderSettings() {
  return `<section class="panel" aria-labelledby="set-title">
    <h3 id="set-title">This device</h3>
    <label style="display:flex;gap:8px;align-items:center;font-weight:600;color:var(--ink)"><input type="checkbox" id="remember" ${state.remember ? 'checked' : ''}> Remember this analysis in this browser</label>
    <label>Currency<select id="currency">${['USD', 'CAD', 'EUR', 'GBP', 'AUD', 'INR', 'NZD', 'SGD', 'JPY'].map((c) => `<option ${c === state.currency ? 'selected' : ''}>${c}</option>`).join('')}</select></label>
    <p class="fine">Files read: ${state.files.map((f) => esc(f.name)).join(', ') || 'none'}.</p>
    <button class="btn small danger" data-action="forget">Forget everything on this device</button>
  </section>`;
}

// ---------------------------------------------------------------------------------------------
// Drawer: one subscription in detail
// ---------------------------------------------------------------------------------------------
let lastFocus = null;
function openDrawer(id) {
  const it = itemsById.get(id);
  if (!it) return;
  state.drawerId = id;
  const bad = afterCancelCharges(it);
  state.letterKind = bad.length ? (state.profile.cardType === 'debit' ? 'stop' : 'dispute') : it.duplicates.length ? 'dispute' : 'cancel';
  lastFocus = document.activeElement;
  renderDrawer();
  $('#drawer').hidden = false;
  document.body.style.overflow = 'hidden';
  $('.drawer-panel').focus();
}
function closeDrawer() {
  if ($('#drawer').hidden) return;
  $('#drawer').hidden = true;
  document.body.style.overflow = '';
  state.drawerId = null;
  if (lastFocus && document.contains(lastFocus)) lastFocus.focus();
}

function chartSVG(it) {
  const ch = it.charges;
  const W = 560, H = 120, pad = { l: 34, r: 8, t: 10, b: 20 };
  const max = Math.max(...ch.map((c) => c.amount), ...it.duplicates.map((d) => d.amount)) * 1.12 || 1;
  const d0 = ch[0].day, d1 = Math.max(ch[ch.length - 1].day, d0 + 1);
  const x = (d) => pad.l + ((d - d0) / (d1 - d0)) * (W - pad.l - pad.r);
  const y = (v) => H - pad.b - (v / max) * (H - pad.t - pad.b);
  const bw = Math.max(3, Math.min(14, (W - pad.l - pad.r) / (ch.length * 1.8)));
  const hikeDays = new Set(it.hikes.map((h) => h.day));
  const bars = ch.map((c) => `<rect x="${(x(c.day) - bw / 2).toFixed(1)}" y="${y(c.amount).toFixed(1)}" width="${bw.toFixed(1)}" height="${(H - pad.b - y(c.amount)).toFixed(1)}" rx="2" fill="${hikeDays.has(c.day) ? 'var(--leak)' : 'var(--accent)'}"><title>${shortDate(c.date)}: ${money(c.amount)}</title></rect>`).join('');
  const dups = it.duplicates.map((c) => `<rect x="${(x(c.day) + bw / 2 + 1).toFixed(1)}" y="${y(c.amount).toFixed(1)}" width="${bw.toFixed(1)}" height="${(H - pad.b - y(c.amount)).toFixed(1)}" rx="2" fill="var(--leak)" opacity=".85"><title>Duplicate ${shortDate(c.date)}: ${money(c.amount)}</title></rect>`).join('');
  const top = max / 1.12;
  return `<svg class="chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="Charges over time, from ${money(ch[0].amount)} to ${money(it.amount)}">
    <line x1="${pad.l}" x2="${W - pad.r}" y1="${y(top).toFixed(1)}" y2="${y(top).toFixed(1)}" stroke="var(--line)" stroke-dasharray="3 3"/>
    <line x1="${pad.l}" x2="${W - pad.r}" y1="${H - pad.b}" y2="${H - pad.b}" stroke="var(--line)"/>
    <text x="${pad.l - 4}" y="${(y(top) + 3).toFixed(1)}" text-anchor="end">${Math.round(top)}</text>
    <text x="${pad.l - 4}" y="${H - pad.b + 3}" text-anchor="end">0</text>
    ${bars}${dups}
    <text x="${pad.l}" y="${H - 5}">${esc(shortDate(ch[0].date))}</text>
    <text x="${W - pad.r}" y="${H - 5}" text-anchor="end">${esc(shortDate(ch[ch.length - 1].date))}</text>
  </svg>`;
}

function renderDrawer() {
  const it = itemsById.get(state.drawerId);
  if (!it) return;
  const m = it.merchant;
  const log = state.logs[it.id];
  const bad = afterCancelCharges(it);
  const url = m && m.url ? m.url : cancelSearchUrl(it.name.replace(/ · .*$/, ''));
  const isBill = it.kind === 'bill';
  const viaNote = it.via === 'PayPal' ? 'This is billed through PayPal. Cancel with the company, and also cancel the automatic payment in PayPal (Settings → Payments → Manage automatic payments).' : null;
  const profile = state.profile;
  const letter = buildLetter(state.letterKind, { item: it, profile, log: log || {}, todayISO: dayToISO(TODAY), badCharges: bad.length ? bad : it.duplicates.length ? it.duplicates.map((d) => ({ ...d, desc: it.sample })) : null });
  const hike = it.hikes[it.hikes.length - 1];

  $('#drawer-body').innerHTML = `
  <div class="d-head">
    <span class="avatar" aria-hidden="true">${esc(it.name.replace(/^the /i, '').charAt(0).toUpperCase())}<i style="background:${catDot(it.category)}"></i></span>
    <div style="min-width:0"><h2 id="drawer-title">${esc(it.name)}</h2><div class="sub">${esc(it.categoryLabel)} · ${it.cadence ? esc(it.cadence.label) : ''} · <span class="num">${esc(it.sample)}</span></div></div>
    <button class="icon-btn" data-action="close-drawer" aria-label="Close"><svg viewBox="0 0 20 20" aria-hidden="true"><path d="M5 5l10 10M15 5 5 15" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg></button>
  </div>
  <div class="d-body">
    ${bad.length ? `<div class="callout leak"><b>Charged ${bad.length} time${bad.length > 1 ? 's' : ''} after you cancelled on ${esc(fmtDate(log.date))}</b><span>${bad.map((c) => `${shortDate(c.date)}: ${money(c.amount)}`).join(' · ')}. Use the dispute or stop-payment letter below.</span></div>` : ''}
    <div class="d-stats">
      <div class="stat"><span class="k">${it.status === 'active' ? 'Costs you' : 'Was'}</span><span class="v num">${money(it.amount)}</span><span class="s">${it.cadence ? esc(it.cadence.label.toLowerCase()) : ''}</span></div>
      <div class="stat"><span class="k">Per year</span><span class="v num">${money(it.perYear, { whole: true })}</span><span class="s">${it.status === 'active' ? 'at today\'s price' : 'stopped'}</span></div>
      <div class="stat"><span class="k">Paid in total</span><span class="v num">${money(it.total, { whole: true })}</span><span class="s">${it.count + it.duplicates.length} charges since ${esc(shortDate(it.firstDate))}</span></div>
    </div>
    ${chartSVG(it)}
    ${hike ? `<div class="callout leak"><b>Price went up ${money(hike.from)} → ${money(hike.to)} on ${esc(fmtDate(hike.date))}</b><span>That's ${money((hike.to - hike.from) * (it.cadence?.perYear || 12))} more a year. <button class="linkish" data-action="copy-hike">Copy a script to ask for the old price</button></span></div>` : ''}
    ${it.trial ? `<div class="callout warn"><b>Started as a ${money(it.trial.from)} trial</b><span>Full price since ${esc(fmtDate(it.trial.date))}. If you didn't mean to keep it, many services refund the first full charge when asked soon after.</span></div>` : ''}
    ${it.duplicates.length ? `<div class="callout leak"><b>Charged twice</b><span>Extra charge${it.duplicates.length > 1 ? 's' : ''} on ${it.duplicates.map((d) => esc(fmtDate(d.date))).join(', ')}. Ask ${esc(it.name)} for a refund first; if they refuse, dispute it with your card issuer (letter below).</span></div>` : ''}
    ${it.status === 'active' && it.nextDate ? `<div class="callout info"><b>Next charge around ${esc(fmtDate(it.nextDate))} (${rel(it.nextDay)})</b><span>${isBill ? 'Estimated from your past bills.' : 'Cancel at least a day or two before to avoid another charge.'} <button class="linkish" data-action="item-ics">Add a reminder to my calendar</button></span></div>` : ''}

    ${isBill ? `
    <section class="panel"><h3>Lower this bill</h3>
      <ul class="steps">
        <li>Check what new customers pay. The gap is your bargaining room.</li>
        <li>Call and say: "I'm comparing prices and thinking of switching. What can you do to lower my bill?" If they offer nothing, ask for the retention or loyalty department.</li>
        <li>For insurance, get 2 quotes online first. Rates often rise at renewal even with no claims.</li>
      </ul>
    </section>` : `
    <section class="panel" aria-labelledby="how-title">
      <div style="display:flex;justify-content:space-between;gap:8px;align-items:center;flex-wrap:wrap"><h3 id="how-title">How to cancel</h3>${m ? `<span class="tag ${m.diff}">${m.diff === 'easy' ? 'Easy · online' : m.diff === 'medium' ? 'Medium · a few hoops' : 'Hard · expect resistance'}</span>` : ''}</div>
      ${viaNote ? `<div class="callout info">${esc(viaNote)}</div>` : ''}
      ${m ? `<ol class="steps">${m.steps.map((s) => `<li>${esc(s)}</li>`).join('')}</ol>${m.note ? `<div class="callout warn">${esc(m.note)}</div>` : ''}` : `<p class="muted">We don't have steps for this one yet. Check your email for the signup receipt (search the name on your statement), sign in to the account and look for Billing, Subscription or Membership. If it was bought in a phone app, cancel in Apple or Google Play subscriptions.</p>`}
      <div class="btn-row">
        <a class="btn primary" href="${esc(url)}" target="_blank" rel="noopener noreferrer">${m && m.url ? 'Open the cancel page' : 'Find the official cancel page'}</a>
        ${it.merchant && it.merchant.id !== 'apple' ? '<a class="btn" href="https://apps.apple.com/account/subscriptions" target="_blank" rel="noopener noreferrer">Apple subscriptions</a><a class="btn" href="https://play.google.com/store/account/subscriptions" target="_blank" rel="noopener noreferrer">Google Play</a>' : ''}
      </div>
    </section>

    <section class="panel" aria-labelledby="proof-h">
      <h3 id="proof-h">Proof of cancellation</h3>
      ${log ? `<div class="callout save"><b>Cancelled on ${esc(fmtDate(log.date))}${log.method ? ' · ' + esc(log.method) : ''}</b><span>${log.confirmation ? 'Confirmation: <span class="num">' + esc(log.confirmation) + '</span>. ' : ''}${esc(log.notes || '')}</span></div>` : '<p class="fine">Disputes are usually lost because people can\'t prove when they cancelled. Log it now while it\'s in front of you.</p>'}
      <form id="log-form" class="form-grid">
        <label>Date cancelled<input type="date" id="log-date" value="${esc(log?.date || dayToISO(TODAY))}" max="${dayToISO(TODAY + 1)}" required></label>
        <label>How<select id="log-method">${['Online', 'In the app', 'Apple / Google', 'Chat', 'Phone', 'Email', 'Certified mail', 'In person'].map((x) => `<option ${log?.method === x ? 'selected' : ''}>${x}</option>`).join('')}</select></label>
        <label class="full">Confirmation number or agent name<input type="text" id="log-conf" value="${esc(log?.confirmation || '')}" autocomplete="off" placeholder="e.g. CX-4821-993 / Agent: Dana"></label>
        <label class="full">Notes<input type="text" id="log-notes" value="${esc(log?.notes || '')}" autocomplete="off" placeholder="Screenshot saved to Photos, confirmation email from support@…"></label>
        <div class="btn-row full"><button class="btn primary" type="submit">${log ? 'Update log' : 'Log cancellation'}</button>${log ? '<button class="btn ghost" type="button" data-action="log-del">Remove log</button><button class="btn" type="button" data-action="check-ics">Remind me to check the next statement</button>' : ''}</div>
      </form>
      <details class="more"><summary>What counts as good proof</summary>
        <ul class="steps" style="margin-top:8px">
          <li>A screenshot of the final "cancelled" page, with the date visible.</li>
          <li>The cancellation email. Search your inbox for "cancel" and the company name.</li>
          <li>For phone or chat: date, time, agent name and a reference number. Ask for an email confirmation.</li>
          <li>For mail: the certified mail receipt.</li>
        </ul>
      </details>
    </section>`}

    <section class="panel" aria-labelledby="letters-h">
      <h3 id="letters-h">If they won't let you go</h3>
      <div class="tabs" role="tablist">${LETTERS.map((l) => `<button role="tab" aria-selected="${state.letterKind === l.id}" data-action="letter" data-v="${l.id}">${esc(l.title)}</button>`).join('')}</div>
      <p class="fine"><b>${esc(LETTERS.find((l) => l.id === state.letterKind).to)}.</b> ${esc(LETTERS.find((l) => l.id === state.letterKind).when)}</p>
      ${letter.deadline ? `<div class="callout warn">${esc(letter.deadline)}</div>` : ''}
      <div class="form-grid">
        <label>Your name<input type="text" id="pf-name" value="${esc(profile.name || '')}" autocomplete="name"></label>
        <label>Account email<input type="email" id="pf-email" value="${esc(profile.email || '')}" autocomplete="email"></label>
        <label>Card last 4<input type="text" id="pf-last4" value="${esc(profile.last4 || '')}" inputmode="numeric" maxlength="4" pattern="\\d{4}" autocomplete="off"></label>
        <label>Paid with<select id="pf-cardtype"><option value="credit" ${profile.cardType !== 'debit' ? 'selected' : ''}>Credit card</option><option value="debit" ${profile.cardType === 'debit' ? 'selected' : ''}>Debit card / bank</option></select></label>
      </div>
      <label>Subject<input type="text" id="letter-subject" value="${esc(letter.subject)}"></label>
      <label>Letter (edit freely)<textarea class="letter" id="letter-body" rows="16">${esc(letter.body)}</textarea></label>
      <div class="btn-row">
        <button class="btn primary" data-action="copy-letter">Copy letter</button>
        <button class="btn" data-action="download-letter">Download .txt</button>
        <a class="btn ghost" href="mailto:?subject=${encodeURIComponent(letter.subject)}&body=${encodeURIComponent(letter.body)}">Open in email app</a>
      </div>
      <p class="fine">Your name and email stay on this device. Templates cite US federal law and aren't legal advice. Outside the US, your card network's chargeback rules still apply.</p>
    </section>

    <details class="more"><summary>All ${it.count + it.duplicates.length} charges</summary>
      <div class="table-wrap"><table class="history"><tbody>
        ${[...it.charges.map((c) => ({ ...c, dup: false })), ...it.duplicates.map((d) => ({ ...d, desc: it.sample, dup: true }))].sort((a, b) => b.day - a.day).map((c) => `<tr class="${c.dup || bad.some((b) => b.day === c.day) ? 'bad' : ''}"><td>${esc(fmtDate(c.date))}${c.dup ? ' · duplicate' : ''}</td><td>${money(c.amount)}</td></tr>`).join('')}
      </tbody></table></div>
    </details>
    <div class="btn-row"><button class="btn ghost small" data-action="dismiss">Not a subscription, hide it</button></div>
  </div>`;
}

function openOnce(id) {
  const o = state.report.seenOnce.find((x) => x.id === id);
  if (!o) return;
  // Represent it like a regular item so the drawer can show steps and letters.
  const day = o.day;
  const fake = {
    id: o.id, name: o.name, merchant: o.merchant, via: o.via, category: o.category, categoryLabel: o.categoryLabel, kind: 'subscription',
    cadence: o.likelyAnnual ? { id: 'annual', label: 'Possibly yearly', short: '/yr?', days: 365.25, perYear: 1 } : null,
    charges: [{ day, date: o.date, amount: o.amount, desc: o.sample }], count: 1, amount: o.amount, perYear: o.likelyAnnual ? o.amount : null,
    total: o.amount, firstDate: o.date, lastDate: o.date, lastDay: day, nextDay: o.likelyAnnual ? day + 365 : null, nextDate: o.likelyAnnual ? dayToISO(day + 365) : null,
    status: 'active', confidence: 'low', priceChanges: [], hikes: [], trial: null, duplicates: [], variable: false, sample: o.sample,
  };
  itemsById.set(o.id, fake);
  openDrawer(o.id);
}

// ---------------------------------------------------------------------------------------------
// Exports
// ---------------------------------------------------------------------------------------------
function exportCSV() {
  const r = state.report;
  const q = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const lines = [['Name', 'Type', 'Category', 'Status', 'Cadence', 'Amount', 'Per year', 'First charge', 'Last charge', 'Next expected', 'Decision', 'Cancelled on', 'Confirmation', 'Price change', 'Statement text'].map(q).join(',')];
  for (const it of [...r.subscriptions, ...r.bills]) {
    const h = it.hikes[it.hikes.length - 1];
    lines.push([it.name, it.kind, it.categoryLabel, it.status, it.cadence?.label, it.amount.toFixed(2), (it.perYear || 0).toFixed(2), it.firstDate, it.lastDate, it.nextDate || '', state.decisions[it.id] || '', state.logs[it.id]?.date || '', state.logs[it.id]?.confirmation || '', h ? `${h.from} -> ${h.to} on ${h.date}` : '', it.sample].map(q).join(','));
  }
  for (const f of r.fees) lines.push([f.name, 'fee', 'Fees', '', '', f.amount.toFixed(2), '', f.date, f.date, '', '', '', '', '', f.desc].map(q).join(','));
  download(`pushback-${dayToISO(TODAY)}.csv`, lines.join('\r\n'), 'text/csv');
}

function exportAllICS() {
  const r = state.report;
  const events = [];
  for (const it of [...r.subscriptions, ...r.bills]) {
    if (it.status !== 'active' || it.nextDay === null || isCancelled(it.id)) continue;
    const yearly = it.cadence && it.cadence.days >= 85;
    events.push({ uid: 'pb-' + it.id.replace(/[^a-z0-9]/gi, '') + '-' + it.nextDate, day: it.nextDay, title: `${it.name} charges ${money(it.amount)}`, description: `Expected ${it.cadence?.label.toLowerCase() || ''} charge (estimated by Pushback from your statements). Cancel before this date if you don't want it.`, alarmDaysBefore: yearly ? 7 : 2 });
  }
  for (const t of state.trials) events.push({ uid: 'pb-trial-' + t.name.replace(/\W/g, '') + t.end, day: isoToDay(t.end), title: `${t.name} trial ends`, description: `Cancel before today${t.price ? ' or pay ' + money(+t.price) : ''}.`, alarmDaysBefore: 2 });
  if (!events.length) { toast('No upcoming charges to add.'); return; }
  download('pushback-renewals.ics', buildICS(events), 'text/calendar');
  toast(`${events.length} reminders exported. Open the file to add them to your calendar.`);
}

// ---------------------------------------------------------------------------------------------
// Events
// ---------------------------------------------------------------------------------------------
function readProfileInputs() {
  const p = state.profile;
  const g = (id) => $(id)?.value?.trim();
  if ($('#pf-name')) Object.assign(p, { name: g('#pf-name'), email: g('#pf-email'), last4: (g('#pf-last4') || '').replace(/\D/g, '').slice(0, 4), cardType: g('#pf-cardtype') });
}

function refreshLetterOnly() {
  const it = itemsById.get(state.drawerId);
  if (!it) return;
  const bad = afterCancelCharges(it);
  const letter = buildLetter(state.letterKind, { item: it, profile: state.profile, log: state.logs[it.id] || {}, todayISO: dayToISO(TODAY), badCharges: bad.length ? bad : it.duplicates.length ? it.duplicates.map((d) => ({ ...d, desc: it.sample })) : null });
  $('#letter-subject').value = letter.subject;
  $('#letter-body').value = letter.body;
  const mail = $('#drawer-body a[href^="mailto:"]');
  if (mail) mail.href = `mailto:?subject=${encodeURIComponent(letter.subject)}&body=${encodeURIComponent(letter.body)}`;
}

function rerender() {
  const y = window.scrollY;
  renderResults();
  window.scrollTo({ top: y });
  if (state.drawerId) renderDrawer();
}

document.addEventListener('click', (e) => {
  const el = e.target.closest('[data-action]');
  if (!el) return;
  const a = el.dataset.action;
  const id = el.dataset.id;
  switch (a) {
    case 'open': if (e.target.closest('.seg')) return; openDrawer(id); break;
    case 'open-once': openOnce(id); break;
    case 'close-drawer': closeDrawer(); break;
    case 'decide': {
      e.stopPropagation();
      const v = el.dataset.v;
      if (v === 'cancel' && state.logs[id]) { toast('Already logged as cancelled. Remove the log to undo.'); break; }
      state.decisions[id] = state.decisions[id] === v ? undefined : v;
      if (!state.decisions[id]) delete state.decisions[id];
      save(); rerender();
      if (v === 'cancel' && state.decisions[id]) toast('Marked to cancel. Open it for the steps.');
      break;
    }
    case 'filter': state.filter = el.dataset.v; rerender(); break;
    case 'toggle-alerts': state.allAlerts = !state.allAlerts; rerender(); break;
    case 'toggle-upcoming': state.allUpcoming = !state.allUpcoming; rerender(); break;
    case 'goto': document.getElementById(el.dataset.target)?.scrollIntoView({ behavior: 'smooth', block: 'start' }); break;
    case 'choose-files': $('#file-input').click(); break;
    case 'export-csv': exportCSV(); break;
    case 'export-ics': exportAllICS(); break;
    case 'forget': forgetEverything(); break;
    case 'unhide-all': state.dismissed = []; save(); rerender(); break;
    case 'dismiss': state.dismissed.push(state.drawerId); save(); closeDrawer(); rerender(); toast('Hidden. You can show it again below the list.'); break;
    case 'letter': readProfileInputs(); state.letterKind = el.dataset.v; save(); renderDrawer(); $('#letters-h')?.scrollIntoView({ block: 'start' }); break;
    case 'copy-letter': copy(`Subject: ${$('#letter-subject').value}\n\n${$('#letter-body').value}`, $('#letter-body')); break;
    case 'download-letter': download(`${LETTERS.find((l) => l.id === state.letterKind).title.toLowerCase().replace(/\s+/g, '-')}-${(itemsById.get(state.drawerId)?.name || 'letter').toLowerCase().replace(/[^a-z0-9]+/g, '-')}.txt`, `Subject: ${$('#letter-subject').value}\r\n\r\n${$('#letter-body').value.replace(/\n/g, '\r\n')}`); break;
    case 'copy-hike': {
      const it = itemsById.get(state.drawerId); const h = it.hikes[it.hikes.length - 1];
      copy(phoneScript('hike', { oldPrice: h.from, newPrice: h.to })); break;
    }
    case 'copy-script': {
      const f = state.report.fees.filter((x) => x.type === el.dataset.type);
      const last = f[f.length - 1];
      copy(phoneScript('fee', { name: last.name, amount: last.amount, date: last.date })); break;
    }
    case 'item-ics': {
      const it = itemsById.get(state.drawerId);
      const yearly = it.cadence && it.cadence.days >= 85;
      download(`${it.name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-reminder.ics`, buildICS([{ uid: 'pb-' + it.id.replace(/[^a-z0-9]/gi, '') + '-' + it.nextDate, day: it.nextDay, title: `${it.name} charges ${money(it.amount)}`, description: `Estimated by Pushback. Cancel before this date if you don't want it.`, alarmDaysBefore: yearly ? 7 : 2 }]), 'text/calendar');
      break;
    }
    case 'check-ics': {
      const it = itemsById.get(state.drawerId);
      const day = (it.nextDay ?? TODAY + 30) + 3;
      download(`check-${it.name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}.ics`, buildICS([{ uid: 'pb-check-' + it.id.replace(/[^a-z0-9]/gi, '') + day, day, title: `Check ${it.name} didn't charge you`, description: `You cancelled ${it.name} on ${state.logs[it.id]?.date}. Look at your statement. If it charged you, open Pushback for a dispute letter.`, alarmDaysBefore: 0 }]), 'text/calendar');
      break;
    }
    case 'log-del': delete state.logs[state.drawerId]; save(); rerender(); toast('Log removed.'); break;
    case 'trial-del': state.trials.splice(+el.dataset.i, 1); save(); rerender(); break;
    case 'trial-ics': {
      const t = [...state.trials].sort((x, y) => x.end.localeCompare(y.end))[+el.dataset.i];
      download(`${t.name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-trial.ics`, buildICS([{ uid: 'pb-trial-' + t.name.replace(/\W/g, '') + t.end, day: isoToDay(t.end), title: `${t.name} trial ends`, description: `Cancel before today${t.price ? ' or you will be charged ' + money(+t.price) : ''}.`, alarmDaysBefore: 2 }]), 'text/calendar');
      break;
    }
    default: break;
  }
});

document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && !$('#drawer').hidden) { closeDrawer(); return; }
  if ((e.key === 'Enter' || e.key === ' ') && e.target.matches('.row[data-action="open"]')) { e.preventDefault(); openDrawer(e.target.dataset.id); }
  if (e.key === 'Tab' && !$('#drawer').hidden) {
    const f = [...$('.drawer-panel').querySelectorAll('a[href],button,input,select,textarea,summary,[tabindex]:not([tabindex="-1"])')].filter((x) => !x.disabled && x.offsetParent !== null);
    if (!f.length) return;
    if (e.shiftKey && document.activeElement === f[0]) { e.preventDefault(); f[f.length - 1].focus(); }
    else if (!e.shiftKey && document.activeElement === f[f.length - 1]) { e.preventDefault(); f[0].focus(); }
  }
});

document.addEventListener('change', (e) => {
  const t = e.target;
  if (t.id === 'sort-sel') { state.sort = t.value; rerender(); }
  if (t.id === 'remember') { state.remember = t.checked; save(); toast(t.checked ? 'This analysis will be remembered in this browser.' : 'Your statement data will not be kept after you close this tab.'); }
  if (t.id === 'currency') { state.currency = t.value; Object.keys(fmtCache).forEach((k) => delete fmtCache[k]); save(); rerender(); }
  if (t.id === 'file-input') { readFiles(t.files); t.value = ''; }
  if (/^pf-/.test(t.id)) { readProfileInputs(); save(); refreshLetterOnly(); }
});
document.addEventListener('input', (e) => {
  if (/^pf-(name|email|last4)$/.test(e.target.id)) { readProfileInputs(); refreshLetterOnly(); clearTimeout(window.__pbSave); window.__pbSave = setTimeout(save, 400); }
});

document.addEventListener('submit', (e) => {
  if (e.target.id === 'trial-form') {
    e.preventDefault();
    const name = $('#trial-name').value.trim();
    const end = $('#trial-end').value;
    if (!name || !end) return;
    state.trials.push({ name, end, price: $('#trial-price').value });
    save(); rerender();
    toast(`Added. Press "Reminder" to put it in your calendar.`);
  }
  if (e.target.id === 'log-form') {
    e.preventDefault();
    state.logs[state.drawerId] = { date: $('#log-date').value, method: $('#log-method').value, confirmation: $('#log-conf').value.trim(), notes: $('#log-notes').value.trim() };
    delete state.decisions[state.drawerId];
    save(); rerender();
    const bad = afterCancelCharges(itemsById.get(state.drawerId));
    toast(bad.length ? 'Logged. There are charges after this date. See the dispute letter.' : 'Logged. Keep your screenshot or email too.');
  }
});

// Drag & drop anywhere on the page.
let dragDepth = 0;
window.addEventListener('dragenter', (e) => { if ([...(e.dataTransfer?.types || [])].includes('Files')) { dragDepth++; $('#dropzone')?.classList.add('over'); } });
window.addEventListener('dragleave', () => { dragDepth = Math.max(0, dragDepth - 1); if (!dragDepth) $('#dropzone')?.classList.remove('over'); });
window.addEventListener('dragover', (e) => { if ([...(e.dataTransfer?.types || [])].includes('Files')) e.preventDefault(); });
window.addEventListener('drop', (e) => {
  if (!e.dataTransfer?.files?.length) return;
  e.preventDefault(); dragDepth = 0; $('#dropzone')?.classList.remove('over');
  readFiles(e.dataTransfer.files);
});
// Paste a file or text anywhere on the landing page.
window.addEventListener('paste', (e) => {
  if (e.target.closest('input,textarea') || !$('#landing') || $('#landing').hidden) return;
  if (e.clipboardData?.files?.length) { readFiles(e.clipboardData.files); return; }
  const text = e.clipboardData?.getData('text');
  if (text && text.split('\n').length > 2) { $('#paste-text').value = text; $('#paste-dialog').showModal(); }
});

function initLanding() {
  $('#choose-files').addEventListener('click', (e) => { e.stopPropagation(); $('#file-input').click(); });
  $('#try-sample').addEventListener('click', (e) => { e.stopPropagation(); loadSample(); });
  $('#paste-open').addEventListener('click', (e) => { e.stopPropagation(); $('#paste-dialog').showModal(); $('#paste-text').focus(); });
  const dz = $('#dropzone');
  dz.addEventListener('click', (e) => { if (e.target === dz || e.target.closest('.drop-text,.drop-art')) $('#file-input').click(); });
  dz.addEventListener('keydown', (e) => { if ((e.key === 'Enter' || e.key === ' ') && e.target === dz) { e.preventDefault(); $('#file-input').click(); } });
  $('#paste-dialog').addEventListener('close', () => {
    if ($('#paste-dialog').returnValue !== 'ok') return;
    const text = $('#paste-text').value;
    const parsed = parseStatement(text, 'pasted.txt');
    if (!parsed.transactions.length) { toast(parsed.warnings[0] || 'No transactions found in the pasted text.', { error: true, ms: 6000 }); return; }
    if (state.isSample) { state.txs = []; state.files = []; state.isSample = false; }
    state.txs = mergeTransactions([state.txs, parsed.transactions]);
    state.files.push({ name: 'Pasted text', count: parsed.transactions.length });
    runAnalysis();
  });
  $('#new-analysis').addEventListener('click', () => {
    state.txs = []; state.files = []; state.report = null; state.isSample = false; save(); showLanding();
  });
  // Bank picker
  const chips = $('#bank-chips');
  chips.innerHTML = BANKS.map((b, i) => `<button class="chip" role="tab" aria-selected="${i === 0}" data-bank="${b.id}">${esc(b.name)}</button>`).join('');
  const show = (id) => {
    const b = BANKS.find((x) => x.id === id);
    $('#bank-steps').innerHTML = b.steps.map((s) => `<li>${esc(s)}</li>`).join('');
    chips.querySelectorAll('.chip').forEach((c) => c.setAttribute('aria-selected', String(c.dataset.bank === id)));
  };
  chips.addEventListener('click', (e) => { const c = e.target.closest('[data-bank]'); if (c) show(c.dataset.bank); });
  show(BANKS[0].id);
  // Theme toggle (follows system until you choose)
  const saved = (() => { try { return localStorage.getItem('pushback:theme'); } catch { return null; } })();
  if (saved) document.documentElement.dataset.theme = saved;
  $('#theme-toggle').addEventListener('click', () => {
    const cur = document.documentElement.dataset.theme || (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
    const next = cur === 'dark' ? 'light' : 'dark';
    document.documentElement.dataset.theme = next;
    try { localStorage.setItem('pushback:theme', next); } catch { /* ignore */ }
  });
  // Count of services in the knowledge base, so the page never overstates it.
  document.querySelectorAll('[data-merchant-count]').forEach((n) => { n.textContent = MERCHANTS.length; });
}

function boot() {
  load();
  initLanding();
  if (location.hash === '#sample') loadSample();
  else if (state.txs.length) runAnalysis();
  window.addEventListener('hashchange', () => { if (location.hash === '#sample') loadSample(); });
  if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js').catch(() => {});
}
if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot); else boot();
