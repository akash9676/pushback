// Turn whatever the bank gave you (CSV export, pasted rows, PDF text) into transactions.
// A transaction: { day: <days since 1970-01-01 UTC>, date: 'YYYY-MM-DD', desc, amount }
// amount > 0 means money went OUT (a charge). amount < 0 means money came in.

const MONTHS = { JAN: 1, FEB: 2, MAR: 3, APR: 4, MAY: 5, JUN: 6, JUL: 7, AUG: 8, SEP: 9, SEPT: 9, OCT: 10, NOV: 11, DEC: 12 };

export function toDay(y, m, d) {
  if (!(y > 1900 && y < 2200 && m >= 1 && m <= 12 && d >= 1 && d <= 31)) return null;
  const t = Date.UTC(y, m - 1, d);
  const back = new Date(t);
  if (back.getUTCMonth() !== m - 1) return null; // e.g. Feb 31
  return Math.round(t / 86400000);
}

export function dayToISO(day) {
  return new Date(day * 86400000).toISOString().slice(0, 10);
}

function fixYear(y) {
  if (y === undefined || y === null || y === '') return null;
  let n = +y;
  if (String(y).length <= 2) n += n > 69 ? 1900 : 2000;
  return n;
}

/**
 * Parse one date token. order is 'MDY' or 'DMY' (only matters for all-numeric dates).
 * Returns { y, m, d } where y may be null when the statement omits the year (e.g. "01/05").
 */
export function parseDateParts(str, order = 'MDY') {
  const s = String(str || '').trim().toUpperCase().replace(/,/g, ' ').replace(/\s+/g, ' ');
  let m;
  if ((m = s.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/))) return { y: +m[1], m: +m[2], d: +m[3] };
  if ((m = s.match(/^(\d{1,2})[-/.](\d{1,2})(?:[-/.](\d{2,4}))?\b/))) {
    const a = +m[1], b = +m[2];
    const y = fixYear(m[3]);
    return order === 'DMY' ? { y, m: b, d: a } : { y, m: a, d: b };
  }
  if ((m = s.match(/^([A-Z]{3,9})\.? (\d{1,2})(?:ST|ND|RD|TH)?(?: (\d{4}))?\b/))) {
    const mon = MONTHS[m[1].slice(0, 4)] || MONTHS[m[1].slice(0, 3)];
    if (mon) return { y: m[3] ? +m[3] : null, m: mon, d: +m[2] };
  }
  if ((m = s.match(/^(\d{1,2})[ -]([A-Z]{3,9})\.?[ -]?(\d{2,4})?\b/))) {
    const mon = MONTHS[m[2].slice(0, 4)] || MONTHS[m[2].slice(0, 3)];
    if (mon) return { y: fixYear(m[3]), m: mon, d: +m[1] };
  }
  return null;
}

/**
 * Decide MDY vs DMY by looking at all numeric dates together. When every date is ambiguous
 * (all days ≤ 12), dotted dates (07.11.2026) are European; otherwise use the fallback, which
 * callers set from the statement's currency (only the US writes month first).
 */
export function detectDateOrder(samples, fallback = 'MDY') {
  let firstBig = 0, secondBig = 0, dots = 0, n = 0;
  for (const raw of samples) {
    const m = String(raw || '').trim().match(/^(\d{1,2})([-/.])(\d{1,2})/);
    if (!m) continue;
    n++;
    if (m[2] === '.') dots++;
    if (+m[1] > 12) firstBig++;
    if (+m[3] > 12) secondBig++;
  }
  if (firstBig !== secondBig) return firstBig > secondBig ? 'DMY' : 'MDY';
  if (n && dots > n / 2) return 'DMY';
  return fallback;
}

/** Day-first unless the money looks American. */
const orderFor = (text) => { const c = guessCurrency(text); return c && c !== 'USD' && c !== 'CAD' ? 'DMY' : 'MDY'; };

