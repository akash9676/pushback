import { v } from 'convex/values';
import { action, internalAction, internalMutation, internalQuery, query, type ActionCtx } from './_generated/server';
import { parseStatement, normCurrency } from '@pushback/core';
import { internal } from './_generated/api';
import type { Doc, Id } from './_generated/dataModel';
import { accountLabel, connectionLimit, fail, isPro, open, requireUser, seal } from './lib';
import { logEvent } from './users';
import { Plaid } from '../../api/src/providers/plaid';
import { SimpleFIN } from '../../api/src/providers/simplefin';
import { demoSync } from '../../api/src/providers/demo';
import { EnableBanking, type Bank, type EBSecret } from '../../api/src/providers/enablebanking';
import { ProviderError, type SyncResult, type ProviderTx } from '../../api/src/providers/types';

const plaid = () => (process.env.PLAID_CLIENT_ID && process.env.PLAID_SECRET
  ? new Plaid({ clientId: process.env.PLAID_CLIENT_ID, secret: process.env.PLAID_SECRET, env: process.env.PLAID_ENV === 'production' ? 'production' : 'sandbox', countryCodes: process.env.PLAID_COUNTRY_CODES || 'US,CA' })
  : null);
/** Enable Banking: European banks over PSD2. The bank sends people back to our HTTP callback. */
const enablebanking = () => (process.env.ENABLE_BANKING_APP_ID && process.env.ENABLE_BANKING_PRIVATE_KEY
  ? new EnableBanking({
    appId: process.env.ENABLE_BANKING_APP_ID, privateKey: process.env.ENABLE_BANKING_PRIVATE_KEY,
    redirectUrl: process.env.ENABLE_BANKING_REDIRECT_URL || `${process.env.CONVEX_SITE_URL}/enablebanking/callback`,
  })
  : null);
const simplefin = () => new SimpleFIN(process.env.SIMPLEFIN_ALLOWED_HOSTS || 'bridge.simplefin.org,beta-bridge.simplefin.org');
const providerFail = (e: unknown): never => {
  if (e instanceof ProviderError) fail(502, e.message, 'provider_error');
  throw e;
};

// ── Reads ──────────────────────────────────────────────────────────────────────
export const list = query({ args: {}, handler: async (ctx) => {
  const u = await requireUser(ctx);
  const conns = await ctx.db.query('connections').withIndex('by_user', (q) => q.eq('userId', u._id)).collect();
  const accts = await ctx.db.query('accounts').withIndex('by_user', (q) => q.eq('userId', u._id)).collect();
  return conns.map((c) => ({
    id: c._id, provider: c.provider, institution: c.institution, status: c.status, error: c.error ?? null,
    createdAt: new Date(c._creationTime).toISOString(), lastSyncedAt: c.lastSyncedAt ? new Date(c.lastSyncedAt).toISOString() : null,
    accounts: accts.filter((a) => a.connectionId === c._id).map((a) => ({ id: a._id, name: a.name, mask: a.mask, type: a.type, currency: a.currency, balance: a.balance })),
  }));
} });

export const owned = internalQuery({ args: { connectionId: v.id('connections') }, handler: async (ctx, a) => {
  const u = await requireUser(ctx);
  const c = await ctx.db.get(a.connectionId);
  return c && c.userId === u._id ? c : fail(404, 'Connection not found.', 'not_found');
} });
export const byId = internalQuery({ args: { connectionId: v.id('connections') }, handler: (ctx, a) => ctx.db.get(a.connectionId) });
export const secretsFor = internalQuery({ args: { userId: v.id('users') }, handler: (ctx, a) =>
  ctx.db.query('connections').withIndex('by_user', (q) => q.eq('userId', a.userId)).collect() });

