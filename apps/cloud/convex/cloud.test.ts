/// <reference types="vite/client" />
import { convexTest } from 'convex-test';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import schema from './schema';
import { api, internal } from './_generated/api';

const modules = import.meta.glob('./**/!(*.*.*)*.*s');
const today = Math.floor(Date.now() / 86_400_000);

function setup() {
  const t = convexTest(schema, modules);
  const as = (subject: string) => t.withIdentity({ subject, issuer: 'https://api.workos.com/' });
  return { t, as };
}
beforeEach(() => { vi.stubEnv('ENCRYPTION_KEY', 'a'.repeat(64)); vi.stubEnv('WORKOS_API_KEY', ''); });
afterEach(() => vi.unstubAllEnvs());

describe('Pushback Cloud (Convex)', () => {
  test('signing in creates an account; nothing is visible without a session', async () => {
    const { t, as } = setup();
    expect(await t.query(api.users.me, {})).toBeNull();
    await t.mutation(internal.users.upsert, { workosId: 'user_a', email: 'a@example.com', name: 'A' });
    const me = await as('user_a').query(api.users.me, {});
    expect(me?.email).toBe('a@example.com');
    expect(me?.plan.tier).toBe('pro'); // billing off: everything unlocked
    await expect(t.query(api.connections.list, {})).rejects.toThrow(/sign in/);
  });

  test('Demo Bank → insights with seats → decisions, isolated per user', async () => {
    const { t, as } = setup();
    await t.mutation(internal.users.upsert, { workosId: 'user_a', email: 'a@example.com', name: '' });
    await t.mutation(internal.users.upsert, { workosId: 'user_b', email: 'b@example.com', name: '' });
    const a = as('user_a');
    const r = await a.action(api.connections.linkDemo, {});
    expect(r.ok).toBe(true);
    expect(r.added).toBeGreaterThan(500);

    const ins = await a.query(api.insights.get, { today });
    expect(ins.totals.perMonth).toBeGreaterThan(800);
    const claude = ins.subscriptions.filter((s: any) => /Claude/.test(s.name));
    expect(claude.length).toBe(2); // two seats, not a "duplicate charge"

    await a.mutation(api.insights.setAction, { itemKey: 'm:netflix', decision: 'cancel', cancelledOn: '2026-12-01' });
    const after = await a.query(api.insights.get, { today });
    expect(after.totals.saved.count).toBe(1);

    // Someone else sees none of it, and can't touch the connection.
    const b = as('user_b');
    expect((await b.query(api.insights.get, { today })).subscriptions.length).toBe(0);
    const [conn] = await a.query(api.connections.list, {});
    await expect(b.action(api.connections.sync, { connectionId: conn.id as any })).rejects.toThrow();
  });

  test('hosted billing: free plan limits, webhook-applied upgrade, downgrade', async () => {
    vi.stubEnv('STRIPE_SECRET_KEY', 'sk_test'); vi.stubEnv('STRIPE_WEBHOOK_SECRET', 'whsec'); vi.stubEnv('STRIPE_PRICE_MONTHLY', 'price_m');
    const { t, as } = setup();
    const id = await t.mutation(internal.users.upsert, { workosId: 'user_f', email: 'f@example.com', name: '' });
    const f = as('user_f');
    expect((await f.query(api.users.me, {}))?.plan).toMatchObject({ tier: 'free', connectionLimit: 1, billing: true });
    await expect(f.action(api.users.createCalendarFeed, {})).rejects.toThrow(/Pro/);
    // Demo Bank never counts toward the limit; one real bank is allowed, a second isn't.
    await f.action(api.connections.linkDemo, {});
    await f.run(async (ctx) => { await ctx.db.insert('connections', { userId: id, provider: 'simplefin', institution: 'X', status: 'active' }); });
    await expect(f.query(internal.connections.canAdd, {})).rejects.toThrow(/free plan includes 1/);

    await t.mutation(internal.billing.setCustomer, { userId: id, customerId: 'cus_1' });
    await t.mutation(internal.billing.apply, { id: 'sub_1', customer: 'cus_1', status: 'active', cancelAtPeriodEnd: false, periodEnd: 1893456000 });
    expect((await f.query(api.users.me, {}))?.plan).toMatchObject({ tier: 'pro', connectionLimit: 25, renewsAt: '2030-01-01T00:00:00.000Z' });
    expect((await f.action(api.users.createCalendarFeed, {})).url).toMatch(/\/cal\/[\w-]{20,}\.ics$/);

    // An old subscription ending doesn't downgrade; the current one ending does.
    await t.mutation(internal.billing.apply, { id: 'sub_old', customer: 'cus_1', status: 'canceled', cancelAtPeriodEnd: false, periodEnd: null });
    expect((await f.query(api.users.me, {}))?.plan.tier).toBe('pro');
    await t.mutation(internal.billing.apply, { id: 'sub_1', customer: 'cus_1', status: 'canceled', cancelAtPeriodEnd: false, periodEnd: null });
    expect((await f.query(api.users.me, {}))?.plan.tier).toBe('free');
  });

  test('bank secrets are sealed with AES-GCM and never exported', async () => {
    const { t, as } = setup();
    await t.mutation(internal.users.upsert, { workosId: 'user_s', email: 's@example.com', name: '' });
    const { seal, open } = await import('./lib');
    const sealed = await seal('access-token-123');
    expect(sealed).not.toContain('access-token-123');
    expect(await open(sealed)).toBe('access-token-123');
    const s = as('user_s');
    const id = await s.run(async (ctx) => {
      const u = (await ctx.db.query('users').first())!;
      return ctx.db.insert('connections', { userId: u._id, provider: 'plaid', institution: 'Bank', status: 'active', secret: sealed, cursor: 'c' });
    });
    expect(id).toBeTruthy();
    const dump = JSON.stringify(await s.query(api.users.exportData, {}));
    expect(dump).not.toContain(sealed);
    expect(dump).not.toContain('"cursor"');
  });

  test('manual subscriptions: no bank, private, removable, deleted with the account', async () => {
    const { t, as } = setup();
    await t.mutation(internal.users.upsert, { workosId: 'user_m', email: 'm@example.com', name: '' });
    await t.mutation(internal.users.upsert, { workosId: 'user_o', email: 'o@example.com', name: '' });
    const m = as('user_m');
    const id = await m.mutation(api.insights.addManual, { name: 'Claude', amount: 20, cadence: 'monthly', nextOn: '2030-05-31' });
    await expect(m.mutation(api.insights.addManual, { name: '', amount: 20, cadence: 'monthly', nextOn: '2030-05-31' })).rejects.toThrow();
    let ins = await m.query(api.insights.get, { today });
    expect(ins.subscriptions).toHaveLength(1);
    expect(ins.subscriptions[0].merchant?.id).toBe('claude');
    expect(ins.totals.perYear).toBe(240);
    expect((await as('user_o').query(api.insights.get, { today })).subscriptions).toHaveLength(0);
    await as('user_o').mutation(api.insights.removeManual, { id });
    await m.mutation(api.insights.setAction, { itemKey: `manual:${id}`, decision: 'cancel', cancelledOn: '2026-12-01' });
    ins = await m.query(api.insights.get, { today });
    expect(ins.totals.saved.perYear).toBe(240);
    await m.mutation(api.insights.removeManual, { id });
    ins = await m.query(api.insights.get, { today });
    expect(ins.subscriptions).toHaveLength(0);
    expect(await t.run(async (ctx) => (await ctx.db.query('actions').collect()).length)).toBe(0);
    await m.mutation(api.insights.addManual, { name: 'Gym', amount: 30, cadence: 'monthly', nextOn: '2030-01-01' });
    await m.action(api.users.deleteAccount, { confirm: 'm@example.com' });
    expect(await t.run(async (ctx) => (await ctx.db.query('manualSubs').collect()).length)).toBe(0);
  });

  test('deleting the account removes everything', async () => {
    const { t, as } = setup();
    await t.mutation(internal.users.upsert, { workosId: 'user_d', email: 'd@example.com', name: '' });
    const d = as('user_d');
    await d.action(api.connections.linkDemo, {});
    await expect(d.action(api.users.deleteAccount, { confirm: 'nope@example.com' })).rejects.toThrow(/exactly/);
    await d.action(api.users.deleteAccount, { confirm: 'D@example.com' });
    expect(await d.query(api.users.me, {})).toBeNull();
    const left = await t.run(async (ctx) => (await ctx.db.query('transactions').collect()).length + (await ctx.db.query('events').collect()).length);
    expect(left).toBe(0);
  });
});