/** Parse "$1,234.56", "(12.00)", "-12.00", "12.00-", "1.234,56", "12.00 CR". Returns number or null. */
export function parseAmount(str) {
  if (str === null || str === undefined) return null;
  let s = String(str).trim();
  if (!s) return null;
  let neg = false;
  if (/^\(.*\)$/.test(s)) { neg = true; s = s.slice(1, -1); }
  if (/\bCR$/i.test(s)) { neg = true; s = s.replace(/\s*CR$/i, ''); }
  s = s.replace(/\s*DR$/i, '');
  if (/-$/.test(s)) { neg = true; s = s.slice(0, -1); }
  if (/^[-−–]/.test(s)) { neg = !neg; s = s.slice(1); }
  if (/^\+/.test(s)) s = s.slice(1);
  s = s.replace(/[$€£¥₹₩₺₪฿₱]|\b[A-Z]{3}\b|\bRs\.?|zł/gi, '').trim();
  if (/^[-−–]/.test(s)) { neg = !neg; s = s.slice(1); }
  if (!/^[\d.,' ]+$/.test(s)) return null;
  // European style 1.234,56 or 12,50
  if (/,\d{2}$/.test(s) && !/\.\d{2}$/.test(s)) s = s.replace(/[.' ]/g, '').replace(',', '.');
  else s = s.replace(/[,' ]/g, '');
  if (!/^\d+(\.\d+)?$/.test(s)) return null;
  const n = parseFloat(s);
  return neg ? -n : n;
}

// ---- CSV ---------------------------------------------------------------------------

export function parseCSV(text) {
  const firstLines = text.split(/\r?\n/).slice(0, 10).join('\n');
  const counts = { ',': 0, ';': 0, '\t': 0, '|': 0 };
  for (const ch of firstLines) if (ch in counts) counts[ch]++;
  const delim = Object.entries(counts).sort((a, b) => b[1] - a[1])[0][0];
  const rows = [];
  let row = [], field = '', inQ = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (inQ) {
      if (c === '"') {
        if (text[i + 1] === '"') { field += '"'; i++; } else inQ = false;
      } else field += c;
    } else if (c === '"') inQ = true;
    else if (c === delim) { row.push(field); field = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(field); field = '';
      if (row.some((f) => f.trim() !== '')) rows.push(row);
      row = [];
    } else field += c;
  }
  row.push(field);
  if (row.some((f) => f.trim() !== '')) rows.push(row);
  return rows.map((r) => r.map((f) => f.trim()));
}

const H = {
  date: /^(transaction |trans\.? |posted |posting |post |booking |value )?date$|^date posted$|^trans(action)? date$|^date of transaction$|^datum$|^fecha$/i,
  desc: /^(description|transaction description|merchant|merchant name|payee|name|details|memo|narrative|particulars|transaction details|original description|reference|beschreibung|descripción)$/i,
  amount: /^(amount|transaction amount|amount \(.*\)|value|betrag|importe|amount usd)$/i,
  debit: /^(debit|debits|withdrawal|withdrawals|money out|paid out|debit amount|charges?)$/i,
  credit: /^(credit|credits|deposit|deposits|money in|paid in|credit amount|payments?)$/i,
  type: /^(type|transaction type|details|dr\/cr|debit\/credit|cr\/dr)$/i,
  currency: /^(currency|ccy|currency code|währung|waehrung|devise|moneda|valuta)$/i,
};

const SYMBOL_CUR = [[/€/g, 'EUR'], [/£/g, 'GBP'], [/₹|\bRs\.?\s?\d/g, 'INR'], [/¥/g, 'JPY'], [/₩/g, 'KRW'], [/₺/g, 'TRY'], [/₪/g, 'ILS'], [/zł/g, 'PLN'], [/(?:^|[^A-Z])\$/g, 'USD']];
const CODES = /\b(USD|EUR|GBP|INR|CAD|AUD|NZD|CHF|JPY|SEK|NOK|DKK|PLN|CZK|HUF|RON|SGD|HKD|BRL|MXN|ZAR|TRY|ILS|KRW|CNY|THB|MYR|IDR|PHP|ISK|BGN)\b/g;

/** Guess a statement's currency from symbols and codes in it ("€12,99", "INR 499.00"). Null if unclear. */
export function guessCurrency(text) {
  const s = String(text || '').slice(0, 200000);
  const n = {};
  for (const [re, cur] of SYMBOL_CUR) { const k = (s.match(re) || []).length; if (k) n[cur] = (n[cur] || 0) + k; }
  for (const m of s.matchAll(CODES)) n[m[1]] = (n[m[1]] || 0) + 1;
  // Lakh grouping (1,23,456.00) is only written in India; Indian statements often show no symbol at all.
  const lakh = (s.match(/\b\d{1,2}(?:,\d{2})+,\d{3}\.\d{2}\b/g) || []).length;
  if (lakh) n.INR = (n.INR || 0) + lakh;
  const best = Object.entries(n).sort((a, b) => b[1] - a[1])[0];
  return best ? best[0] : null;
}

function findHeader(rows) {
  for (let i = 0; i < Math.min(rows.length, 15); i++) {
    const r = rows[i];
    const idx = (re) => r.findIndex((c) => re.test(c.replace(/^﻿/, '').trim()));
    const date = idx(H.date), desc = idx(H.desc), amount = idx(H.amount), debit = idx(H.debit), credit = idx(H.credit);
    if (date >= 0 && (desc >= 0) && (amount >= 0 || debit >= 0)) {
      let type = r.findIndex((c, j) => H.type.test(c.trim()) && j !== desc);
      return { row: i, date, desc, amount, debit, credit, type, currency: idx(H.currency) };
    }
  }
  return null;
}

/** Headerless CSVs (e.g. some banks export with no header row): infer columns from content. */
function inferColumns(rows) {
  const n = Math.max(...rows.slice(0, 30).map((r) => r.length));
  const sample = rows.slice(0, 40);
  const scores = [];
  for (let j = 0; j < n; j++) {
    let dates = 0, nums = 0, textLen = 0;
    for (const r of sample) {
      const v = r[j] || '';
      if (parseDateParts(v)) dates++;
      if (parseAmount(v) !== null && /\d/.test(v)) nums++;
      if (/[A-Za-z]{3,}/.test(v)) textLen += v.length;
    }
    scores.push({ j, dates, nums, textLen });
  }
  const date = [...scores].sort((a, b) => b.dates - a.dates)[0];
  const amount = [...scores].filter((s) => s.j !== date.j).sort((a, b) => b.nums - a.nums)[0];
  const desc = [...scores].filter((s) => s.j !== date.j && s.j !== amount.j).sort((a, b) => b.textLen - a.textLen)[0];
  if (!date || !amount || !desc || date.dates < sample.length * 0.6) return null;
  return { row: -1, date: date.j, desc: desc.j, amount: amount.j, debit: -1, credit: -1, type: -1, currency: -1 };
}

const INCOME_HINT = /PAYMENT,? THANK|THANK YOU|AUTOPAY PAYMENT|DEPOSIT|PAYROLL|DIRECT DEP|REFUND|INTEREST PAID|TRANSFER FROM|CREDIT\b|CASHBACK|CASH BACK|REWARD|SALARY/i;

/**
 * Many banks show charges as negative, many card issuers show them as positive.
 * Decide which sign means "money out" using descriptions that are obviously incoming money,
 * falling back to "the more common sign is spending".
 */
export function decideSign(items) {
  let incomePos = 0, incomeNeg = 0, pos = 0, neg = 0;
  for (const t of items) {
    if (t.amount > 0) pos++; else if (t.amount < 0) neg++;
    if (INCOME_HINT.test(t.desc)) { if (t.amount > 0) incomePos++; else if (t.amount < 0) incomeNeg++; }
  }
  if (incomePos + incomeNeg >= 2 && incomePos !== incomeNeg) return incomePos > incomeNeg ? -1 : 1;
  return neg > pos ? -1 : 1;
}

function finalize(raw, order, warnings, yearHint) {
  const txs = [];
  for (const r of raw) {
    const p = parseDateParts(r.dateStr, order);
    if (!p) continue;
    let y = p.y;
    if (!y) y = inferYear(p.m, yearHint);
    const day = toDay(y, p.m, p.d);
    if (day === null || r.amount === null || isNaN(r.amount)) continue;
    const t = { day, date: dayToISO(day), desc: r.desc.replace(/\s+/g, ' ').trim(), amount: r.amount };
    if (r.currency) t.currency = r.currency;
    txs.push(t);
  }
  txs.sort((a, b) => a.day - b.day);
  if (txs.length && raw.length - txs.length > raw.length * 0.2) warnings.push(`${raw.length - txs.length} rows could not be read and were skipped.`);
  return txs;
}

function inferYear(month, hint) {
  const ref = hint || { y: new Date().getUTCFullYear(), m: new Date().getUTCMonth() + 1 };
  // A statement without years covers the months up to its closing date. A month later than
  // the closing month belongs to the previous year (Dec charges on a Jan statement).
  return month > ref.m ? ref.y - 1 : ref.y;
}

export function parseCSVStatement(text) {
  const warnings = [];
  const rows = parseCSV(text);
  if (rows.length < 2) return { transactions: [], warnings: ['The file looks empty.'], format: 'csv' };
  const hdr = findHeader(rows) || inferColumns(rows);
  if (!hdr) return { transactions: [], warnings: ['Could not find date, description and amount columns.'], format: 'csv' };
  const body = rows.slice(hdr.row + 1);
  const order = detectDateOrder(body.map((r) => r[hdr.date]), orderFor(text));
  const raw = [];
  for (const r of body) {
    const dateStr = r[hdr.date];
    const desc = (r[hdr.desc] || '').trim();
    if (!dateStr || !desc) continue;
    let amount = null, explicit = false;
    if (hdr.debit >= 0 || hdr.credit >= 0) {
      const d = hdr.debit >= 0 ? parseAmount(r[hdr.debit]) : null;
      const c = hdr.credit >= 0 ? parseAmount(r[hdr.credit]) : null;
      if (d) { amount = Math.abs(d); explicit = true; }
      else if (c) { amount = -Math.abs(c); explicit = true; }
      else if (hdr.amount >= 0) amount = parseAmount(r[hdr.amount]);
    } else amount = parseAmount(r[hdr.amount]);
    if (amount === null) continue;
    if (!explicit && hdr.type >= 0) {
      const t = (r[hdr.type] || '').toUpperCase();
      if (/^(DEBIT|DR|SALE|PURCHASE|WITHDRAWAL|FEE)/.test(t)) { amount = Math.abs(amount); explicit = true; }
      else if (/^(CREDIT|CR|DEPOSIT|PAYMENT|RETURN|REFUND)/.test(t)) { amount = -Math.abs(amount); explicit = true; }
    }
    const cur = hdr.currency >= 0 ? (r[hdr.currency] || '').trim().toUpperCase() : '';
    raw.push({ dateStr, desc, amount, explicit, currency: /^[A-Z]{3}$/.test(cur) ? cur : undefined });
  }
  const unsigned = raw.filter((r) => !r.explicit);
  if (unsigned.length) {
    const sign = decideSign(unsigned);
    for (const r of unsigned) r.amount *= sign;
  }
  return { transactions: finalize(raw, order, warnings), warnings, format: 'csv' };
}

// ---- Pasted text / PDF text ----------------------------------------------------------

const DATE_AT_START = /^\s*((?:\d{4}[-/.]\d{1,2}[-/.]\d{1,2})|(?:\d{1,2}[-/.]\d{1,2}(?:[-/.]\d{2,4})?)|(?:[A-Za-z]{3,9}\.? \d{1,2}(?:st|nd|rd|th)?,? ?(?:\d{4})?)|(?:\d{1,2}[ -][A-Za-z]{3,9}\.?(?:[ -]\d{2,4})?))\b/;
// Amounts: 1,234.56 / 1.234,56 / 1'234.56 / Indian lakh grouping 1,00,000.00, with an optional symbol.
const MONEY = /(?:\(\s*)?[-−–+]?\s?(?:[$€£₹]|Rs\.?|INR)?\s?(?:\d{1,2}(?:,\d{2})+,\d{3}|\d{1,3}(?:[,'.]\d{3})*)(?:[.,]\d{2})(?:\s?\))?(?:\s?(?:CR|DR))?-?|(?:\(\s*)?[-−–+]?\s?[$€£]?\s?\d+[.,]\d{2}(?:\s?\))?(?:\s?(?:CR|DR))?-?/g;

/** Find a statement year/closing month in free text, e.g. "Closing Date 03/14/2026" or "Statement period: Jan 1 - Jan 31, 2026". */
export function findYearHint(text) {
  const m = text.match(/(?:closing date|statement (?:date|period|closing)|period ending|through|to)\s*:?\s*([A-Za-z]{3,9}\.? \d{1,2},? \d{4}|\d{1,2}[-/.]\d{1,2}[-/.]\d{2,4}|\d{4}-\d{2}-\d{2})/i);
  if (m) {
    const p = parseDateParts(m[1]);
    if (p && p.y) return { y: p.y, m: p.m };
  }
  const years = [...text.matchAll(/\b(20\d{2})\b/g)].map((x) => +x[1]).filter((y) => y <= new Date().getUTCFullYear() + 1);
  if (years.length) {
    const y = Math.max(...years);
    return { y, m: 12 };
  }
  return null;
}

/**
 * Statements with separate Withdrawal / Deposit columns lose the difference once they're text, but each
 * line also ends in the running balance: the way it moved says which way the money went. Works for
 * oldest-first and newest-first statements. Returns false when the balances don't add up.
 */
function signsFromBalance(raw) {
  const near = (d, amt) => Math.abs(Math.abs(d) - Math.abs(amt)) < 0.005;
  let fwd = 0, back = 0, pairs = 0;
  for (let i = 1; i < raw.length; i++) {
    const a = raw[i - 1], b = raw[i];
    if (a.bal === null || b.bal === null) continue;
    pairs++;
    if (near(b.bal - a.bal, b.amount)) fwd++;
    if (near(a.bal - b.bal, a.amount)) back++;
  }
  if (pairs < 2 || Math.max(fwd, back) < pairs * 0.6) return false;
  const forward = fwd >= back;
  // null = can't tell (the first line has nothing to compare with), true = the balance went down.
  const down = raw.map((r, i) => {
    const other = forward ? raw[i - 1] : raw[i + 1];
    return other && r.bal !== null && other.bal !== null && near(r.bal - other.bal, r.amount) ? r.bal < other.bal : null;
  });
  // On a bank account most lines take money out. If most lines push the balance up, it's a card
  // statement (the balance is what you owe), so up means spent.
  const ups = down.filter((d) => d === false).length, downs = down.filter((d) => d === true).length;
  const card = ups > downs;
  raw.forEach((r, i) => {
    const out = down[i] === null ? !INCOME_HINT.test(r.desc) : card ? !down[i] : down[i];
    r.amount = out ? Math.abs(r.amount) : -Math.abs(r.amount);
  });
  return true;
}

export function parseTextStatement(text, { yearHint } = {}) {
  const warnings = [];
  const hint = yearHint || findYearHint(text);
  const lines = text.split(/\r?\n/);
  const raw = [];
  for (const line of lines) {
    const dm = line.match(DATE_AT_START);
    if (!dm) continue;
    let rest = line.slice(dm[0].length);
    // A second date right after the first (transaction date + posting date): drop it.
    const dm2 = rest.match(DATE_AT_START);
    if (dm2 && /^\s*\d/.test(rest)) rest = rest.slice(dm2[0].length);
    const monies = [...rest.matchAll(MONEY)].filter((x) => /\d[.,]\d{2}/.test(x[0]));
    if (!monies.length) continue;
    // Lines often end "amount balance". If there are 2+ amounts, the first is the transaction.
    const pick = monies.length >= 2 ? monies[monies.length - 2] : monies[monies.length - 1];
    const amount = parseAmount(pick[0].replace(/\s/g, ''));
    if (amount === null) continue;
    const bal = monies.length >= 2 ? parseAmount(monies[monies.length - 1][0].replace(/\s/g, '')) : null;
    let desc = rest.slice(0, pick.index).replace(/\s{2,}/g, ' ').trim();
    // Drop a trailing reference number and value date ("… 0000412345 02/09/26").
    const bare = desc.replace(/(?:\s+(?:\d{6,}|\d{1,2}[-/.]\d{1,2}[-/.]\d{2,4}))+$/, '');
    if (bare.length >= 2) desc = bare;
    if (!desc || desc.length < 2) continue;
    raw.push({ dateStr: dm[1], desc, amount, bal, explicit: false });
  }
  if (!raw.length) return { transactions: [], warnings: ['No transaction lines found. Each line needs a date, a description and an amount.'], format: 'text' };
  const order = detectDateOrder(raw.map((r) => r.dateStr), orderFor(text));
  if (!signsFromBalance(raw)) {
    const sign = decideSign(raw);
    for (const r of raw) r.amount *= sign;
  }
  return { transactions: finalize(raw, order, warnings, hint), warnings, format: 'text' };
}

/**
 * Pick the right parser from the content. `currency` is the statement's currency when it says so
 * (a currency column, OFX CURDEF, or symbols like € and ₹), else null; rows may carry their own.
 */
export function parseStatement(text, filename = '') {
  const t = String(text || '').replace(/^﻿/, '');
  const pick = () => {
    if (/<OFX>|<STMTTRN>/i.test(t)) return parseOFX(t);
    const looksCSV = /\.(csv|tsv|txt)$/i.test(filename) && /[,;\t|]/.test(t.split('\n')[0] || '');
    if (looksCSV || (/^[^\n]*(date|Date|DATE|Datum|Buchungstag)[^\n]*[,;\t]/.test(t) && !/\.pdf$/i.test(filename))) {
      const r = parseCSVStatement(t);
      if (r.transactions.length) return r;
    }
    const r = parseTextStatement(t);
    if (r.transactions.length) return r;
    const c = parseCSVStatement(t);
    return c.transactions.length ? c : r;
  };
  const r = pick();
  const ofx = t.match(/<CURDEF>\s*([A-Z]{3})/i);
  const rows = {};
  for (const x of r.transactions) if (x.currency) rows[x.currency] = (rows[x.currency] || 0) + 1;
  const fromRows = Object.entries(rows).sort((a, b) => b[1] - a[1])[0];
  return { ...r, currency: ofx ? ofx[1].toUpperCase() : fromRows ? fromRows[0] : guessCurrency(t) };
}

/** Combine several statements (e.g. 6 monthly PDFs), dropping exact duplicates from overlapping exports. */
export function mergeTransactions(lists) {
  const seen = new Set();
  const out = [];
  for (const list of lists) for (const t of list) {
    const k = t.day + '|' + t.amount.toFixed(2) + '|' + t.desc.toUpperCase();
    if (seen.has(k)) continue;
    seen.add(k);
    out.push(t);
  }
  return out.sort((a, b) => a.day - b.day);
}

// ---- OFX / QFX (Quicken / Money downloads) --------------------------------------------

/** Parse OFX 1.x (SGML) or 2.x (XML). Uses TRNTYPE when present to decide direction. */
export function parseOFX(text) {
  const warnings = [];
  const txs = [];
  const blocks = text.split(/<STMTTRN>/i).slice(1);
  const tag = (b, name) => {
    const m = b.match(new RegExp('<' + name + '>([^<\r\n]*)', 'i'));
    return m ? m[1].trim() : '';
  };
  for (const b0 of blocks) {
    const b = b0.split(/<\/STMTTRN>/i)[0];
    const dt = tag(b, 'DTPOSTED') || tag(b, 'DTUSER');
    const m = dt.match(/^(\d{4})(\d{2})(\d{2})/);
    if (!m) continue;
    const day = toDay(+m[1], +m[2], +m[3]);
    let amt = parseFloat(tag(b, 'TRNAMT').replace(',', '.'));
    if (day === null || isNaN(amt)) continue;
    const type = tag(b, 'TRNTYPE').toUpperCase();
    const name = tag(b, 'NAME');
    const memo = tag(b, 'MEMO');
    const desc = (name + (memo && !name.includes(memo) ? ' ' + memo : '')).replace(/&amp;/g, '&').trim() || type;
    // OFX: negative TRNAMT = money out, for both bank and card statements.
    let out = -amt;
    if (/^(CREDIT|DEP|INT|DIV|DIRECTDEP)$/.test(type)) out = -Math.abs(amt);
    else if (/^(DEBIT|POS|FEE|SRVCHG|CHECK|ATM|PAYMENT|DIRECTDEBIT|REPEATPMT)$/.test(type) && amt < 0) out = Math.abs(amt);
    txs.push({ day, date: dayToISO(day), desc, amount: out });
  }
  if (!txs.length) warnings.push('No transactions found in this OFX/QFX file.');
  txs.sort((a, b) => a.day - b.day);
  return { transactions: txs, warnings, format: 'ofx' };
}
