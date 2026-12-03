import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { and, eq, notInArray, count } from 'drizzle-orm';
import { parseStatement, normCurrency } from '@pushback/core';
import { connections, accounts, users } from '../db/schema.js';
import { parse, badRequest, forbidden, notFound, HttpError } from '../lib/http.js';
import { requireUser } from '../lib/session.js';
import { audit } from '../lib/audit.js';
import { forgetAnalysis } from '../lib/analysis-cache.js';
import { connectionLimit, isPro } from '../lib/plan.js';
import { syncConnection, store } from '../services/sync.js';
import { ProviderError, type ProviderTx } from '../providers/types.js';
import type { Bank, EBSecret } from '../providers/enablebanking.js';
import type { Ctx } from '../app.js';

const Exchange = z.object({ publicToken: z.string().min(10).max(500), institution: z.string().trim().max(120).default('') });
const SimpleFin = z.object({ setupToken: z.string().trim().min(20).max(2000) });
const Country = z.string().trim().toUpperCase().regex(/^[A-Z]{2}$/, 'Pick a country.');
const EBStart = z.object({ country: Country, bank: z.string().trim().min(1).max(200), maxConsentDays: z.number().int().min(1).max(730).optional(), connectionId: z.string().uuid().optional() });
const Upload = z.object({
  text: z.string().min(10).max(8_000_000),
  filename: z.string().trim().max(200).default(''),
  /** What the person calls this account, e.g. "HDFC savings" or "Amex Gold". */
  name: z.string().trim().min(1).max(80),
  currency: z.string().trim().toUpperCase().regex(/^[A-Z]{3}$/).optional(),
  connectionId: z.string().uuid().optional(),
});

