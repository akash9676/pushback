import { and, eq, inArray, lt, or, isNull, sql } from 'drizzle-orm';
import type { FastifyBaseLogger } from 'fastify';
import type { DB } from '../db/index.js';
import { accounts, connections, transactions, users } from '../db/schema.js';
import type { Vault } from '../lib/crypto.js';
import { audit } from '../lib/audit.js';
import { forgetAnalysis } from '../lib/analysis-cache.js';
import type { Plaid } from '../providers/plaid.js';
import type { SimpleFIN } from '../providers/simplefin.js';
import type { EnableBanking, EBSecret } from '../providers/enablebanking.js';
import { demoSync } from '../providers/demo.js';
import { ProviderError, type SyncResult, type ProviderTx } from '../providers/types.js';

export interface Providers { plaid: Plaid | null; simplefin: SimpleFIN; enablebanking: EnableBanking | null; vault: Vault }
type Connection = typeof connections.$inferSelect;

const CHUNK = 400;
const running = new Set<string>();

export async function syncConnection(db: DB, p: Providers, conn: Connection, log?: FastifyBaseLogger) {
  if (running.has(conn.id)) return { ok: true, skipped: true };
  running.add(conn.id);
  try {
    await db.update(connections).set({ status: 'syncing', error: null }).where(eq(connections.id, conn.id));
    let result: SyncResult;
    if (conn.provider === 'demo') result = demoSync();
    else if (conn.provider === 'plaid') {
      if (!p.plaid) throw new ProviderError('Plaid is not configured on this server.');
      result = await p.plaid.sync(p.vault.open(conn.secret!), conn.cursor);
    } else if (conn.provider === 'simplefin') {
      result = await p.simplefin.sync(p.vault.open(conn.secret!), conn.cursor);
    } else if (conn.provider === 'enablebanking') {
      if (!p.enablebanking) throw new ProviderError('Enable Banking is not configured on this server.');
      result = await p.enablebanking.sync(JSON.parse(p.vault.open(conn.secret!)) as EBSecret, conn.cursor);
    } else {
      await db.update(connections).set({ status: 'active' }).where(eq(connections.id, conn.id));
      return { ok: true };
    }
    await store(db, conn, result);
    forgetAnalysis(conn.userId);
    await db.update(connections).set({
      status: 'active', error: null, cursor: result.cursor, lastSyncedAt: new Date(),
      ...(result.institution && !conn.institution ? { institution: result.institution } : {}),
    }).where(eq(connections.id, conn.id));
    return { ok: true, added: result.added.length };
  } catch (err) {
    const pe = err instanceof ProviderError ? err : null;
    const message = pe ? pe.message : 'Sync failed. We will try again later.';
    if (!pe) log?.error({ err, connectionId: conn.id }, 'sync failed');
    await db.update(connections).set({ status: pe?.kind === 'reauth' ? 'reauth' : 'error', error: message }).where(eq(connections.id, conn.id));
    await audit(db, { userId: conn.userId, type: 'connection_error', meta: { provider: conn.provider, code: pe?.code || '' } });
    return { ok: false, error: message, reauth: pe?.kind === 'reauth' };
  } finally {
    running.delete(conn.id);
  }
}

export async function store(db: DB, conn: Connection, r: SyncResult) {
  await db.transaction(async (tx) => {
    for (const a of r.accounts) {
      await tx.insert(accounts).values({ ...a, connectionId: conn.id, userId: conn.userId })
        .onConflictDoUpdate({ target: [accounts.connectionId, accounts.externalId], set: { name: a.name, mask: a.mask, type: a.type, currency: a.currency, balance: a.balance } });
    }
    if (r.replaceAll) await tx.delete(transactions).where(eq(transactions.connectionId, conn.id));
    if (r.removed.length) {
      for (let i = 0; i < r.removed.length; i += CHUNK) {
        await tx.delete(transactions).where(and(eq(transactions.connectionId, conn.id), inArray(transactions.externalId, r.removed.slice(i, i + CHUNK))));
      }
    }
    const rows = [...r.added, ...r.modified].map((t: ProviderTx) => ({
      userId: conn.userId, connectionId: conn.id, accountExternalId: t.accountExternalId, externalId: t.externalId,
      postedOn: t.postedOn, description: t.description, amount: Math.round(t.amount * 100) / 100, pending: t.pending,
    }));
    for (let i = 0; i < rows.length; i += CHUNK) {
      await tx.insert(transactions).values(rows.slice(i, i + CHUNK)).onConflictDoUpdate({
        target: [transactions.connectionId, transactions.externalId],
        set: { postedOn: sql`excluded.posted_on`, description: sql`excluded.description`, amount: sql`excluded.amount`, pending: sql`excluded.pending`, accountExternalId: sql`excluded.account_external_id` },
      });
    }
  });
}

/** Background refresh for real bank connections. */
export function startScheduler(db: DB, p: Providers, hours: number, log: FastifyBaseLogger, opts: { proOnly?: boolean } = {}) {
  if (!hours) return () => undefined;
  const tick = async () => {
    const cutoff = new Date(Date.now() - hours * 3_600_000);
    // On a paid hosted instance, background sync is a Pro feature (each sync costs the host money).
    // PSD2 banks allow about 4 reads a day without the person present, so European banks wait longer.
    const psd2Cutoff = new Date(Date.now() - Math.max(hours, 8) * 3_600_000);
    const due = await db.select({ c: connections }).from(connections).innerJoin(users, eq(users.id, connections.userId)).where(and(
      inArray(connections.provider, ['plaid', 'simplefin', 'enablebanking']),
      inArray(connections.status, ['active', 'error']),
      or(
        and(inArray(connections.provider, ['plaid', 'simplefin']), or(isNull(connections.lastSyncedAt), lt(connections.lastSyncedAt, cutoff))),
        and(eq(connections.provider, 'enablebanking'), or(isNull(connections.lastSyncedAt), lt(connections.lastSyncedAt, psd2Cutoff))),
      ),
      opts.proOnly ? eq(users.plan, 'pro') : undefined,
    )).limit(25);
    for (const { c } of due) await syncConnection(db, p, c, log);
  };
  const timer = setInterval(() => { tick().catch((err) => log.error({ err }, 'scheduled sync failed')); }, 15 * 60_000);
  timer.unref();
  return () => clearInterval(timer);
}
