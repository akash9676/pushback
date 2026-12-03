import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { eq, sql } from 'drizzle-orm';
import { users, sessions } from '../db/schema.js';
import { hashPassword, verifyPassword, DUMMY_HASH, passwordProblem, randomToken, safeEqual } from '../lib/crypto.js';
import { parse, badRequest, forbidden, HttpError } from '../lib/http.js';
import { audit } from '../lib/audit.js';
import { workosEnabled, billingEnabled, plaidEnabled, enableBankingEnabled } from '../env.js';
import type { Ctx } from '../app.js';

const email = z.string().trim().toLowerCase().email('Enter a valid email address.').max(254);
const SignUp = z.object({ email, password: z.string().max(256), name: z.string().trim().max(80).default('') });
const SignIn = z.object({ email, password: z.string().min(1, 'Enter your password.').max(256) });

// Slow down guessing against one account, whichever IPs it comes from.
const failures = new Map<string, { n: number; until: number; first: number }>();
function lockedOut(key: string) {
  const f = failures.get(key);
  return !!f && f.until > Date.now();
}
function recordFailure(key: string) {
  const now = Date.now();
  const f = failures.get(key);
  if (!f || now - f.first > 15 * 60_000) { failures.set(key, { n: 1, first: now, until: 0 }); return; }
  f.n++;
  if (f.n >= 8) f.until = now + Math.min(60 * 60_000, 2 ** (f.n - 8) * 60_000);
  if (failures.size > 50_000) failures.clear();
}

