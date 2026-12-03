import { z } from 'zod';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

// Load a .env from the repo root or the api folder if present (real env vars win).
for (const f of [resolve(process.cwd(), '.env'), resolve(process.cwd(), '../../.env')]) {
  if (!existsSync(f)) continue;
  for (const line of readFileSync(f, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
    if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
  }
}

const bool = z.enum(['true', 'false', '1', '0', 'yes', 'no']).transform((v) => ['true', '1', 'yes'].includes(v));

const schema = z.object({
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
  PORT: z.coerce.number().int().default(8080),
  HOST: z.string().default('0.0.0.0'),
  /** postgres://… for PostgreSQL. Leave empty to use the embedded database in DATA_DIR. */
  DATABASE_URL: z.string().default(''),
  DATA_DIR: z.string().default('./data'),
  /** 64 hex chars (32 bytes). Encrypts bank credentials at rest. If unset, one is generated into DATA_DIR on first start. */
  ENCRYPTION_KEY: z.string().regex(/^[0-9a-fA-F]{64}$/, 'ENCRYPTION_KEY must be 64 hex characters (run: openssl rand -hex 32)').optional(),
  PUBLIC_URL: z.string().url().optional(),
  /** Set when running behind a reverse proxy you control (e.g. "1" for one hop, or an IP list). */
  TRUST_PROXY: z.string().optional(),
  SECURE_COOKIES: bool.optional(),
  ALLOW_SIGNUP: bool.default(true),
  ENABLE_DEMO: bool.default(true),
  SYNC_HOURS: z.coerce.number().min(0).default(6),
  WEB_DIST: z.string().optional(),
  PLAID_CLIENT_ID: z.string().default(''),
  PLAID_SECRET: z.string().default(''),
  PLAID_ENV: z.enum(['sandbox', 'production']).default('sandbox'),
  PLAID_COUNTRY_CODES: z.string().default('US,CA'),
  /** WorkOS AuthKit (hosted sign-in: passkeys, Google/GitHub, magic links, MFA). Free up to 1M users. */
  WORKOS_CLIENT_ID: z.string().default(''),
  WORKOS_API_KEY: z.string().default(''),
  WORKOS_REDIRECT_URI: z.string().url().optional(),
  /** Built-in email + password sign-in (works fully offline). */
  PASSWORD_LOGIN: bool.default(true),
  /**
   * Enable Banking (Europe: ~2,500 banks in 29 countries via PSD2). Free for your own accounts:
   * create an application at enablebanking.com, link your accounts in its control panel, and set
   * the application id and its private key (PEM; literal \n, base64, or a file path all work).
   */
  ENABLE_BANKING_APP_ID: z.string().default(''),
  ENABLE_BANKING_PRIVATE_KEY: z.string().default(''),
  ENABLE_BANKING_PRIVATE_KEY_FILE: z.string().default(''),
  /** Defaults to PUBLIC_URL + /api/connections/enablebanking/callback. Must be allowed in the application. */
  ENABLE_BANKING_REDIRECT_URL: z.string().url().optional(),
  /** Daily exchange rates (ECB, via Frankfurter: free, no key). Empty = use the built-in rates. */
  RATES_URL: z.string().default('https://api.frankfurter.dev/v1/latest?base=EUR'),
  /** Hosts a SimpleFIN setup token may point at. The server calls this URL, so it is allowlisted. */
  SIMPLEFIN_ALLOWED_HOSTS: z.string().default('bridge.simplefin.org,beta-bridge.simplefin.org'),
  /**
   * Paid hosting (optional). Leave these empty when self-hosting: every feature is unlocked.
   * When set, accounts start on the free plan and Pro is sold through Stripe Checkout.
   */
  STRIPE_SECRET_KEY: z.string().default(''),
  STRIPE_WEBHOOK_SECRET: z.string().default(''),
  STRIPE_PRICE_MONTHLY: z.string().default(''),
  STRIPE_PRICE_YEARLY: z.string().default(''),
  /** Shown on the pricing card; Stripe is the source of truth for what's charged. */
  PRO_PRICE_MONTHLY_LABEL: z.string().default('$4'),
  PRO_PRICE_YEARLY_LABEL: z.string().default('$36'),
  FREE_CONNECTIONS: z.coerce.number().int().min(0).default(1),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
});

export type Env = z.infer<typeof schema>;

export function loadEnv(overrides: Record<string, string | undefined> = {}): Env {
  const parsed = schema.safeParse({ ...process.env, ...overrides });
  if (!parsed.success) {
    const msg = parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('\n');
    throw new Error(`Invalid configuration:\n${msg}`);
  }
  const env = parsed.data;
  if (!env.PASSWORD_LOGIN && !(env.WORKOS_CLIENT_ID && env.WORKOS_API_KEY)) {
    throw new Error('No way to sign in: set WORKOS_CLIENT_ID and WORKOS_API_KEY, or leave PASSWORD_LOGIN on.');
  }
  if (env.STRIPE_SECRET_KEY && !(env.STRIPE_WEBHOOK_SECRET && env.STRIPE_PRICE_MONTHLY)) {
    throw new Error('Billing is half set up: STRIPE_SECRET_KEY needs STRIPE_WEBHOOK_SECRET and STRIPE_PRICE_MONTHLY too.');
  }
  return env;
}

export const workosEnabled = (env: Env) => !!(env.WORKOS_CLIENT_ID && env.WORKOS_API_KEY);
export const plaidEnabled = (env: Env) => !!(env.PLAID_CLIENT_ID && env.PLAID_SECRET);
export const enableBankingEnabled = (env: Env) => !!(env.ENABLE_BANKING_APP_ID && (env.ENABLE_BANKING_PRIVATE_KEY || env.ENABLE_BANKING_PRIVATE_KEY_FILE));
/** Billing on = this is a paid hosted instance. Off (the default) = self-hosted, everything unlocked. */
export const billingEnabled = (env: Env) => !!(env.STRIPE_SECRET_KEY && env.STRIPE_WEBHOOK_SECRET && env.STRIPE_PRICE_MONTHLY);
