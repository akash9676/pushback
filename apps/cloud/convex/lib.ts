import { ConvexError } from 'convex/values';
import type { Doc } from './_generated/dataModel';
import type { QueryCtx } from './_generated/server';

// ── Errors the web app shows as-is (status + code mirror the self-hosted API) ──
export const fail = (status: number, message: string, code = 'error'): never => { throw new ConvexError({ status, message, code }); };

// ── Who is calling ─────────────────────────────────────────────────────────────
export async function currentUser(ctx: QueryCtx) {
  const id = await ctx.auth.getUserIdentity();
  if (!id) return null;
  return ctx.db.query('users').withIndex('by_workos', (q) => q.eq('workosId', id.subject)).unique();
}
export async function requireUser(ctx: QueryCtx) {
  const u = await currentUser(ctx);
  return u ?? fail(401, 'Please sign in.', 'unauthorized');
}

// ── Plans (same rules as apps/api/src/lib/plan.ts) ─────────────────────────────
export const billingEnabled = () => !!(process.env.STRIPE_SECRET_KEY && process.env.STRIPE_WEBHOOK_SECRET && process.env.STRIPE_PRICE_MONTHLY);
export const isPro = (u: Doc<'users'>) => !billingEnabled() || u.plan === 'pro';
export const freeConnections = () => Number(process.env.FREE_CONNECTIONS ?? 1);
export const connectionLimit = (u: Doc<'users'>) => (isPro(u) ? 25 : freeConnections());
export function requirePro(u: Doc<'users'>, feature: string) {
  if (!isPro(u)) fail(402, `${feature} is part of Pushback Pro.`, 'plan_required');
}

export function publicUser(u: Doc<'users'>) {
  return {
    id: u._id, email: u.email, name: u.name, currency: u.currency, preferences: u.preferences,
    hasPassword: false, workos: true, emailVerified: true, calendar: !!u.calendarToken,
    createdAt: new Date(u._creationTime).toISOString(),
    plan: {
      tier: isPro(u) ? ('pro' as const) : ('free' as const),
      billing: billingEnabled(),
      status: u.planStatus ?? null,
      renewsAt: u.planRenewsAt ? new Date(u.planRenewsAt).toISOString() : null,
      cancelsAtPeriodEnd: u.planCancelsAtPeriodEnd,
      canManage: !!u.stripeCustomerId,
      connectionLimit: connectionLimit(u),
    },
  };
}

// ── Crypto (Web Crypto only: works in Convex's default runtime) ────────────────
const enc = new TextEncoder();
const b64 = (b: Uint8Array) => btoa(String.fromCharCode(...b));
const unb64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

export async function sha256(s: string) {
  const d = new Uint8Array(await crypto.subtle.digest('SHA-256', enc.encode(s)));
  return [...d].map((x) => x.toString(16).padStart(2, '0')).join('');
}
export function randomToken(bytes = 24) {
  const b = crypto.getRandomValues(new Uint8Array(bytes));
  return b64(b).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/** AES-256-GCM for bank access tokens. ENCRYPTION_KEY (64 hex chars) lives only in the Convex env. */
async function key() {
  const hex = process.env.ENCRYPTION_KEY || '';
  if (!/^[0-9a-fA-F]{64}$/.test(hex)) throw new Error('ENCRYPTION_KEY must be set to 64 hex characters (openssl rand -hex 32).');
  const raw = Uint8Array.from(hex.match(/../g)!, (h) => parseInt(h, 16));
  return crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt', 'decrypt']);
}
export async function seal(plain: string) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await key(), enc.encode(plain)));
  return `v1:${b64(iv)}:${b64(ct)}`;
}
export async function open(sealed: string) {
  const [v, iv, ct] = sealed.split(':');
  if (v !== 'v1') throw new Error('Unknown secret format.');
  const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(iv) }, await key(), unb64(ct));
  return new TextDecoder().decode(pt);
}

export const accountLabel = (a: { name: string; mask: string | null } | undefined) => (a ? `${a.name}${a.mask ? ' ••' + a.mask : ''}` : null);
export const dayNumber = (ms = Date.now()) => Math.floor(ms / 86_400_000);
