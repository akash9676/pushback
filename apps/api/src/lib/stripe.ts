import { timeout } from '../providers/types.js';

/**
 * The few Stripe calls Pushback needs, over plain HTTPS (no SDK, so no extra dependency surface).
 * Card details never touch this server: people pay on Stripe's hosted Checkout page.
 */
export interface StripeSubscription {
  id: string;
  customer: string;
  status: string;
  cancel_at_period_end: boolean;
  current_period_end?: number;
  items?: { data: { current_period_end?: number }[] };
  metadata?: Record<string, string>;
}

export class Stripe {
  constructor(private key: string, private base = 'https://api.stripe.com/v1') {}

  private async call<T>(method: 'GET' | 'POST' | 'DELETE', path: string, params?: Record<string, string>): Promise<T> {
    const body = params ? new URLSearchParams(params).toString() : undefined;
    const res = await fetch(this.base + path, {
      method,
      headers: { authorization: `Bearer ${this.key}`, ...(body ? { 'content-type': 'application/x-www-form-urlencoded' } : {}) },
      body,
      signal: timeout(15_000),
    });
    const json = (await res.json().catch(() => ({}))) as any;
    if (!res.ok) throw new Error(`Stripe ${path}: ${json?.error?.message || res.status}`);
    return json as T;
  }

  createCustomer(email: string, userId: string) {
    return this.call<{ id: string }>('POST', '/customers', { email, 'metadata[user_id]': userId });
  }

  checkout(i: { customer: string; price: string; userId: string; successUrl: string; cancelUrl: string }) {
    return this.call<{ url: string }>('POST', '/checkout/sessions', {
      mode: 'subscription',
      customer: i.customer,
      client_reference_id: i.userId,
      'line_items[0][price]': i.price,
      'line_items[0][quantity]': '1',
      'subscription_data[metadata][user_id]': i.userId,
      allow_promotion_codes: 'true',
      success_url: i.successUrl,
      cancel_url: i.cancelUrl,
    });
  }

  portal(customer: string, returnUrl: string) {
    return this.call<{ url: string }>('POST', '/billing_portal/sessions', { customer, return_url: returnUrl });
  }

  /** Immediately ends a subscription. Used when someone deletes their account: no orphaned charges. */
  cancelSubscription(id: string) {
    return this.call<StripeSubscription>('DELETE', `/subscriptions/${encodeURIComponent(id)}`);
  }

  subscription(id: string) {
    return this.call<StripeSubscription>('GET', `/subscriptions/${encodeURIComponent(id)}`);
  }
}

/**
 * Verifies the Stripe-Signature header (HMAC-SHA256 over "timestamp.body") and returns the event.
 * Returns null for anything forged, replayed (older than 5 minutes) or malformed.
 * Web Crypto only, so it runs the same on Node and in Convex.
 */
export async function verifyWebhook(raw: Uint8Array, header: string | null | undefined, secret: string, now = Date.now()) {
  if (!header) return null;
  const parts = header.split(',').map((p) => p.split('=') as [string, string]);
  const t = Number(parts.find(([k]) => k === 't')?.[1]);
  const sigs = parts.filter(([k]) => k === 'v1').map(([, v]) => v);
  if (!Number.isFinite(t) || !sigs.length || Math.abs(now / 1000 - t) > 300) return null;
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const signed = new Uint8Array(await crypto.subtle.sign('HMAC', key, concat(new TextEncoder().encode(`${t}.`), raw)));
  if (!sigs.some((s) => equal(fromHex(s), signed))) return null;
  try { return JSON.parse(new TextDecoder().decode(raw)) as { id: string; type: string; data: { object: any } }; } catch { return null; }
}

const concat = (a: Uint8Array, b: Uint8Array) => { const o = new Uint8Array(a.length + b.length); o.set(a); o.set(b, a.length); return o; };
const fromHex = (h: string) => (/^[0-9a-f]+$/i.test(h) && h.length % 2 === 0 ? Uint8Array.from(h.match(/../g)!, (x) => parseInt(x, 16)) : new Uint8Array());
/** Constant-time compare: the time taken doesn't reveal how many bytes matched. */
function equal(a: Uint8Array, b: Uint8Array) {
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a[i] ^ b[i];
  return d === 0;
}

/** Statuses where the person keeps Pro. past_due keeps access while Stripe retries the card. */
export const PRO_STATUSES = new Set(['active', 'trialing', 'past_due']);
export const periodEnd = (s: StripeSubscription) => s.current_period_end ?? s.items?.data?.[0]?.current_period_end ?? null;
