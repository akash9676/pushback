import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { and, desc, eq, ne } from 'drizzle-orm';
import { users, sessions, connections, accounts, transactions, subscriptionActions, trials, manualSubscriptions, auditEvents } from '../db/schema.js';
import { hashPassword, verifyPassword, passwordProblem, randomToken, sha256 } from '../lib/crypto.js';
import { parse, badRequest, notFound, HttpError } from '../lib/http.js';
import { requireUser } from '../lib/session.js';
import { audit } from '../lib/audit.js';
import { forgetAnalysis } from '../lib/analysis-cache.js';
import { publicPlan, requirePro } from '../lib/plan.js';
import type { Env } from '../env.js';
import type { Ctx } from '../app.js';

const Profile = z.object({
  name: z.string().trim().max(80).optional(),
  /** A display currency, or "auto" for the one most charges are in. */
  currency: z.string().regex(/^([A-Z]{3}|auto)$/).optional(),
  preferences: z.object({
    letterName: z.string().trim().max(120).optional(),
    last4: z.string().regex(/^\d{4}$/, 'Last 4 digits only.').or(z.literal('')).optional(),
    cardType: z.enum(['credit', 'debit']).optional(),
  }).optional(),
});
const Password = z.object({ current: z.string().max(256).optional(), next: z.string().max(256) });
const Delete = z.object({ confirm: z.string().trim().toLowerCase(), password: z.string().max(256).optional() });

export function publicUser(u: typeof users.$inferSelect, env: Env) {
  return {
    id: u.id, email: u.email, name: u.name, currency: u.currency, preferences: u.preferences,
    hasPassword: !!u.passwordHash, workos: !!u.workosId, emailVerified: u.emailVerified,
    calendar: !!u.calendarToken, createdAt: u.createdAt,
    plan: publicPlan(env, u),
  };
}

