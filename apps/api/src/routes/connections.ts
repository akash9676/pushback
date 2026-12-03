import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { and, eq, ne, count } from 'drizzle-orm';
import { connections, accounts } from '../db/schema.js';
import { parse, badRequest, forbidden, notFound, HttpError } from '../lib/http.js';
import { requireUser } from '../lib/session.js';
import { audit } from '../lib/audit.js';
import { forgetAnalysis } from '../lib/analysis-cache.js';
import { connectionLimit, isPro } from '../lib/plan.js';
import { syncConnection } from '../services/sync.js';
import { ProviderError } from '../providers/types.js';
import type { Ctx } from '../app.js';

const Exchange = z.object({ publicToken: z.string().min(10).max(500), institution: z.string().trim().max(120).default('') });
const SimpleFin = z.object({ setupToken: z.string().trim().min(20).max(2000) });

export async function connectionRoutes(app: FastifyInstance, ctx: Ctx) {
  const { db, env } = ctx;
  const strict = { config: { rateLimit: { max: 15, timeWindow: '1 minute' } } };
  const providers = { plaid: ctx.plaid, simplefin: ctx.simplefin, vault: ctx.vault };

  const own = async (userId: string, id: string) => {
    if (!/^[0-9a-f-]{36}$/i.test(id)) throw notFound();
    const [c] = await db.select().from(connections).where(and(eq(connections.id, id), eq(connections.userId, userId)));
    if (!c) throw notFound('Connection not found.');
    return c;
  };
  /** Demo Bank is free to run, so it never counts toward the plan limit. */
  const guardCount = async (user: ReturnType<typeof requireUser>) => {
    const [{ n }] = await db.select({ n: count() }).from(connections).where(and(eq(connections.userId, user.id), ne(connections.provider, 'demo')));
    const limit = connectionLimit(env, user);
    if (n < limit) return;
    if (!isPro(env, user)) throw new HttpError(402, `The free plan includes ${limit} bank connection${limit === 1 ? '' : 's'}. Pro links up to 25.`, 'plan_limit');
    throw badRequest(`You can link up to ${limit} connections.`);
  };
  const providerError = (e: unknown) => {
    if (e instanceof ProviderError) throw new HttpError(502, e.message, 'provider_error');
    throw e;
  };

  app.get('/api/connections', async (req) => {
    const u = requireUser(req);
    const conns = await db.select().from(connections).where(eq(connections.userId, u.id)).orderBy(connections.createdAt);
    const accts = await db.select().from(accounts).where(eq(accounts.userId, u.id));
    return {
      connections: conns.map((c) => ({
        id: c.id, provider: c.provider, institution: c.institution, status: c.status, error: c.error,
        createdAt: c.createdAt, lastSyncedAt: c.lastSyncedAt,
        accounts: accts.filter((a) => a.connectionId === c.id).map((a) => ({ id: a.id, name: a.name, mask: a.mask, type: a.type, currency: a.currency, balance: a.balance })),
      })),
    };
  });

  app.post('/api/connections/demo', strict, async (req) => {
    const u = requireUser(req);
    if (!env.ENABLE_DEMO) throw forbidden('Demo Bank is turned off on this server.');
    const existing = await db.select().from(connections).where(and(eq(connections.userId, u.id), eq(connections.provider, 'demo')));
    if (existing.length) throw badRequest('Demo Bank is already linked.');
    const [c] = await db.insert(connections).values({ userId: u.id, provider: 'demo', institution: 'Demo Bank' }).returning();
    await audit(db, { userId: u.id, type: 'connection_added', ip: req.ip, meta: { provider: 'demo' } });
    const r = await syncConnection(db, providers, c, req.log);
    return { id: c.id, ...r };
  });

  app.post('/api/connections/plaid/link-token', strict, async (req) => {
    const u = requireUser(req);
    if (!ctx.plaid) throw forbidden('Plaid is not set up on this server. Add PLAID_CLIENT_ID and PLAID_SECRET.');
    const { connectionId } = (req.body || {}) as { connectionId?: string };
    // Update mode: re-authenticate an existing connection without creating a new one.
    if (connectionId) {
      const c = await own(u.id, connectionId);
      if (c.provider !== 'plaid' || !c.secret) throw badRequest('Not a Plaid connection.');
      return ctx.plaid.linkToken(u.id, ctx.vault.open(c.secret)).catch(providerError);
    }
    await guardCount(u);
    return ctx.plaid.linkToken(u.id).catch(providerError);
  });

  app.post('/api/connections/plaid/exchange', strict, async (req) => {
    const u = requireUser(req);
    if (!ctx.plaid) throw forbidden('Plaid is not set up on this server.');
    const body = parse(Exchange, req.body);
    await guardCount(u);
    const { accessToken } = await ctx.plaid.exchange(body.publicToken).catch(providerError) as { accessToken: string };
    const [c] = await db.insert(connections).values({
      userId: u.id, provider: 'plaid', institution: body.institution || 'Bank', secret: ctx.vault.seal(accessToken),
    }).returning();
    await audit(db, { userId: u.id, type: 'connection_added', ip: req.ip, meta: { provider: 'plaid', institution: body.institution } });
    const r = await syncConnection(db, providers, c, req.log);
    return { id: c.id, ...r };
  });

  app.post('/api/connections/simplefin', strict, async (req) => {
    const u = requireUser(req);
    const body = parse(SimpleFin, req.body);
    await guardCount(u);
    const accessUrl = await ctx.simplefin.claim(body.setupToken).catch(providerError) as string;
    const [c] = await db.insert(connections).values({ userId: u.id, provider: 'simplefin', institution: 'SimpleFIN', secret: ctx.vault.seal(accessUrl) }).returning();
    await audit(db, { userId: u.id, type: 'connection_added', ip: req.ip, meta: { provider: 'simplefin' } });
    const r = await syncConnection(db, providers, c, req.log);
    return { id: c.id, ...r };
  });

  app.post('/api/connections/:id/sync', strict, async (req) => {
    const u = requireUser(req);
    const c = await own(u.id, (req.params as { id: string }).id);
    return syncConnection(db, providers, c, req.log);
  });

  app.delete('/api/connections/:id', async (req) => {
    const u = requireUser(req);
    const c = await own(u.id, (req.params as { id: string }).id);
    if (c.provider === 'plaid' && c.secret && ctx.plaid) await ctx.plaid.remove(ctx.vault.open(c.secret));
    await db.delete(connections).where(eq(connections.id, c.id)); // cascades to accounts + transactions
    forgetAnalysis(u.id);
    await audit(db, { userId: u.id, type: 'connection_removed', ip: req.ip, meta: { provider: c.provider, institution: c.institution } });
    return { ok: true };
  });
}