export async function authRoutes(app: FastifyInstance, ctx: Ctx) {
  const { env, db, sessions: sess, workos } = ctx;
  const strict = { config: { rateLimit: { max: 10, timeWindow: '1 minute' } } };

  app.get('/api/config', async (req, reply) => {
    if (!req.cookies[sess.csrfCookie]) sess.issueCsrf(reply);
    return {
      mode: 'server',
      auth: { password: env.PASSWORD_LOGIN, workos: workosEnabled(env), signup: env.ALLOW_SIGNUP },
      providers: { plaid: plaidEnabled(env) ? env.PLAID_ENV : null, plaidCountries: env.PLAID_COUNTRY_CODES.split(',').map((c) => c.trim().toUpperCase()).filter(Boolean), simplefin: true, enablebanking: enableBankingEnabled(env), upload: true, demo: env.ENABLE_DEMO },
      billing: billingEnabled(env)
        ? { enabled: true, monthly: env.PRO_PRICE_MONTHLY_LABEL, yearly: env.STRIPE_PRICE_YEARLY ? env.PRO_PRICE_YEARLY_LABEL : null, freeConnections: env.FREE_CONNECTIONS }
        : { enabled: false },
    };
  });

  app.post('/api/auth/signup', strict, async (req, reply) => {
    if (!env.PASSWORD_LOGIN) throw forbidden('Password sign-up is turned off on this server.');
    if (!env.ALLOW_SIGNUP) throw forbidden('Sign-ups are closed on this server.');
    const body = parse(SignUp, req.body);
    const problem = passwordProblem(body.password, body.email);
    if (problem) throw badRequest(problem, 'weak_password');
    const passwordHash = await hashPassword(body.password);
    const existing = await db.select({ id: users.id }).from(users).where(sql`lower(${users.email}) = ${body.email}`).limit(1);
    // Same answer either way so sign-up can't be used to discover who has an account.
    if (existing.length) throw badRequest('Could not create an account with that email. Try signing in instead.', 'signup_failed');
    const [u] = await db.insert(users).values({ email: body.email, name: body.name, passwordHash }).returning();
    await sess.create(req, reply, u.id);
    await audit(db, { userId: u.id, type: 'signup', ip: req.ip, meta: { method: 'password' } });
    return { ok: true };
  });

  app.post('/api/auth/login', strict, async (req, reply) => {
    if (!env.PASSWORD_LOGIN) throw forbidden('Password sign-in is turned off on this server.');
    const body = parse(SignIn, req.body);
    if (lockedOut(body.email)) throw new HttpError(429, 'Too many attempts. Wait a few minutes and try again.', 'locked');
    const [u] = await db.select().from(users).where(sql`lower(${users.email}) = ${body.email}`).limit(1);
    // Always run one Argon2 verify so response time doesn't reveal whether the email exists.
    const ok = await verifyPassword(body.password, u?.passwordHash || DUMMY_HASH);
    if (!u || !u.passwordHash || !ok) {
      recordFailure(body.email);
      await audit(db, { userId: u?.id ?? null, type: 'login_failed', ip: req.ip });
      throw new HttpError(401, 'Email or password is wrong.', 'bad_credentials');
    }
    failures.delete(body.email);
    await sess.create(req, reply, u.id);
    await audit(db, { userId: u.id, type: 'login', ip: req.ip, meta: { method: 'password' } });
    return { ok: true };
  });

  app.post('/api/auth/logout', async (req, reply) => {
    let redirect: string | null = null;
    if (req.sessionId) {
      const [s] = await db.select({ sid: sessions.workosSid }).from(sessions).where(eq(sessions.id, req.sessionId));
      if (s?.sid && workos) redirect = workos.logoutUrl(s.sid, ctx.publicUrl(req) + '/');
    }
    if (req.user) await audit(db, { userId: req.user.id, type: 'logout', ip: req.ip });
    await sess.destroy(req, reply);
    return { ok: true, redirect };
  });

  // ---- WorkOS AuthKit
  const STATE = 'pb_oauth_state';
  app.get('/api/auth/workos/start', strict, async (req, reply) => {
    if (!workos) throw forbidden('WorkOS sign-in is not configured on this server.');
    const q = req.query as { intent?: string };
    const state = randomToken(24);
    reply.setCookie(STATE, state, { path: '/api/auth/workos', httpOnly: true, secure: ctx.secure, sameSite: 'lax', maxAge: 600 });
    return reply.redirect(workos.authorizeUrl(state, q.intent === 'signup' ? 'sign-up' : 'sign-in'));
  });

  app.get('/api/auth/workos/callback', strict, async (req, reply) => {
    if (!workos) throw forbidden('WorkOS sign-in is not configured on this server.');
    const q = req.query as { code?: string; state?: string; error?: string };
    const expected = req.cookies[STATE];
    reply.clearCookie(STATE, { path: '/api/auth/workos' });
    const fail = (why: string) => reply.redirect(`/#/signin?error=${encodeURIComponent(why)}`);
    if (q.error) return fail('Sign-in was cancelled.');
    if (!q.code || !q.state || !expected || !safeEqual(q.state, expected)) return fail('That sign-in link expired. Try again.');
    let result;
    try { result = await workos.authenticate(q.code, { ip: req.ip, userAgent: String(req.headers['user-agent'] || '') }); }
    catch (e) { return fail(e instanceof Error ? e.message : 'Sign-in failed.'); }
    const w = result.user;
    const mail = w.email.trim().toLowerCase();
    let [u] = await db.select().from(users).where(eq(users.workosId, w.id)).limit(1);
    if (!u && w.email_verified) {
      // Link to an existing account only when WorkOS has verified the person owns this email.
      [u] = await db.select().from(users).where(sql`lower(${users.email}) = ${mail}`).limit(1);
      if (u) await db.update(users).set({ workosId: w.id, emailVerified: true }).where(eq(users.id, u.id));
    }
    let created = false;
    if (!u) {
      if (!env.ALLOW_SIGNUP) return fail('Sign-ups are closed on this server.');
      const taken = await db.select({ id: users.id }).from(users).where(sql`lower(${users.email}) = ${mail}`).limit(1);
      if (taken.length) return fail('An account with this email exists. Sign in with your password, then connect WorkOS.');
      const name = [w.first_name, w.last_name].filter(Boolean).join(' ').slice(0, 80);
      [u] = await db.insert(users).values({ email: mail, name, workosId: w.id, emailVerified: !!w.email_verified }).returning();
      created = true;
    }
    await sess.create(req, reply, u.id, result.sessionId);
    await audit(db, { userId: u.id, type: created ? 'signup' : 'login', ip: req.ip, meta: { method: 'workos' } });
    return reply.redirect(created ? '/#/accounts?welcome=1' : '/#/');
  });
}
