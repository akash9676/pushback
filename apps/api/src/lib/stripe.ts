import { createHmac, timingSafeEqual } from 'node:crypto';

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
      signal: AbortSignal.timeout(15_000),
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
 */
export function verifyWebhook(raw: Buffer, header: string | undefined, secret: string, now = Date.now()) {
  if (!header) return null;
  const parts = header.split(',').map((p) => p.split('=') as [string, string]);
  const t = Number(parts.find(([k]) => k === 't')?.[1]);
  const sigs = parts.filter(([k]) => k === 'v1').map(([, v]) => v);
  if (!Number.isFinite(t) || !sigs.length || Math.abs(now / 1000 - t) > 300) return null;
  const expected = createHmac('sha256', secret).update(`${t}.`).update(raw).digest();
  const ok = sigs.some((s) => {
    const got = Buffer.from(s, 'hex');
    return got.length === expected.length && timingSafeEqual(got, expected);
  });
  if (!ok) return null;
  try { return JSON.parse(raw.toString('utf8')) as { id: string; type: string; data: { object: any } }; } catch { return null; }
}

/** Statuses where the person keeps Pro. past_due keeps access while Stripe retries the card. */
export const PRO_STATUSES = new Set(['active', 'trialing', 'past_due']);
export const periodEnd = (s: StripeSubscription) => s.current_period_end ?? s.items?.data?.[0]?.current_period_end ?? null;
