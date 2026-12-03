import type { Api, Config, Connection, SessionInfo, ActivityEvent, SyncResult, User, Insights, ManualSubscription, UploadInput, UploadResult, Bank } from './types';
import { ApiError } from './types';

function csrf() {
  const m = document.cookie.match(/(?:^|;\s*)(?:__Host-)?pb_csrf=([^;]+)/);
  return m ? decodeURIComponent(m[1]) : '';
}

async function req<T>(method: string, url: string, body?: unknown): Promise<T> {
  const headers: Record<string, string> = { accept: 'application/json' };
  if (method !== 'GET') headers['x-csrf-token'] = csrf();
  if (body !== undefined) headers['content-type'] = 'application/json';
  let res: Response;
  try {
    res = await fetch(url, { method, headers, credentials: 'same-origin', body: body === undefined ? undefined : JSON.stringify(body) });
  } catch {
    throw new ApiError(0, 'Can’t reach the server. Check your connection.', 'offline');
  }
  if (res.status === 204) return undefined as T;
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(res.status, data.error || `Request failed (${res.status}).`, data.code);
  return data as T;
}

/** Talks to a self-hosted Pushback server. */
export class HttpApi implements Api {
  private configured: Promise<Config> | null = null;
  config() { return (this.configured ??= req<Config>('GET', '/api/config')); }
  async me() {
    await this.config(); // guarantees the CSRF cookie exists before any write
    try { return (await req<{ user: User }>('GET', '/api/me')).user; }
    catch (e) { if (e instanceof ApiError && e.status === 401) return null; throw e; }
  }
  async signUp(i: { email: string; password: string; name?: string }) { await req('POST', '/api/auth/signup', i); }
  async signIn(i: { email: string; password: string }) { await req('POST', '/api/auth/login', i); }
  signOut() { return req<{ redirect?: string | null }>('POST', '/api/auth/logout'); }
  workosUrl(intent: 'signin' | 'signup') { return `/api/auth/workos/start?intent=${intent}`; }
  async updateProfile(patch: { name?: string; currency?: string; preferences?: User['preferences'] }) { return (await req<{ user: User }>('PATCH', '/api/me', patch)).user; }
  async changePassword(current: string | undefined, next: string) { await req('POST', '/api/me/password', { current, next }); }
  async sessions() { return (await req<{ sessions: SessionInfo[] }>('GET', '/api/me/sessions')).sessions; }
  async revokeSession(id: string) { await req('DELETE', `/api/me/sessions/${encodeURIComponent(id)}`); }
  async revokeOtherSessions() { return (await req<{ count: number }>('POST', '/api/me/sessions/revoke-others')).count; }
  async activity() { return (await req<{ events: ActivityEvent[] }>('GET', '/api/me/activity')).events; }

  async connections() { return (await req<{ connections: Connection[] }>('GET', '/api/connections')).connections; }
  linkDemo() { return req<SyncResult>('POST', '/api/connections/demo'); }
  plaidLinkToken(connectionId?: string) { return req<{ linkToken: string }>('POST', '/api/connections/plaid/link-token', { connectionId }); }
  plaidExchange(publicToken: string, institution: string) { return req<SyncResult>('POST', '/api/connections/plaid/exchange', { publicToken, institution }); }
  linkSimpleFin(setupToken: string) { return req<SyncResult>('POST', '/api/connections/simplefin', { setupToken }); }
  uploadStatement(input: UploadInput) { return req<UploadResult>('POST', '/api/connections/upload', input); }
  async banks(country: string) { return (await req<{ banks: Bank[] }>('GET', `/api/connections/enablebanking/banks?country=${encodeURIComponent(country)}`)).banks; }
  startBankLink(input: { country: string; bank: string; maxConsentDays?: number; connectionId?: string }) { return req<{ url: string }>('POST', '/api/connections/enablebanking/start', input); }
  sync(id: string) { return req<SyncResult>('POST', `/api/connections/${id}/sync`); }
  async unlink(id: string) { await req('DELETE', `/api/connections/${id}`); }

  insights() { return req<Insights>('GET', '/api/insights'); }
  async setAction(key: string, patch: object) { await req('PUT', `/api/actions/${encodeURIComponent(key)}`, patch); }
  async clearAction(key: string) { await req('DELETE', `/api/actions/${encodeURIComponent(key)}`); }
  async addTrial(t: { name: string; endsOn: string; price?: number | null }) { await req('POST', '/api/trials', t); }
  async removeTrial(id: string) { await req('DELETE', `/api/trials/${id}`); }
  async addManual(s: Omit<ManualSubscription, 'id'>) { await req('POST', '/api/manual', s); }
  async removeManual(id: string) { await req('DELETE', `/api/manual/${id}`); }

  createCalendarFeed() { return req<{ url: string }>('POST', '/api/me/calendar'); }
  async disableCalendarFeed() { await req('DELETE', '/api/me/calendar'); }
  async exportData() {
    const res = await fetch('/api/me/export', { credentials: 'same-origin' });
    if (!res.ok) throw new ApiError(res.status, 'Export failed.');
    return res.blob();
  }
  async checkout(interval: 'month' | 'year') { return req<{ url: string }>('POST', '/api/billing/checkout', { interval }); }
  async billingPortal() { return req<{ url: string }>('POST', '/api/billing/portal'); }
  async deleteAccount(confirm: string, password?: string) { await req('DELETE', '/api/me', { confirm, password }); }
}