// ── Creating connections (plan limits apply to real banks only) ───────────────
const providerV = v.union(v.literal('plaid'), v.literal('simplefin'), v.literal('enablebanking'), v.literal('upload'), v.literal('demo'));
/** Demo Bank and uploaded statements cost nothing to run, so they never count toward the plan limit. */
const counts = (c: Doc<'connections'>) => c.provider !== 'demo' && c.provider !== 'upload';
export const create = internalMutation({
  args: { provider: providerV, institution: v.string(), secret: v.optional(v.string()), userId: v.optional(v.id('users')) },
  handler: async (ctx, a) => {
    // userId is only passed by the bank callback, which has no session (the sealed state vouches for it).
    const u = a.userId ? (await ctx.db.get(a.userId)) ?? fail(404, 'Account not found.') : await requireUser(ctx);
    const conns = await ctx.db.query('connections').withIndex('by_user', (q) => q.eq('userId', u._id)).collect();
    if (a.provider === 'demo') {
      if (conns.some((c) => c.provider === 'demo')) fail(400, 'Demo Bank is already linked.');
    } else if (a.provider === 'upload') {
      if (conns.filter((c) => c.provider === 'upload').length >= 50) fail(400, 'You can add up to 50 uploaded accounts.');
    } else {
      const limit = connectionLimit(u);
      if (conns.filter(counts).length >= limit) {
        if (!isPro(u)) fail(402, `The free plan includes ${limit} bank connection${limit === 1 ? '' : 's'}. Pro links up to 25.`, 'plan_limit');
        fail(400, `You can link up to ${limit} connections.`);
      }
    }
    const id = await ctx.db.insert('connections', { userId: u._id, provider: a.provider, institution: a.institution, status: 'active', secret: a.secret });
    await logEvent(ctx, u._id, 'connection_added', { provider: a.provider });
    return id;
  },
});
/** Checked before Plaid Link opens, so people don't go through a bank login only to hit the limit. */
export const canAdd = internalQuery({ args: {}, handler: async (ctx) => {
  const u = await requireUser(ctx);
  const conns = await ctx.db.query('connections').withIndex('by_user', (q) => q.eq('userId', u._id)).collect();
  const limit = connectionLimit(u);
  if (conns.filter(counts).length >= limit) {
    if (!isPro(u)) fail(402, `The free plan includes ${limit} bank connection${limit === 1 ? '' : 's'}. Pro links up to 25.`, 'plan_limit');
    fail(400, `You can link up to ${limit} connections.`);
  }
  return u._id;
} });

// ── Statement upload: any bank, any country, any currency ─────────────────────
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

export const uploadStatement = action({
  args: { text: v.string(), filename: v.string(), name: v.string(), currency: v.optional(v.string()), connectionId: v.optional(v.id('connections')) },
  handler: async (ctx, a): Promise<{ id: Id<'connections'>; ok: true; added: number; currency: string; from: string; to: string; warnings: string[] }> => {
    const name = a.name.trim();
    if (!name || name.length > 80) fail(400, 'Name this account (up to 80 characters).');
    if (a.text.length < 10 || a.text.length > 6_000_000) fail(400, 'That file is empty or too big (6 MB at most).');
    if (a.currency && !/^[A-Z]{3}$/.test(a.currency)) fail(400, 'Pick a currency.');
    const parsed = parseStatement(a.text, a.filename.slice(0, 200));
    if (!parsed.transactions.length) fail(400, parsed.warnings?.[0] || 'No transactions found in that file. Try the CSV export from your bank.');
    const me: Doc<'users'> = await ctx.runQuery(internal.users.viewer, {});
    const currency = normCurrency(a.currency) || parsed.currency || normCurrency(me.currency) || 'USD';
    let id: Id<'connections'>;
    if (a.connectionId) {
      const c: Doc<'connections'> = await ctx.runQuery(internal.connections.owned, { connectionId: a.connectionId });
      if (c.provider !== 'upload') fail(400, 'Statements can only be added to an uploaded account.');
      id = c._id;
    } else id = await ctx.runMutation(internal.connections.create, { provider: 'upload', institution: name });
    const ids = rowIds(parsed.transactions);
    const accts = new Map<string, { externalId: string; name: string; mask: null; type: null; currency: string; balance: null }>();
    const rows: ProviderTx[] = parsed.transactions.map((t, i) => {
      const c = normCurrency(t.currency) || currency;
      const ext = c === currency ? 'statement' : `statement-${c}`;
      if (!accts.has(ext)) accts.set(ext, { externalId: ext, name, mask: null, type: null, currency: c, balance: null });
      return { externalId: ids[i], accountExternalId: ext, postedOn: t.date, description: t.desc.slice(0, 300), amount: Math.round(t.amount * 100) / 100, pending: false };
    });
    if (accts.size > 1) for (const x of accts.values()) x.name = `${name} (${x.currency})`;
    await ctx.runMutation(internal.connections.applyAccounts, { connectionId: id, accounts: [...accts.values()], removed: [] });
    for (let i = 0; i < rows.length; i += CHUNK) await ctx.runMutation(internal.connections.upsertTransactions, { connectionId: id, rows: rows.slice(i, i + CHUNK) });
    await ctx.runMutation(internal.connections.finish, { connectionId: id });
    const dates = parsed.transactions.map((t) => t.date).sort();
    return { id, ok: true, added: rows.length, currency, from: dates[0], to: dates[dates.length - 1], warnings: parsed.warnings ?? [] };
  },
});