/** Stable ids for statement rows: the same charge in two overlapping exports is stored once. */
function rowIds(txs: { date: string; amount: number; desc: string }[]) {
  const seen = new Map<string, number>();
  return txs.map((t) => {
    const base = `${t.date}|${t.amount.toFixed(2)}|${t.desc.toUpperCase().replace(/\s+/g, ' ')}`;
    const n = (seen.get(base) || 0) + 1;
    seen.set(base, n);
    let h = 0x811c9dc5;
    for (let i = 0; i < base.length; i++) { h ^= base.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
    return `s${h.toString(36)}${base.length.toString(36)}-${n}`;
  });
}

const bankCache = new Map<string, { at: number; banks: Bank[] }>();

export async function connectionRoutes(app: FastifyInstance, ctx: Ctx) {
  const { db, env } = ctx;
  const strict = { config: { rateLimit: { max: 15, timeWindow: '1 minute' } } };
  const providers = { plaid: ctx.plaid, simplefin: ctx.simplefin, enablebanking: ctx.enablebanking, vault: ctx.vault };

  const own = async (userId: string, id: string) => {
    if (!/^[0-9a-f-]{36}$/i.test(id)) throw notFound();
    const [c] = await db.select().from(connections).where(and(eq(connections.id, id), eq(connections.userId, userId)));
    if (!c) throw notFound('Connection not found.');
    return c;
  };
  /** Demo Bank and uploaded statements are free to run, so they never count toward the plan limit. */
  const guardCount = async (user: ReturnType<typeof requireUser>) => {
    const [{ n }] = await db.select({ n: count() }).from(connections).where(and(eq(connections.userId, user.id), notInArray(connections.provider, ['demo', 'upload'])));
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

  // ---- Statement upload: any bank, any country, any currency ----------------------------------
  app.post('/api/connections/upload', { ...strict, bodyLimit: 10_000_000 }, async (req) => {
    const u = requireUser(req);
    const body = parse(Upload, req.body);
    const parsed = parseStatement(body.text, body.filename);
    if (!parsed.transactions.length) throw badRequest(parsed.warnings?.[0] || 'No transactions found in that file. Try the CSV export from your bank.');
    const [me] = await db.select({ currency: users.currency }).from(users).where(eq(users.id, u.id));
    const currency = normCurrency(body.currency) || parsed.currency || normCurrency(me?.currency) || 'USD';
    let conn;
    if (body.connectionId) {
      conn = await own(u.id, body.connectionId);
      if (conn.provider !== 'upload') throw badRequest('Statements can only be added to an uploaded account.');
    } else {
      const [{ n }] = await db.select({ n: count() }).from(connections).where(and(eq(connections.userId, u.id), eq(connections.provider, 'upload')));
      if (n >= 50) throw badRequest('You can add up to 50 uploaded accounts.');
      [conn] = await db.insert(connections).values({ userId: u.id, provider: 'upload', institution: body.name }).returning();
      await audit(db, { userId: u.id, type: 'connection_added', ip: req.ip, meta: { provider: 'upload' } });
    }
    const ids = rowIds(parsed.transactions);
    const rows: ProviderTx[] = parsed.transactions.map((t, i) => ({
      externalId: ids[i], accountExternalId: 'statement', postedOn: t.date, description: t.desc.slice(0, 300), amount: t.amount, pending: false,
    }));
    // Rows that name their own currency (a multi-currency export) get their own account.
    const byCur = new Map<string, ProviderTx[]>();
    parsed.transactions.forEach((t, i) => {
      const c = normCurrency(t.currency) || currency;
      if (!byCur.has(c)) byCur.set(c, []);
      byCur.get(c)!.push({ ...rows[i], accountExternalId: c === currency ? 'statement' : `statement-${c}` });
    });
    const accts = [...byCur.keys()].map((c) => ({
      externalId: c === currency ? 'statement' : `statement-${c}`, name: byCur.size > 1 ? `${body.name} (${c})` : body.name, mask: null, type: null, currency: c, balance: null,
    }));
    await store(db, conn, { accounts: accts, added: [...byCur.values()].flat(), modified: [], removed: [], cursor: null });
    await db.update(connections).set({ status: 'active', error: null, lastSyncedAt: new Date() }).where(eq(connections.id, conn.id));
    forgetAnalysis(u.id);
    const dates = parsed.transactions.map((t) => t.date).sort();
    return { id: conn.id, ok: true, added: rows.length, currency, from: dates[0], to: dates[dates.length - 1], warnings: parsed.warnings || [] };
  });

  // ---- Enable Banking: European banks over PSD2 ------------------------------------------------
  const eb = () => {
    if (!ctx.enablebanking) throw forbidden('European bank linking is not set up on this server. Add ENABLE_BANKING_APP_ID and ENABLE_BANKING_PRIVATE_KEY.');
    return ctx.enablebanking;
  };

  app.get('/api/connections/enablebanking/banks', async (req, reply) => {
    requireUser(req);
    const country = parse(Country, (req.query as { country?: string }).country);
    const hit = bankCache.get(country);
    if (hit && Date.now() - hit.at < 6 * 3_600_000) return { banks: hit.banks };
    const banks = await eb().banks(country).catch(providerError);
    bankCache.set(country, { at: Date.now(), banks: banks as Bank[] });
    reply.header('cache-control', 'private, max-age=3600');
    return { banks };
  });

  app.post('/api/connections/enablebanking/start', strict, async (req) => {
    const u = requireUser(req);
    const body = parse(EBStart, req.body);
    const provider = eb();
    if (body.connectionId) {
      const c = await own(u.id, body.connectionId);
      if (c.provider !== 'enablebanking') throw badRequest('Not a European bank connection.');
    } else await guardCount(u);
    // The state travels through the bank and back; sealed so nobody can forge or read it.
    const state = ctx.vault.seal(JSON.stringify({ u: u.id, c: body.connectionId || null, exp: Date.now() + 30 * 60_000 }));
    return provider.start({ bank: body.bank, country: body.country, state, maxConsentDays: body.maxConsentDays }).catch(providerError);
  });

  // The bank sends the person back here (a full-page navigation), then on to the app.
  app.get('/api/connections/enablebanking/callback', async (req, reply) => {
    const q = req.query as { code?: string; state?: string; error?: string; error_description?: string };
    const back = (params: Record<string, string>) => reply.redirect(`${ctx.publicUrl(req)}/#/accounts?${new URLSearchParams(params)}`);
    if (q.error) return back({ bank_error: (q.error_description || q.error).slice(0, 200) });
    let st: { u: string; c: string | null; exp: number };
    try { st = JSON.parse(ctx.vault.open(String(q.state || ''))); } catch { return back({ bank_error: 'That bank link was not started here. Try again.' }); }
    if (st.exp < Date.now()) return back({ bank_error: 'The bank link took too long. Try again.' });
    if (!req.user || req.user.id !== st.u) return back({ bank_error: 'Sign in first, then connect your bank again.' });
    if (!q.code) return back({ bank_error: 'The bank did not send a permission code. Try again.' });
    let secret: EBSecret;
    try { secret = await eb().authorize(q.code); } catch (e) {
      return back({ bank_error: e instanceof ProviderError ? e.message : 'Could not finish linking. Try again.' });
    }
    const institution = secret.bank.name || 'Bank';
    let c;
    if (st.c) {
      [c] = await db.update(connections).set({ secret: ctx.vault.seal(JSON.stringify(secret)), status: 'active', error: null, cursor: null, institution })
        .where(and(eq(connections.id, st.c), eq(connections.userId, st.u))).returning();
      // Accounts get new ids with each consent; the full re-read brings them back.
      if (c) await db.delete(accounts).where(eq(accounts.connectionId, c.id));
    } else {
      try { await guardCount(req.user); } catch (e) { return back({ bank_error: (e as Error).message }); }
      [c] = await db.insert(connections).values({ userId: st.u, provider: 'enablebanking', institution, secret: ctx.vault.seal(JSON.stringify(secret)) }).returning();
      await audit(db, { userId: st.u, type: 'connection_added', ip: req.ip, meta: { provider: 'enablebanking', institution } });
    }
    if (!c) return back({ bank_error: 'Connection not found.' });
    const r = await syncConnection(db, providers, c, req.log);
    return back(r.ok ? { linked: institution } : { bank_error: r.error || 'Linked, but the first sync failed. It will retry.' });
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
    if (c.provider === 'enablebanking' && c.secret && ctx.enablebanking) {
      try { await ctx.enablebanking.remove((JSON.parse(ctx.vault.open(c.secret)) as EBSecret).sessionId); } catch { /* best effort: consent expires anyway */ }
    }
    await db.delete(connections).where(eq(connections.id, c.id)); // cascades to accounts + transactions
    forgetAnalysis(u.id);
    await audit(db, { userId: u.id, type: 'connection_removed', ip: req.ip, meta: { provider: c.provider, institution: c.institution } });
    return { ok: true };
  });
}
