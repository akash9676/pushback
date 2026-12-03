// Plaid: Link in the browser → public_token → access_token stored encrypted → /transactions/sync.
// Uses the REST API directly (no SDK) so the request surface is small and auditable.
import { timeout, ProviderError, MAX_HISTORY_DAYS, type SyncResult, type ProviderTx } from './types.js';

const REAUTH = new Set(['ITEM_LOGIN_REQUIRED', 'PENDING_EXPIRATION', 'ACCESS_NOT_GRANTED', 'NO_ACCOUNTS', 'USER_PERMISSION_REVOKED']);

/** Runtime-neutral (fetch only), so the self-hosted server and the Convex cloud share it. */
export interface PlaidConfig { clientId: string; secret: string; env: 'sandbox' | 'production'; countryCodes: string }

export class Plaid {
  private base: string;
  constructor(private cfg: PlaidConfig) {
    this.base = cfg.env === 'production' ? 'https://production.plaid.com' : 'https://sandbox.plaid.com';
  }

  private async call<T = any>(path: string, body: Record<string, unknown>): Promise<T> {
    let res: Response;
    try {
      res = await fetch(this.base + path, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'Plaid-Version': '2020-09-14' },
        body: JSON.stringify({ client_id: this.cfg.clientId, secret: this.cfg.secret, ...body }),
        signal: timeout(30_000),
      });
    } catch {
      throw new ProviderError('Could not reach Plaid. Try again in a minute.');
    }
    const json: any = await res.json().catch(() => ({}));
    if (!res.ok) {
      const code = String(json.error_code || '');
      const msg = json.display_message || json.error_message || 'Plaid returned an error.';
      throw new ProviderError(msg, REAUTH.has(code) ? 'reauth' : 'error', code);
    }
    return json as T;
  }

  /** Link token for a new connection, or for "update mode" when the bank needs you to sign in again. */
  async linkToken(userId: string, accessToken?: string) {
    const r = await this.call<{ link_token: string; expiration: string }>('/link/token/create', {
      client_name: 'Pushback',
      language: 'en',
      country_codes: this.cfg.countryCodes.split(',').map((s) => s.trim()).filter(Boolean),
      user: { client_user_id: userId },
      ...(accessToken ? { access_token: accessToken } : { products: ['transactions'], transactions: { days_requested: MAX_HISTORY_DAYS } }),
    });
    return { linkToken: r.link_token, expiration: r.expiration };
  }

  async exchange(publicToken: string) {
    const r = await this.call<{ access_token: string; item_id: string }>('/item/public_token/exchange', { public_token: publicToken });
    return { accessToken: r.access_token, itemId: r.item_id };
  }

  async sync(accessToken: string, cursor: string | null): Promise<SyncResult> {
    const out: SyncResult = { accounts: [], added: [], modified: [], removed: [], cursor };
    let next = cursor || undefined;
    for (let page = 0; page < 50; page++) {
      const r = await this.call<any>('/transactions/sync', {
        access_token: accessToken, cursor: next, count: 500, options: { include_original_description: true },
      });
      out.added.push(...r.added.map(mapTx));
      out.modified.push(...r.modified.map(mapTx));
      out.removed.push(...r.removed.map((t: any) => t.transaction_id));
      next = r.next_cursor;
      if (!r.has_more) break;
    }
    out.cursor = next ?? null;
    const acc = await this.call<any>('/accounts/get', { access_token: accessToken });
    out.accounts = acc.accounts.map((a: any) => ({
      externalId: a.account_id, name: a.official_name || a.name || 'Account', mask: a.mask ?? null, type: a.subtype || a.type || null,
      currency: a.balances?.iso_currency_code ?? null, balance: typeof a.balances?.current === 'number' ? a.balances.current : null,
    }));
    return out;
  }

  async remove(accessToken: string) {
    await this.call('/item/remove', { access_token: accessToken }).catch(() => undefined);
  }
}

function mapTx(t: any): ProviderTx {
  // Keep the raw bank descriptor (what the engine matches on) and Plaid's cleaned merchant name.
  const parts = [t.original_description || t.name, t.merchant_name].filter(Boolean);
  const description = [...new Set(parts)].join(' · ').slice(0, 300);
  return {
    externalId: t.transaction_id, accountExternalId: t.account_id ?? null, postedOn: t.date,
    description, amount: Number(t.amount), pending: !!t.pending, // Plaid: positive = money out, same as ours
  };
}