// ── Enable Banking (Europe) ────────────────────────────────────────────────────
const ebOrFail = () => enablebanking() ?? fail(403, 'Linking European banks is not available yet. Upload a statement instead (the PDF or a CSV from your online banking).', 'forbidden');

export const ebBanks = action({ args: { country: v.string() }, handler: async (ctx, a): Promise<{ banks: Bank[] }> => {
  await ctx.runQuery(internal.users.viewer, {});
  if (!/^[A-Za-z]{2}$/.test(a.country)) fail(400, 'Pick a country.');
  return { banks: await ebOrFail().banks(a.country).catch(providerFail) };
} });

export const ebStart = action({
  args: { country: v.string(), bank: v.string(), maxConsentDays: v.optional(v.number()), connectionId: v.optional(v.id('connections')) },
  handler: async (ctx, a): Promise<{ url: string }> => {
    if (!/^[A-Za-z]{2}$/.test(a.country) || !a.bank || a.bank.length > 200) fail(400, 'Pick a country and a bank.');
    const eb = ebOrFail();
    let userId: Id<'users'>;
    if (a.connectionId) {
      const c: Doc<'connections'> = await ctx.runQuery(internal.connections.owned, { connectionId: a.connectionId });
      if (c.provider !== 'enablebanking') fail(400, 'Not a European bank connection.');
      userId = c.userId;
    } else userId = await ctx.runQuery(internal.connections.canAdd, {});
    // The state travels through the bank and back; sealed so nobody can forge or read it.
    const state = await seal(JSON.stringify({ u: userId, c: a.connectionId ?? null, exp: Date.now() + 30 * 60_000 }));
    return eb.start({ bank: a.bank, country: a.country, state, maxConsentDays: a.maxConsentDays }).catch(providerFail);
  },
});

/** Called by the HTTP callback after the bank login. Returns the bank's name, or throws a message for the person. */
export const ebFinish = internalAction({ args: { code: v.string(), state: v.string() }, handler: async (ctx, a): Promise<string> => {
  let st: { u: Id<'users'>; c: Id<'connections'> | null; exp: number };
  try { st = JSON.parse(await open(a.state)); } catch { throw new ProviderError('That bank link was not started here. Try again.'); }
  if (st.exp < Date.now()) throw new ProviderError('The bank link took too long. Try again.');
  const secret: EBSecret = await ebOrFail().authorize(a.code);
  const institution = secret.bank.name || 'Bank';
  const sealed = await seal(JSON.stringify(secret));
  let id: Id<'connections'>;
  if (st.c) {
    await ctx.runMutation(internal.connections.relink, { connectionId: st.c, userId: st.u, secret: sealed, institution });
    id = st.c;
  } else {
    id = await ctx.runMutation(internal.connections.create, { provider: 'enablebanking', institution, secret: sealed, userId: st.u });
  }
  const r = await runSync(ctx, id);
  if (!r.ok) throw new ProviderError(r.error || 'Linked, but the first sync failed. It will retry.');
  return institution;
} });

/** A fresh consent for an existing connection: new account ids, so the next sync re-reads everything. */
export const relink = internalMutation({
  args: { connectionId: v.id('connections'), userId: v.id('users'), secret: v.string(), institution: v.string() },
  handler: async (ctx, a) => {
    const c = await ctx.db.get(a.connectionId);
    if (!c || c.userId !== a.userId) fail(404, 'Connection not found.', 'not_found');
    await ctx.db.patch(a.connectionId, { secret: a.secret, status: 'active', error: undefined, cursor: undefined, institution: a.institution });
    for (const ac of await ctx.db.query('accounts').withIndex('by_connection', (q) => q.eq('connectionId', a.connectionId)).collect()) await ctx.db.delete(ac._id);
  },
});

