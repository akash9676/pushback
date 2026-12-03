import Fastify, { type FastifyRequest } from 'fastify';
import cookie from '@fastify/cookie';
import compress from '@fastify/compress';
import helmet from '@fastify/helmet';
import rateLimit from '@fastify/rate-limit';
import fstatic from '@fastify/static';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomBytes } from 'node:crypto';
import { workosEnabled, plaidEnabled, billingEnabled, enableBankingEnabled, type Env } from './env.js';
import type { DB } from './db/index.js';
import { Vault } from './lib/crypto.js';
import { HttpError } from './lib/http.js';
import { Sessions } from './lib/session.js';
import { WorkOS } from './lib/workos.js';
import { Stripe } from './lib/stripe.js';
import { Plaid } from './providers/plaid.js';
import { SimpleFIN } from './providers/simplefin.js';
import { EnableBanking } from './providers/enablebanking.js';
import { authRoutes } from './routes/auth.js';
import { meRoutes } from './routes/me.js';
import { connectionRoutes } from './routes/connections.js';
import { dataRoutes } from './routes/data.js';
import { billingRoutes, WEBHOOK_PATH } from './routes/billing.js';

export interface Ctx {
  env: Env; db: DB; sessions: Sessions; vault: Vault; plaid: Plaid | null; simplefin: SimpleFIN; enablebanking: EnableBanking | null;
  workos: WorkOS | null; stripe: Stripe | null;
  secure: boolean; publicUrl: (req: FastifyRequest) => string;
}

const here = dirname(fileURLToPath(import.meta.url));

/** The key that encrypts bank credentials: ENCRYPTION_KEY, or one generated once into DATA_DIR (back it up). */
function encryptionKey(env: Env): Buffer {
  if (env.ENCRYPTION_KEY) return Buffer.from(env.ENCRYPTION_KEY, 'hex');
  if (env.DATABASE_URL === 'memory://') return randomBytes(32);
  const file = resolve(env.DATA_DIR, 'encryption.key');
  if (existsSync(file)) return Buffer.from(readFileSync(file, 'utf8').trim(), 'hex');
  mkdirSync(env.DATA_DIR, { recursive: true });
  const key = randomBytes(32);
  writeFileSync(file, key.toString('hex'), { mode: 0o600 });
  console.warn(`[pushback] Generated an encryption key at ${file}. Back it up, or set ENCRYPTION_KEY: without it, linked banks must be re-linked.`);
  return key;
}

/** Never log secrets that travel in URLs (calendar tokens, OAuth codes). */
function safeUrl(url: string) {
  return url.replace(/\?.*$/, (q) => (q.length > 1 ? '?…' : '')).replace(/^\/cal\/[^/]+/, '/cal/[token]');
}

