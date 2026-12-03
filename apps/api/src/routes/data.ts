import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { and, eq, max, sql } from 'drizzle-orm';
import { analyzeTransactions, buildInsights, calendarEvents, buildICS } from '@pushback/core';
import { getAnalysis, putAnalysis } from '../lib/analysis-cache.js';
import { getRates } from '../services/rates.js';
import { accounts, connections, transactions, subscriptionActions, trials, manualSubscriptions, users } from '../db/schema.js';
import { parse, notFound } from '../lib/http.js';
import { requireUser } from '../lib/session.js';
import { isPro } from '../lib/plan.js';
import { audit } from '../lib/audit.js';
import { sha256 } from '../lib/crypto.js';
import type { Ctx } from '../app.js';
import type { DB } from '../db/index.js';

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD.');
const ActionBody = z.object({
  decision: z.enum(['keep', 'cancel']).nullable().optional(),
  cancelledOn: isoDate.nullable().optional(),
  method: z.string().trim().max(60).nullable().optional(),
  confirmation: z.string().trim().max(120).nullable().optional(),
  notes: z.string().trim().max(2000).nullable().optional(),
  label: z.string().trim().max(80).nullable().optional(),
  dismissed: z.boolean().optional(),
});
const TrialBody = z.object({ name: z.string().trim().min(1).max(80), endsOn: isoDate, price: z.number().min(0).max(100000).nullable().optional() });
const ManualBody = z.object({
  name: z.string().trim().min(1).max(80),
  amount: z.number().min(0).max(100000),
  cadence: z.enum(['weekly', 'biweekly', 'monthly', 'quarterly', 'semiannual', 'annual']),
  nextOn: isoDate,
  currency: z.string().regex(/^[A-Z]{3}$/).nullable().optional(),
});
const itemKey = z.string().min(1).max(200);

export async function loadInsights(db: DB, userId: string) {
  const [acts, trs, man, meta, me] = await Promise.all([
    db.select().from(subscriptionActions).where(eq(subscriptionActions.userId, userId)),
    db.select().from(trials).where(eq(trials.userId, userId)),
    db.select().from(manualSubscriptions).where(eq(manualSubscriptions.userId, userId)),
    db.select({ at: max(connections.lastSyncedAt), n: sql<number>`(select count(*)::int from ${transactions} where ${transactions.userId} = ${userId})` })
      .from(connections).where(eq(connections.userId, userId)),
    db.select({ currency: users.currency }).from(users).where(eq(users.id, userId)),
  ]);
  const lastSyncedAt = meta[0]?.at ? meta[0].at.toISOString() : null;
  const today = Math.floor(Date.now() / 86400000);
  const currency = me[0]?.currency || 'auto';
  const fx = getRates();
  const rates = fx.live ? fx.rates : null;
  const sig = `${today}|${lastSyncedAt}|${meta[0]?.n ?? 0}|${currency}|${fx.date}|${fx.live}`;

  let prepared = getAnalysis(userId, sig);
  if (!prepared) {
    const txs = await db.select({ date: transactions.postedOn, desc: transactions.description, amount: transactions.amount, pending: transactions.pending, accountName: accounts.name, mask: accounts.mask, currency: accounts.currency })
      .from(transactions)
      .leftJoin(accounts, and(eq(accounts.connectionId, transactions.connectionId), eq(accounts.externalId, transactions.accountExternalId)))
      .where(eq(transactions.userId, userId));
    prepared = analyzeTransactions(
      txs.map((t) => ({ date: t.date, desc: t.desc, amount: t.amount, pending: t.pending, currency: t.currency, account: t.accountName ? `${t.accountName}${t.mask ? ' ••' + t.mask : ''}` : null })),
      today,
      { currency, rates },
    );
    putAnalysis(userId, sig, prepared);
  }
  return buildInsights({
    transactions: [],
    prepared,
    today,
    actions: acts.map((a) => ({ ...a, updatedAt: a.updatedAt.toISOString() })),
    trials: trs.map((t) => ({ id: t.id, name: t.name, endsOn: t.endsOn, price: t.price })),
    manual: man.map((m) => ({ id: m.id, name: m.name, amount: m.amount, cadence: m.cadence, nextOn: m.nextOn, currency: m.currency })),
    lastSyncedAt,
    currency, rates, ratesDate: fx.date,
  });
}