export const linkDemo = action({ args: {}, handler: async (ctx): Promise<SyncOut> => {
  if (process.env.ENABLE_DEMO === 'false') fail(403, 'Demo Bank is turned off.', 'forbidden');
  const id: Id<'connections'> = await ctx.runMutation(internal.connections.create, { provider: 'demo', institution: 'Demo Bank' });
  return runSync(ctx, id);
} });

export const plaidLinkToken = action({ args: { connectionId: v.optional(v.id('connections')) }, handler: async (ctx, a): Promise<{ linkToken: string; expiration: string }> => {
  const p = plaid() ?? fail(403, 'Bank linking through Plaid is not available yet. Use SimpleFIN or Demo Bank.', 'forbidden');
  if (a.connectionId) {
    const c: Doc<'connections'> = await ctx.runQuery(internal.connections.owned, { connectionId: a.connectionId });
    if (c.provider !== 'plaid' || !c.secret) fail(400, 'Not a Plaid connection.');
    return p.linkToken(c.userId, await open(c.secret!)).catch(providerFail);
  }
  const userId: Id<'users'> = await ctx.runQuery(internal.connections.canAdd, {});
  return p.linkToken(userId).catch(providerFail);
} });

export const plaidExchange = action({ args: { publicToken: v.string(), institution: v.string() }, handler: async (ctx, a): Promise<SyncOut> => {
  const p = plaid() ?? fail(403, 'Plaid is not available.', 'forbidden');
  if (a.publicToken.length > 500 || a.institution.length > 120) fail(400, 'That request was not valid.');
  await ctx.runQuery(internal.connections.canAdd, {});
  const { accessToken } = await p.exchange(a.publicToken).catch(providerFail);
  const id: Id<'connections'> = await ctx.runMutation(internal.connections.create, { provider: 'plaid', institution: a.institution.trim() || 'Bank', secret: await seal(accessToken) });
  return runSync(ctx, id);
} });

export const linkSimpleFin = action({ args: { setupToken: v.string() }, handler: async (ctx, a): Promise<SyncOut> => {
  if (a.setupToken.length < 20 || a.setupToken.length > 2000) fail(400, 'That setup token is not valid.');
  await ctx.runQuery(internal.connections.canAdd, {});
  const accessUrl = await simplefin().claim(a.setupToken).catch(providerFail);
  const id: Id<'connections'> = await ctx.runMutation(internal.connections.create, { provider: 'simplefin', institution: 'SimpleFIN', secret: await seal(accessUrl) });
  return runSync(ctx, id);
} });

export const sync = action({ args: { connectionId: v.id('connections') }, handler: async (ctx, a): Promise<SyncOut> => {
  await ctx.runQuery(internal.connections.owned, a);
  return runSync(ctx, a.connectionId);
} });

export const unlink = action({ args: { connectionId: v.id('connections') }, handler: async (ctx, a): Promise<void> => {
  const c: Doc<'connections'> = await ctx.runQuery(internal.connections.owned, a);
  const p = plaid();
  if (c.provider === 'plaid' && c.secret && p) await p.remove(await open(c.secret));
  const eb = enablebanking();
  if (c.provider === 'enablebanking' && c.secret && eb) {
    try { await eb.remove((JSON.parse(await open(c.secret)) as EBSecret).sessionId); } catch { /* best effort: consent expires anyway */ }
  }
  while (!(await ctx.runMutation(internal.connections.purge, { connectionId: c._id }))) { /* batches */ }
} });

export const purge = internalMutation({ args: { connectionId: v.id('connections') }, handler: async (ctx, a) => {
  const c = await ctx.db.get(a.connectionId);
  if (!c) return true;
  const txs = await ctx.db.query('transactions').withIndex('by_connection', (q) => q.eq('connectionId', c._id)).take(2000);
  for (const t of txs) await ctx.db.delete(t._id);
  if (txs.length === 2000) return false;
  for (const ac of await ctx.db.query('accounts').withIndex('by_connection', (q) => q.eq('connectionId', c._id)).collect()) await ctx.db.delete(ac._id);
  await ctx.db.delete(c._id);
  await logEvent(ctx, c.userId, 'connection_removed', { provider: c.provider, institution: c.institution });
  return true;
} });

