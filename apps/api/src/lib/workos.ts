// WorkOS AuthKit over plain HTTPS: authorize redirect → code → /user_management/authenticate.
// WorkOS only ever learns who signs in (email, name). Bank data never leaves this server.
import type { Env } from '../env.js';
import { HttpError } from './http.js';

const API = 'https://api.workos.com';

export interface WorkOSUser { id: string; email: string; email_verified: boolean; first_name: string | null; last_name: string | null }

export class WorkOS {
  constructor(private env: Env, private redirectUri: string) {}

  authorizeUrl(state: string, screenHint?: 'sign-in' | 'sign-up') {
    const q = new URLSearchParams({
      client_id: this.env.WORKOS_CLIENT_ID, redirect_uri: this.redirectUri, response_type: 'code', provider: 'authkit', state,
    });
    if (screenHint) q.set('screen_hint', screenHint);
    return `${API}/user_management/authorize?${q}`;
  }

  async authenticate(code: string, meta: { ip: string; userAgent: string }) {
    const res = await fetch(`${API}/user_management/authenticate`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        client_id: this.env.WORKOS_CLIENT_ID, client_secret: this.env.WORKOS_API_KEY,
        grant_type: 'authorization_code', code, ip_address: meta.ip, user_agent: meta.userAgent.slice(0, 300),
      }),
      signal: AbortSignal.timeout(15_000),
    }).catch(() => null);
    if (!res) throw new HttpError(502, 'Could not reach the sign-in service. Try again.');
    const json: any = await res.json().catch(() => ({}));
    if (!res.ok || !json.user) throw new HttpError(401, json.message || 'Sign-in failed. Try again.', 'workos_failed');
    return { user: json.user as WorkOSUser, sessionId: sessionIdFrom(json.access_token) };
  }

  logoutUrl(sessionId: string, returnTo: string) {
    return `${API}/user_management/sessions/logout?${new URLSearchParams({ session_id: sessionId, return_to: returnTo })}`;
  }
}

/** The WorkOS session id (sid claim) so sign-out can end the hosted session too. Token came straight from WorkOS over TLS. */
function sessionIdFrom(accessToken?: string): string | null {
  try {
    const payload = JSON.parse(Buffer.from(String(accessToken).split('.')[1], 'base64url').toString('utf8'));
    return typeof payload.sid === 'string' ? payload.sid : null;
  } catch { return null; }
}