export async function dataRoutes(app: FastifyInstance, ctx: Ctx) {
  const { db } = ctx;

  app.get('/api/insights', async (req, reply) => {
    const u = requireUser(req);
    reply.header('cache-control', 'no-store');
    return loadInsights(db, u.id);
  });

  app.put('/api/actions/:key', async (req) => {
    const u = requireUser(req);
    const key = parse(itemKey, decodeURIComponent((req.params as { key: string }).key));
    const body = parse(ActionBody, req.body);
    const values = { ...body, updatedAt: new Date() };
    const [row] = await db.insert(subscriptionActions).values({ userId: u.id, itemKey: key, ...values })
      .onConflictDoUpdate({ target: [subscriptionActions.userId, subscriptionActions.itemKey], set: values }).returning();
    if (body.decision === 'cancel') await audit(db, { userId: u.id, type: 'subscription_cancelled', ip: req.ip, meta: { item: key } });
    if (body.decision === 'keep') await audit(db, { userId: u.id, type: 'subscription_kept', ip: req.ip, meta: { item: key } });
    return { action: row };
  });

  app.delete('/api/actions/:key', async (req) => {
    const u = requireUser(req);
    const key = decodeURIComponent((req.params as { key: string }).key);
    await db.delete(subscriptionActions).where(and(eq(subscriptionActions.userId, u.id), eq(subscriptionActions.itemKey, key)));
    return { ok: true };
  });

  app.post('/api/trials', async (req) => {
    const u = requireUser(req);
    const body = parse(TrialBody, req.body);
    const [{ n }] = await db.select({ n: sql<number>`count(*)::int` }).from(trials).where(eq(trials.userId, u.id));
    if (n >= 200) throw notFound('Too many trials. Remove some first.');
    const [t] = await db.insert(trials).values({ userId: u.id, name: body.name, endsOn: body.endsOn, price: body.price ?? null }).returning();
    return { trial: t };
  });

  app.delete('/api/trials/:id', async (req) => {
    const u = requireUser(req);
    const id = (req.params as { id: string }).id;
    if (!/^[0-9a-f-]{36}$/i.test(id)) throw notFound();
    await db.delete(trials).where(and(eq(trials.userId, u.id), eq(trials.id, id)));
    return { ok: true };
  });

  app.post('/api/manual', async (req) => {
    const u = requireUser(req);
    const body = parse(ManualBody, req.body);
    const [{ n }] = await db.select({ n: sql<number>`count(*)::int` }).from(manualSubscriptions).where(eq(manualSubscriptions.userId, u.id));
    if (n >= 300) throw notFound('Too many subscriptions. Remove some first.');
    const [m] = await db.insert(manualSubscriptions).values({ userId: u.id, ...body }).returning();
    return { subscription: m };
  });

  app.delete('/api/manual/:id', async (req) => {
    const u = requireUser(req);
    const id = (req.params as { id: string }).id;
    if (!/^[0-9a-f-]{36}$/i.test(id)) throw notFound();
    await db.delete(manualSubscriptions).where(and(eq(manualSubscriptions.userId, u.id), eq(manualSubscriptions.id, id)));
    // Its decision (keep / cancel / label) goes with it.
    await db.delete(subscriptionActions).where(and(eq(subscriptionActions.userId, u.id), eq(subscriptionActions.itemKey, `manual:${id}`)));
    return { ok: true };
  });

  // Private calendar feed: subscribe from Google/Apple/Outlook calendar. The token is the only credential.
  app.get('/cal/:file', { config: { rateLimit: { max: 30, timeWindow: '1 minute' } } }, async (req, reply) => {
    const m = /^([A-Za-z0-9_-]{20,64})\.ics$/.exec((req.params as { file: string }).file);
    if (!m) throw notFound();
    const [u] = await db.select().from(users).where(eq(users.calendarToken, sha256(m[1]))).limit(1);
    if (!u || !isPro(ctx.env, u)) throw notFound(); // the feed is a Pro feature on hosted instances
    const insights = await loadInsights(db, u.id);
    reply.header('content-type', 'text/calendar; charset=utf-8');
    reply.header('cache-control', 'private, max-age=900');
    reply.header('x-robots-tag', 'noindex');
    return buildICS(calendarEvents(insights));
  });
}