// ── Syncing ────────────────────────────────────────────────────────────────────
type SyncOut = { ok: boolean; skipped?: boolean; added?: number; error?: string; reauth?: boolean };
const CHUNK = 400;
const STALE_MS = 10 * 60_000;

async function runSync(ctx: ActionCtx, connectionId: Id<'connections'>): Promise<SyncOut> {
  const conn: Doc<'connections'> | null = await ctx.runMutation(internal.connections.begin, { connectionId });
  if (!conn) return { ok: true, skipped: true };
  try {
    let r: SyncResult;
    if (conn.provider === 'upload') {
      // Nothing to fetch: statements arrive by upload.
      await ctx.runMutation(internal.connections.finish, { connectionId });
      return { ok: true, added: 0 };
    }
    if (conn.provider === 'demo') r = demoSync();
    else if (conn.provider === 'plaid') {
      const p = plaid() ?? (() => { throw new ProviderError('Plaid is not configured.'); })();
      r = await p.sync(await open(conn.secret!), conn.cursor ?? null);
    } else if (conn.provider === 'enablebanking') {
      const eb = enablebanking() ?? (() => { throw new ProviderError('European bank linking is not configured.'); })();
      r = await eb.sync(JSON.parse(await open(conn.secret!)) as EBSecret, conn.cursor ?? null);
    } else r = await simplefin().sync(await open(conn.secret!), conn.cursor ?? null);

    await ctx.runMutation(internal.connections.applyAccounts, { connectionId, accounts: r.accounts, removed: r.removed });
    if (r.replaceAll) while (!(await ctx.runMutation(internal.connections.clearTransactions, { connectionId }))) { /* batches */ }
    const rows = [...r.added, ...r.modified].map((t) => ({ ...t, amount: Math.round(t.amount * 100) / 100 }));
    for (let i = 0; i < rows.length; i += CHUNK) {
      await ctx.runMutation(internal.connections.upsertTransactions, { connectionId, rows: rows.slice(i, i + CHUNK) });
    }
    await ctx.runMutation(internal.connections.finish, { connectionId, cursor: r.cursor ?? undefined, institution: r.institution });
    return { ok: true, added: r.added.length };
  } catch (err) {
    const pe = err instanceof ProviderError ? err : null;
    const message = pe ? pe.message : 'Sync failed. We will try again later.';
    if (!pe) console.error('sync failed', connectionId, err);
    await ctx.runMutation(internal.connections.failed, { connectionId, reauth: pe?.kind === 'reauth', message, code: pe?.code ?? '' });
    return { ok: false, error: message, reauth: pe?.kind === 'reauth' };
  }
}

/** Marks a sync as running and returns the connection, or null if one is already running. */
export const begin = internalMutation({ args: { connectionId: v.id('connections') }, handler: async (ctx, a) => {
  const c = await ctx.db.get(a.connectionId);
  if (!c || (c.syncStartedAt && Date.now() - c.syncStartedAt < STALE_MS)) return null;
  await ctx.db.patch(c._id, { status: 'syncing', error: undefined, syncStartedAt: Date.now() });
  return c;
} });