export async function buildApp(env: Env, db: DB, deps: { stripe?: Stripe } = {}) {
  const secure = env.SECURE_COOKIES ?? (env.PUBLIC_URL ? env.PUBLIC_URL.startsWith('https://') : env.NODE_ENV === 'production');
  const app = Fastify({
    // A hop count ("1") or an address list; fastify/proxy-addr accept both at runtime.
    trustProxy: (env.TRUST_PROXY ? (/^\d+$/.test(env.TRUST_PROXY) ? Number(env.TRUST_PROXY) : env.TRUST_PROXY) : false) as unknown as string,
    bodyLimit: 1_000_000,
    logger: {
      level: env.NODE_ENV === 'test' ? 'silent' : env.LOG_LEVEL,
      redact: { paths: ['req.headers.cookie', 'req.headers.authorization', 'req.headers["x-csrf-token"]', 'res.headers["set-cookie"]'], remove: true },
      serializers: {
        req: (r: FastifyRequest) => ({ method: r.method, url: safeUrl(r.url), ip: r.ip }),
      },
    },
  });

  const publicUrl = (req: FastifyRequest) => env.PUBLIC_URL?.replace(/\/$/, '') || `${req.protocol}://${req.host}`;
  const ctx: Ctx = {
    env, db, secure, publicUrl,
    sessions: new Sessions(db, secure),
    vault: new Vault(encryptionKey(env)),
    plaid: plaidEnabled(env) ? new Plaid({ clientId: env.PLAID_CLIENT_ID, secret: env.PLAID_SECRET, env: env.PLAID_ENV, countryCodes: env.PLAID_COUNTRY_CODES }) : null,
    stripe: deps.stripe ?? (billingEnabled(env) ? new Stripe(env.STRIPE_SECRET_KEY) : null),
    simplefin: new SimpleFIN(env.SIMPLEFIN_ALLOWED_HOSTS),
    enablebanking: enableBankingEnabled(env) ? new EnableBanking({
      appId: env.ENABLE_BANKING_APP_ID,
      privateKey: env.ENABLE_BANKING_PRIVATE_KEY || readFileSync(resolve(env.ENABLE_BANKING_PRIVATE_KEY_FILE), 'utf8'),
      redirectUrl: env.ENABLE_BANKING_REDIRECT_URL || `${(env.PUBLIC_URL || `http://localhost:${env.PORT}`).replace(/\/$/, '')}/api/connections/enablebanking/callback`,
    }) : null,
    workos: workosEnabled(env)
      ? new WorkOS(env, env.WORKOS_REDIRECT_URI || `${(env.PUBLIC_URL || `http://localhost:${env.PORT}`).replace(/\/$/, '')}/api/auth/workos/callback`)
      : null,
  };

  await app.register(compress, { threshold: 1024, encodings: ['br', 'gzip'] });
  await app.register(cookie);
  await app.register(helmet, {
    contentSecurityPolicy: {
      useDefaults: false,
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'", 'https://cdn.plaid.com'],
        frameSrc: ['https://cdn.plaid.com'],
        connectSrc: ["'self'", 'https://*.plaid.com'],
        imgSrc: ["'self'", 'data:'],
        styleSrc: ["'self'", "'unsafe-inline'"],
        fontSrc: ["'self'"],
        objectSrc: ["'none'"],
        baseUri: ["'self'"],
        formAction: ["'self'"],
        frameAncestors: ["'none'"],
        ...(secure ? { upgradeInsecureRequests: [] } : {}),
      },
    },
    strictTransportSecurity: secure ? { maxAge: 31536000, includeSubDomains: true } : false,
    crossOriginEmbedderPolicy: false,
    referrerPolicy: { policy: 'no-referrer' },
  });
  await app.register(rateLimit, { global: true, max: 300, timeWindow: '1 minute' });

  // Resolve the signed-in user, and enforce CSRF + same-origin on anything that changes state.
  app.addHook('onRequest', async (req) => {
    if (!req.url.startsWith('/api/')) return;
    if (req.url === WEBHOOK_PATH) return; // authenticated by Stripe's signature instead of a session
    await ctx.sessions.load(req);
    if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return;
    const origin = req.headers.origin;
    if (origin && origin !== publicUrl(req)) throw new HttpError(403, 'Cross-site request blocked.', 'bad_origin');
    ctx.sessions.checkCsrf(req);
  });
  app.addHook('onSend', async (req, reply) => {
    if (req.url.startsWith('/api/')) reply.header('cache-control', reply.getHeader('cache-control') || 'no-store');
  });

  app.setErrorHandler((err: any, req, reply) => {
    if (err instanceof HttpError) return reply.status(err.status).send({ error: err.message, code: err.code });
    if (err.statusCode === 429) return reply.status(429).send({ error: 'Too many requests. Slow down a little.', code: 'rate_limited' });
    if (err.validation || err.statusCode === 400 || err.statusCode === 413 || err.statusCode === 415) {
      return reply.status(err.statusCode || 400).send({ error: 'That request was not valid.', code: 'bad_request' });
    }
    req.log.error({ err }, 'unhandled error');
    return reply.status(500).send({ error: 'Something went wrong on our side.', code: 'server_error' });
  });

  app.get('/api/health', async () => ({ ok: true }));
  await authRoutes(app, ctx);
  await meRoutes(app, ctx);
  await connectionRoutes(app, ctx);
  await dataRoutes(app, ctx);
  await billingRoutes(app, ctx);

  // The web app (built by apps/web). Hashed assets cache forever; index.html never does.
  const dist = env.WEB_DIST ? resolve(env.WEB_DIST) : resolve(here, '../../web/dist');
  if (existsSync(resolve(dist, 'index.html'))) {
    await app.register(fstatic, {
      root: dist, index: ['index.html'], wildcard: false,
      setHeaders: (res, path) => {
        const value = /[\\/]assets[\\/]/.test(path) ? 'public, max-age=31536000, immutable' : 'no-cache';
        const r = res as unknown as { header?: (k: string, v: string) => void; setHeader?: (k: string, v: string) => void };
        if (typeof r.header === 'function') r.header('cache-control', value); else r.setHeader?.('cache-control', value);
      },
    });
    app.setNotFoundHandler((req, reply) => {
      if (req.method === 'GET' && !req.url.startsWith('/api/') && !req.url.startsWith('/cal/')) return reply.header('cache-control', 'no-cache').sendFile('index.html');
      return reply.status(404).send({ error: 'Not found.', code: 'not_found' });
    });
  }

  return { app, ctx };
}
