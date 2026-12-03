// Enable Banking (enablebanking.com): PSD2 open banking for ~2,500 banks in 29 European countries
// (Germany, France, Spain, Italy, the Nordics, the UK…), every account in its own currency.
// Free for personal use: register an application, link your own accounts in their control panel
// ("restricted production"), and put the app id + private key here.
//
// Flow: list banks for a country → POST /auth → the bank's login page → back to our callback with
// ?code → POST /sessions → accounts → GET /accounts/{uid}/transactions. Consent lasts up to ~180
// days (bank-specific); after that the person reconnects.
// Runtime-neutral (fetch + WebCrypto), shared with the Convex cloud.
import { timeout, ProviderError, MAX_HISTORY_DAYS, type SyncResult, type ProviderTx, type ProviderAccount } from './types.js';

const API = 'https://api.enablebanking.com';
const DAY = 86_400_000;

export interface EnableBankingConfig {
  appId: string;
  /** PEM (PKCS#8 "PRIVATE KEY" or PKCS#1 "RSA PRIVATE KEY"); literal \n and base64-wrapped PEM work too. */
  privateKey: string;
  /** Where the bank sends people back. Must be listed in the application's allowed redirect URLs. */
  redirectUrl: string;
}

export interface Bank { name: string; country: string; logo: string | null; bic: string | null; maxConsentDays: number; beta: boolean }

/** What we keep (encrypted) for one connection. */
export interface EBSecret { sessionId: string; validUntil: string; bank: { name: string; country: string }; accounts: ProviderAccount[] }

const b64url = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const b64urlText = (s: string) => b64url(new TextEncoder().encode(s));

/** DER length prefix. */
function derLen(n: number): number[] {
  if (n < 0x80) return [n];
  const out: number[] = [];
  while (n > 0) { out.unshift(n & 0xff); n >>= 8; }
  return [0x80 | out.length, ...out];
}

/** Wrap a PKCS#1 RSA key in a PKCS#8 envelope, which is what WebCrypto imports. */
function pkcs1To8(pkcs1: Uint8Array): Uint8Array<ArrayBuffer> {
  const algo = [0x30, 0x0d, 0x06, 0x09, 0x2a, 0x86, 0x48, 0x86, 0xf7, 0x0d, 0x01, 0x01, 0x01, 0x05, 0x00];
  const octet = [0x04, ...derLen(pkcs1.length)];
  const body = [0x02, 0x01, 0x00, ...algo, ...octet];
  const seq = [0x30, ...derLen(body.length + pkcs1.length)];
  const out = new Uint8Array(seq.length + body.length + pkcs1.length);
  out.set(seq, 0); out.set(body, seq.length); out.set(pkcs1, seq.length + body.length);
  return out;
}

export function normalizePem(raw: string): string {
  let s = raw.trim().replace(/\\n/g, '\n');
  if (!s.includes('-----BEGIN')) {
    try { s = atob(s.replace(/\s+/g, '')); } catch { /* not base64 */ }
  }
  return s;
}

async function importKey(pem: string): Promise<CryptoKey> {
  const s = normalizePem(pem);
  const m = s.match(/-----BEGIN (RSA )?PRIVATE KEY-----([\s\S]+?)-----END (RSA )?PRIVATE KEY-----/);
  if (!m) throw new ProviderError('ENABLE_BANKING_PRIVATE_KEY is not a PEM private key.');
  let der: Uint8Array<ArrayBuffer> = Uint8Array.from(atob(m[2].replace(/\s+/g, '')), (c) => c.charCodeAt(0));
  if (m[1]) der = pkcs1To8(der);
  return crypto.subtle.importKey('pkcs8', der, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['sign']);
}

/** "SPOTIFY AB P1234" from who was paid plus the payment reference. */
function describe(t: any): string {
  const out = t.credit_debit_indicator !== 'CRDT';
  const party = (out ? t.creditor?.name : t.debtor?.name) || '';
  const info = Array.isArray(t.remittance_information) ? t.remittance_information.join(' ') : String(t.remittance_information || '');
  const code = t.bank_transaction_code?.description || '';
  const text = [party, info].filter(Boolean).join(' ').replace(/\s+/g, ' ').trim();
  return (text || code || 'Transaction').slice(0, 300);
}