const accountV = v.object({ externalId: v.string(), name: v.string(), mask: v.union(v.string(), v.null()), type: v.union(v.string(), v.null()), currency: v.union(v.string(), v.null()), balance: v.union(v.number(), v.null()) });
export const applyAccounts = internalMutation({
  args: { connectionId: v.id('connections'), accounts: v.array(accountV), removed: v.array(v.string()) },
  handler: async (ctx, a) => {
    const c = (await ctx.db.get(a.connectionId))!;
    for (const acc of a.accounts) {
      const ex = await ctx.db.query('accounts').withIndex('by_connection', (q) => q.eq('connectionId', c._id).eq('externalId', acc.externalId)).unique();
      if (ex) await ctx.db.patch(ex._id, acc); else await ctx.db.insert('accounts', { ...acc, userId: c.userId, connectionId: c._id });
    }
    for (const ext of a.removed) {
      const t = await ctx.db.query('transactions').withIndex('by_connection', (q) => q.eq('connectionId', c._id).eq('externalId', ext)).unique();
      if (t) await ctx.db.delete(t._id);
    }
  },
});
export const clearTransactions = internalMutation({ args: { connectionId: v.id('connections') }, handler: async (ctx, a) => {
  const rows = await ctx.db.query('transactions').withIndex('by_connection', (q) => q.eq('connectionId', a.connectionId)).take(2000);
  for (const r of rows) await ctx.db.delete(r._id);
  return rows.length < 2000;
} });
const txV = v.object({ externalId: v.string(), accountExternalId: v.union(v.string(), v.null()), postedOn: v.string(), description: v.string(), amount: v.number(), pending: v.boolean() });
export const upsertTransactions = internalMutation({
  args: { connectionId: v.id('connections'), rows: v.array(txV) },
  handler: async (ctx, a) => {
    const c = (await ctx.db.get(a.connectionId))!;
    const accts = await ctx.db.query('accounts').withIndex('by_connection', (q) => q.eq('connectionId', c._id)).collect();
    const label = new Map(accts.map((x) => [x.externalId, accountLabel(x)]));
    const cur = new Map(accts.map((x) => [x.externalId, x.currency]));
    for (const t of a.rows) {
      const doc = {
        userId: c.userId, connectionId: c._id, externalId: t.externalId, accountExternalId: t.accountExternalId,
        account: t.accountExternalId ? label.get(t.accountExternalId) ?? null : null,
        currency: t.accountExternalId ? cur.get(t.accountExternalId) ?? null : null,
        date: t.postedOn, desc: t.description, amount: t.amount, pending: t.pending,
      };
      const ex = await ctx.db.query('transactions').withIndex('by_connection', (q) => q.eq('connectionId', c._id).eq('externalId', t.externalId)).unique();
      if (ex) await ctx.db.replace(ex._id, doc); else await ctx.db.insert('transactions', doc);
    }
  },
});
export const finish = internalMutation({
  args: { connectionId: v.id('connections'), cursor: v.optional(v.string()), institution: v.optional(v.string()) },
  handler: async (ctx, a) => {
    const c = (await ctx.db.get(a.connectionId))!;
    await ctx.db.patch(c._id, {
      status: 'active', error: undefined, cursor: a.cursor, lastSyncedAt: Date.now(), syncStartedAt: undefined,
      ...(a.institution && (!c.institution || c.institution === 'SimpleFIN') ? { institution: a.institution } : {}),
    });
  },
});
export const failed = internalMutation({
  args: { connectionId: v.id('connections'), reauth: v.boolean(), message: v.string(), code: v.string() },
  handler: async (ctx, a) => {
    const c = await ctx.db.get(a.connectionId);
    if (!c) return;
    await ctx.db.patch(c._id, { status: a.reauth ? 'reauth' : 'error', error: a.message, syncStartedAt: undefined });
    await logEvent(ctx, c.userId, 'connection_error', { provider: c.provider, code: a.code });
  },
});

// ── Background sync: Pro only (each sync costs money at Plaid) ───────────────
export const due = internalQuery({ args: { hours: v.number() }, handler: async (ctx, a) => {
  const cutoff = Date.now() - a.hours * 3_600_000;
  const pros = await ctx.db.query('users').withIndex('by_plan', (q) => q.eq('plan', 'pro')).collect();
  const out: Id<'connections'>[] = [];
  for (const u of pros) {
    const conns: Doc<'connections'>[] = await ctx.db.query('connections').withIndex('by_user', (q) => q.eq('userId', u._id)).collect();
    for (const c of conns) {
      // PSD2 banks allow about 4 reads a day without the person present, so European banks wait longer.
      const due = c.provider === 'enablebanking' ? Math.min(cutoff, Date.now() - 8 * 3_600_000) : cutoff;
      if (c.provider !== 'demo' && c.provider !== 'upload' && (c.status === 'active' || c.status === 'error') && (c.lastSyncedAt ?? 0) < due) out.push(c._id);
      if (out.length >= 25) return out;
    }
  }
  return out;
} });
export const scheduledSync = internalAction({ args: {}, handler: async (ctx): Promise<void> => {
  const ids: Id<'connections'>[] = await ctx.runQuery(internal.connections.due, { hours: Number(process.env.SYNC_HOURS || 6) });
  for (const id of ids) await runSync(ctx, id);
} });
