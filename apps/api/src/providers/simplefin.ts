// SimpleFIN Bridge (simplefin.org): ~$15/year, the person owns the connection and can revoke it there.
// Setup token (base64 claim URL) → POST once → access URL with credentials → GET /accounts.
import { timeout, ProviderError, type SyncResult, type ProviderTx } from './types.js';

const DAY = 86400;
const WINDOW_DAYS = 90; // the bridge limits how much history one request may span

export class SimpleFIN {
  private allowed: Set<string>;
  /** allowedHosts: comma-separated. Runtime-neutral (fetch, atob/btoa), shared with the Convex cloud. */
  constructor(allowedHosts: string) {
    this.allowed = new Set(allowedHosts.split(',').map((h) => h.trim().toLowerCase()).filter(Boolean));
  }

  /** The server fetches URLs that come from user input, so only https + allowlisted hosts (no SSRF). */
  private checkUrl(raw: string) {
    let u: URL;
    try { u = new URL(raw); } catch { throw new ProviderError('That setup token is not valid. Copy it again from SimpleFIN Bridge.'); }
    if (u.protocol !== 'https:' || !this.allowed.has(u.hostname.toLowerCase())) {
      throw new ProviderError(`That token points to ${u.hostname}, which is not an allowed SimpleFIN server.`);
    }
    return u;
  }

  async claim(setupToken: string) {
    let claimUrl: string;
    try { claimUrl = new TextDecoder().decode(Uint8Array.from(atob(setupToken.trim()), (c) => c.charCodeAt(0))).trim(); } catch { claimUrl = ''; }
    const u = this.checkUrl(claimUrl);
    const res = await fetch(u, { method: 'POST', headers: { 'content-length': '0' }, signal: timeout(20_000), redirect: 'error' }).catch(() => null);
    if (!res) throw new ProviderError('Could not reach SimpleFIN. Try again in a minute.');
    if (res.status === 403) throw new ProviderError('That setup token was already used or has expired. Create a new one in SimpleFIN Bridge.');
    if (!res.ok) throw new ProviderError(`SimpleFIN refused the token (${res.status}).`);
    const accessUrl = (await res.text()).trim();
    this.checkUrl(accessUrl);
    return accessUrl;
  }

  private async get(accessUrl: string, query: string) {
    const u = this.checkUrl(accessUrl);
    const auth = 'Basic ' + btoa(String.fromCharCode(...new TextEncoder().encode(`${decodeURIComponent(u.username)}:${decodeURIComponent(u.password)}`)));
    const base = `${u.origin}${u.pathname.replace(/\/$/, '')}`;
    const res = await fetch(`${base}/accounts?${query}`, { headers: { authorization: auth }, signal: timeout(60_000), redirect: 'error' }).catch(() => null);
    if (!res) throw new ProviderError('Could not reach SimpleFIN. Try again later.');
    if (res.status === 403 || res.status === 401) throw new ProviderError('SimpleFIN access was revoked. Connect again with a new setup token.', 'reauth');
    if (!res.ok) throw new ProviderError(`SimpleFIN returned an error (${res.status}).`);
    return res.json() as Promise<any>;
  }

  async sync(accessUrl: string, cursor: string | null, historyDays = 365): Promise<SyncResult> {
    const now = Math.floor(Date.now() / 1000);
    // Re-read the last 10 days each time: pending charges post, amounts settle.
    let from = cursor ? Number(cursor) - 10 * DAY : now - historyDays * DAY;
    const accounts = new Map<string, SyncResult['accounts'][number]>();
    const txs = new Map<string, ProviderTx>();
    const errors: string[] = [];
    let institution = '';
    while (from < now) {
      const to = Math.min(now, from + WINDOW_DAYS * DAY);
      const data = await this.get(accessUrl, `start-date=${from}&end-date=${to}&pending=1`);
      for (const e of data.errors || []) errors.push(String(e));
      for (const a of data.accounts || []) {
        institution ||= a.org?.name || '';
        accounts.set(a.id, {
          externalId: a.id, name: a.name || 'Account', mask: null, type: null, currency: a.currency || null,
          balance: a.balance !== undefined ? Number(a.balance) : null,
        });
        for (const t of a.transactions || []) {
          const posted = Number(t.posted || t.transacted_at || 0);
          if (!posted) continue;
          txs.set(`${a.id}:${t.id}`, {
            externalId: `${a.id}:${t.id}`, accountExternalId: a.id,
            postedOn: new Date(posted * 1000).toISOString().slice(0, 10),
            description: String(t.description || t.payee || '').slice(0, 300),
            amount: -Number(t.amount), // SimpleFIN: negative = money out. Ours: positive = money out.
            pending: !!t.pending,
          });
        }
      }
      from = to;
    }
    if (!accounts.size && errors.length) throw new ProviderError(errors[0]);
    return { accounts: [...accounts.values()], added: [...txs.values()], modified: [], removed: [], cursor: String(now), institution };
  }
}