/** A stable id when the bank sends none: same day, amount and text → same id, numbered for repeats. */
function fallbackId(t: any, desc: string, seen: Map<string, number>) {
  const base = `${t.booking_date || t.value_date || t.transaction_date}|${t.transaction_amount?.amount}|${t.credit_debit_indicator}|${desc}`;
  const n = (seen.get(base) || 0) + 1;
  seen.set(base, n);
  let h = 0x811c9dc5;
  for (let i = 0; i < base.length; i++) { h ^= base.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
  return `h${h.toString(36)}-${n}`;
}

export class EnableBanking {
  private key: Promise<CryptoKey> | null = null;
  private token: { jwt: string; exp: number } | null = null;
  constructor(private cfg: EnableBankingConfig) {}

  get redirectUrl() { return this.cfg.redirectUrl; }

  private async jwt() {
    const now = Math.floor(Date.now() / 1000);
    if (this.token && this.token.exp - now > 300) return this.token.jwt;
    this.key ??= importKey(this.cfg.privateKey);
    const key = await this.key.catch((e) => { this.key = null; throw e instanceof ProviderError ? e : new ProviderError('Could not read ENABLE_BANKING_PRIVATE_KEY.'); });
    const exp = now + 3600;
    const head = b64urlText(JSON.stringify({ typ: 'JWT', alg: 'RS256', kid: this.cfg.appId }));
    const body = b64urlText(JSON.stringify({ iss: 'enablebanking.com', aud: 'api.enablebanking.com', iat: now, exp }));
    const sig = new Uint8Array(await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key, new TextEncoder().encode(`${head}.${body}`)));
    this.token = { jwt: `${head}.${body}.${b64url(sig)}`, exp };
    return this.token.jwt;
  }

  private async call(method: string, path: string, body?: unknown): Promise<any> {
    const res = await fetch(API + path, {
      method,
      headers: { authorization: `Bearer ${await this.jwt()}`, accept: 'application/json', ...(body ? { 'content-type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
      signal: timeout(45_000),
    }).catch(() => null);
    if (!res) throw new ProviderError('Could not reach Enable Banking. Try again in a minute.');
    const data = await res.json().catch(() => ({}));
    if (res.ok) return data;
    const code = String(data?.error || '');
    if (['EXPIRED_SESSION', 'CLOSED_SESSION', 'REVOKED_SESSION', 'INVALID_SESSION', 'SESSION_DOES_NOT_EXIST', 'EXPIRED_AUTHORIZATION_CODE'].includes(code) || (res.status === 401 && path.startsWith('/accounts'))) {
      throw new ProviderError('Your bank’s permission has expired. Reconnect to keep syncing.', 'reauth', code);
    }
    if (res.status === 401 || res.status === 403) {
      const why = String(data?.message || '');
      const msg = /application does not exist/i.test(why)
        ? 'Enable Banking doesn’t know this ENABLE_BANKING_APP_ID. Copy the application ID from its control panel (and use the sandbox ID with a sandbox key).'
        : /signature|decode|jwt|token/i.test(why)
          ? `Enable Banking couldn’t verify this server’s key (${why.slice(0, 120)}). ENABLE_BANKING_PRIVATE_KEY must be the .pem that belongs to ENABLE_BANKING_APP_ID.`
          : 'Enable Banking rejected this server’s credentials. Check ENABLE_BANKING_APP_ID and the private key.';
      throw new ProviderError(msg, 'error', code || String(res.status));
    }
    if (code === 'NO_ACCOUNTS_ADDED') throw new ProviderError('No accounts were shared. If your Enable Banking app is in restricted mode, link the account in its control panel first.', 'error', code);
    if (res.status === 429) throw new ProviderError('Your bank limits how often it can be read (about 4 times a day). Try again later.', 'error', code || '429');
    throw new ProviderError(data?.message ? `Enable Banking: ${data.message}` : `Enable Banking returned an error (${res.status}).`, 'error', code || String(res.status));
  }

  /** Banks that offer account access in one country (ISO 3166 alpha-2). */
  async banks(country: string): Promise<Bank[]> {
    const data = await this.call('GET', `/aspsps?country=${encodeURIComponent(country.toUpperCase())}&service=AIS&psu_type=personal`);
    return (data.aspsps || []).map((a: any) => ({
      name: String(a.name), country: String(a.country), logo: a.logo || null, bic: a.bic || null, beta: !!a.beta,
      maxConsentDays: Math.max(1, Math.floor((Number(a.maximum_consent_validity) || 90 * 86400) / 86400)),
    })).sort((a: Bank, b: Bank) => a.name.localeCompare(b.name));
  }

  /** Start the bank login. Returns the URL to send the person to. */
  async start(opts: { bank: string; country: string; state: string; maxConsentDays?: number; language?: string }) {
    const days = Math.min(180, Math.max(1, opts.maxConsentDays || 180));
    const data = await this.call('POST', '/auth', {
      access: { valid_until: new Date(Date.now() + days * DAY - 60_000).toISOString() },
      aspsp: { name: opts.bank, country: opts.country.toUpperCase() },
      state: opts.state,
      redirect_url: this.cfg.redirectUrl,
      psu_type: 'personal',
      ...(opts.language ? { language: opts.language } : {}),
    });
    if (!data.url) throw new ProviderError('Enable Banking did not return a bank login link.');
    return { url: String(data.url) };
  }

  /** Finish the login: the code from the callback becomes a session with the shared accounts. */
  async authorize(code: string): Promise<EBSecret> {
    const data = await this.call('POST', '/sessions', { code });
    const accounts: ProviderAccount[] = (data.accounts || []).map((a: any) => {
      const iban: string = a.account_id?.iban || a.account_id?.other?.identification || '';
      return {
        externalId: String(a.uid),
        name: String(a.name || a.product || a.details || 'Account').slice(0, 120),
        mask: iban ? iban.replace(/\s/g, '').slice(-4) : null,
        type: a.cash_account_type === 'CARD' ? 'credit' : a.cash_account_type === 'SVGS' ? 'savings' : 'checking',
        currency: typeof a.currency === 'string' && /^[A-Z]{3}$/.test(a.currency) ? a.currency : null,
        balance: null,
      };
    });
    if (!accounts.length) throw new ProviderError('The bank did not share any accounts. Try again and tick at least one account.', 'error', 'NO_ACCOUNTS');
    return {
      sessionId: String(data.session_id),
      validUntil: String(data.access?.valid_until || new Date(Date.now() + 90 * DAY).toISOString()),
      bank: { name: String(data.aspsp?.name || ''), country: String(data.aspsp?.country || '') },
      accounts,
    };
  }

  private async balance(uid: string): Promise<{ amount: number; currency: string | null } | null> {
    const data = await this.call('GET', `/accounts/${encodeURIComponent(uid)}/balances`).catch((e) => { if (e instanceof ProviderError && e.kind === 'reauth') throw e; return null; });
    const list: any[] = data?.balances || [];
    const pick = list.find((b) => ['CLBD', 'ITBD', 'CLAV', 'XPCD', 'ITAV'].includes(b.balance_type)) || list[0];
    if (!pick) return null;
    const amount = Number(pick.balance_amount?.amount);
    return Number.isFinite(amount) ? { amount, currency: pick.balance_amount?.currency || null } : null;
  }

  async sync(secret: EBSecret, cursor: string | null): Promise<SyncResult> {
    if (secret.validUntil && Date.parse(secret.validUntil) < Date.now()) {
      throw new ProviderError('Your bank’s permission has expired. Reconnect to keep syncing.', 'reauth', 'EXPIRED_SESSION');
    }
    const today = new Date().toISOString().slice(0, 10);
    // Re-read the last 10 days each time so pending charges settle.
    const from = cursor ? new Date(Date.parse(cursor) - 10 * DAY).toISOString().slice(0, 10) : new Date(Date.now() - MAX_HISTORY_DAYS * DAY).toISOString().slice(0, 10);
    const accounts: ProviderAccount[] = [];
    const added: ProviderTx[] = [];
    for (const acct of secret.accounts) {
      const seen = new Map<string, number>();
      let key: string | null = null;
      let pages = 0;
      let currency = acct.currency;
      do {
        const q = new URLSearchParams({ date_from: from, date_to: today, ...(cursor ? {} : { strategy: 'longest' }), ...(key ? { continuation_key: key } : {}) });
        const data = await this.call('GET', `/accounts/${encodeURIComponent(acct.externalId)}/transactions?${q}`);
        for (const t of data.transactions || []) {
          const postedOn = t.booking_date || t.value_date || t.transaction_date;
          const amt = Number(t.transaction_amount?.amount);
          // Pending entries often get a new id once booked; only booked ones are kept (no stale doubles).
          if (!postedOn || !Number.isFinite(amt) || t.status === 'PDNG') continue;
          currency ??= t.transaction_amount?.currency || null;
          const desc = describe(t);
          added.push({
            externalId: `${acct.externalId}:${t.transaction_id || t.entry_reference || fallbackId(t, desc, seen)}`,
            accountExternalId: acct.externalId,
            postedOn: String(postedOn).slice(0, 10),
            description: desc,
            // Our convention: positive = money out.
            amount: t.credit_debit_indicator === 'CRDT' ? -Math.abs(amt) : Math.abs(amt),
            pending: false,
          });
        }
        key = data.continuation_key || null;
      } while (key && ++pages < 50);
      const bal = await this.balance(acct.externalId);
      accounts.push({ ...acct, currency: currency || bal?.currency || null, balance: bal ? bal.amount : null });
    }
    return {
      accounts, added, modified: [], removed: [],
      // A full first read replaces whatever was stored; later reads only add and update.
      replaceAll: !cursor,
      cursor: today,
      institution: secret.bank.name,
    };
  }

  async remove(sessionId: string) {
    await this.call('DELETE', `/sessions/${encodeURIComponent(sessionId)}`).catch(() => undefined);
  }
}