export async function meRoutes(app: FastifyInstance, ctx: Ctx) {
  const { db } = ctx;
  const strict = { config: { rateLimit: { max: 10, timeWindow: '1 minute' } } };

  app.get('/api/me', async (req) => ({ user: publicUser(requireUser(req), ctx.env) }));

  app.patch('/api/me', async (req) => {
    const u = requireUser(req);
    const body = parse(Profile, req.body);
    const prefs = body.preferences ? { ...u.preferences, ...body.preferences } : u.preferences;
    const [next] = await db.update(users).set({
      ...(body.name !== undefined ? { name: body.name } : {}),
      ...(body.currency ? { currency: body.currency } : {}),
      preferences: prefs,
    }).where(eq(users.id, u.id)).returning();
    await audit(db, { userId: u.id, type: 'profile_updated', ip: req.ip });
    return { user: publicUser(next, ctx.env) };
  });

  app.post('/api/me/password', strict, async (req, reply) => {
    const u = requireUser(req);
    const body = parse(Password, req.body);
    if (u.passwordHash && !(await verifyPassword(body.current || '', u.passwordHash))) throw new HttpError(401, 'Your current password is wrong.', 'bad_credentials');
    const problem = passwordProblem(body.next, u.email);
    if (problem) throw badRequest(problem, 'weak_password');
    await db.update(users).set({ passwordHash: await hashPassword(body.next) }).where(eq(users.id, u.id));
    // Changing the password signs out every other device.
    await db.delete(sessions).where(and(eq(sessions.userId, u.id), ne(sessions.id, req.sessionId!)));
    await audit(db, { userId: u.id, type: 'password_changed', ip: req.ip });
    ctx.sessions.issueCsrf(reply);
    return { ok: true };
  });

  app.get('/api/me/sessions', async (req) => {
    const u = requireUser(req);
    const rows = await db.select().from(sessions).where(eq(sessions.userId, u.id)).orderBy(desc(sessions.lastSeenAt));
    return {
      sessions: rows.map((s) => ({
        id: s.id, current: s.id === req.sessionId, userAgent: s.userAgent, ip: s.ip, createdAt: s.createdAt, lastSeenAt: s.lastSeenAt,
      })),
    };
  });

  app.delete('/api/me/sessions/:id', async (req) => {
    const u = requireUser(req);
    const { id } = req.params as { id: string };
    const r = await db.delete(sessions).where(and(eq(sessions.userId, u.id), eq(sessions.id, id))).returning({ id: sessions.id });
    if (!r.length) throw notFound('That session is already gone.');
    await audit(db, { userId: u.id, type: 'session_revoked', ip: req.ip });
    return { ok: true };
  });

  app.post('/api/me/sessions/revoke-others', async (req) => {
    const u = requireUser(req);
    const r = await db.delete(sessions).where(and(eq(sessions.userId, u.id), ne(sessions.id, req.sessionId!))).returning({ id: sessions.id });
    await audit(db, { userId: u.id, type: 'sessions_revoked', ip: req.ip, meta: { count: r.length } });
    return { ok: true, count: r.length };
  });

  app.get('/api/me/activity', async (req) => {
    const u = requireUser(req);
    const rows = await db.select().from(auditEvents).where(eq(auditEvents.userId, u.id)).orderBy(desc(auditEvents.createdAt)).limit(100);
    return { events: rows.map((e) => ({ id: e.id, type: e.type, ip: e.ip, meta: e.meta, at: e.createdAt })) };
  });

  /** Private calendar feed URL. Only a hash is stored, so the link is shown once; rotating replaces it. */
  app.post('/api/me/calendar', async (req) => {
    const u = requireUser(req);
    requirePro(ctx.env, u, 'The calendar feed');
    const token = randomToken(24);
    await db.update(users).set({ calendarToken: sha256(token) }).where(eq(users.id, u.id));
    await audit(db, { userId: u.id, type: 'calendar_rotated', ip: req.ip });
    return { url: `${ctx.publicUrl(req)}/cal/${token}.ics` };
  });
  app.delete('/api/me/calendar', async (req) => {
    const u = requireUser(req);
    await db.update(users).set({ calendarToken: null }).where(eq(users.id, u.id));
    return { ok: true };
  });

  app.get('/api/me/export', strict, async (req, reply) => {
    const u = requireUser(req);
    const [conns, accts, txs, acts, trs, man, events] = await Promise.all([
      db.select({ id: connections.id, provider: connections.provider, institution: connections.institution, status: connections.status, createdAt: connections.createdAt, lastSyncedAt: connections.lastSyncedAt }).from(connections).where(eq(connections.userId, u.id)),
      db.select().from(accounts).where(eq(accounts.userId, u.id)),
      db.select().from(transactions).where(eq(transactions.userId, u.id)).orderBy(transactions.postedOn),
      db.select().from(subscriptionActions).where(eq(subscriptionActions.userId, u.id)),
      db.select().from(trials).where(eq(trials.userId, u.id)),
      db.select().from(manualSubscriptions).where(eq(manualSubscriptions.userId, u.id)),
      db.select().from(auditEvents).where(eq(auditEvents.userId, u.id)).orderBy(desc(auditEvents.createdAt)),
    ]);
    await audit(db, { userId: u.id, type: 'export', ip: req.ip });
    reply.header('content-disposition', `attachment; filename="pushback-export-${new Date().toISOString().slice(0, 10)}.json"`);
    reply.header('cache-control', 'no-store');
    return { exportedAt: new Date(), user: publicUser(u, ctx.env), connections: conns, accounts: accts, transactions: txs, subscriptionActions: acts, trials: trs, manualSubscriptions: man, activity: events };
  });

  app.delete('/api/me', strict, async (req, reply) => {
    const u = requireUser(req);
    const body = parse(Delete, req.body);
    if (body.confirm !== u.email.toLowerCase()) throw badRequest('Type your email address exactly to confirm.', 'confirm_mismatch');
    if (u.passwordHash && !(await verifyPassword(body.password || '', u.passwordHash))) throw new HttpError(401, 'Your password is wrong.', 'bad_credentials');
    // Revoke bank access at the provider before deleting our copy.
    const plaidConns = await db.select().from(connections).where(and(eq(connections.userId, u.id), eq(connections.provider, 'plaid')));
    for (const c of plaidConns) if (c.secret && ctx.plaid) await ctx.plaid.remove(ctx.vault.open(c.secret));
    // Deleting your account must also stop paying for it.
    if (u.stripeSubscriptionId && u.plan === 'pro' && ctx.stripe) await ctx.stripe.cancelSubscription(u.stripeSubscriptionId);
    await db.delete(users).where(eq(users.id, u.id)); // cascades to everything else
    forgetAnalysis(u.id);
    reply.clearCookie(ctx.sessions.cookie, { path: '/' });
    req.log.info('account deleted');
    return { ok: true };
  });
}
