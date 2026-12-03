// The GitHub Pages build has no server. This implements the same Api in the browser with the
// shared engine, so the demo behaves exactly like a self-hosted install. Nothing leaves the browser.
import type { Action, DemoAccount, ManualSubscription } from '@pushback/core';
// The engine (~100 KB) loads on first use, not with the page.
const core = () => import('@pushback/core');
import type { Api, Config, Connection, SessionInfo, ActivityEvent, User } from './types';
import { ApiError } from './types';

const KEY = 'pushback-demo-v2';
interface State {
  user: User | null;
  linked: { id: string; createdAt: string; lastSyncedAt: string } | null;
  actions: Record<string, Action>;
  trials: { id: string; name: string; endsOn: string; price?: number | null }[];
  manual: ManualSubscription[];
  activity: ActivityEvent[];
}
const empty = (): State => ({ user: null, linked: null, actions: {}, trials: [], manual: [], activity: [] });
// Only 'bank' operations pause briefly so their progress state is visible; everything else is instant.
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const today = () => Math.floor(Date.now() / 86_400_000);
const uid = () => (crypto.randomUUID ? crypto.randomUUID() : Math.random().toString(36).slice(2) + Date.now().toString(36));

export class DemoApi implements Api {
  private state: State = empty();
  private txCache: { day: number; accounts: DemoAccount[]; txs: { date: string; desc: string; amount: number; account: string }[] } | null = null;

  constructor() {
    try { const raw = localStorage.getItem(KEY); if (raw) this.state = { ...empty(), ...JSON.parse(raw) }; } catch { /* private mode */ }
  }
  private save() { try { localStorage.setItem(KEY, JSON.stringify(this.state)); } catch { /* ignore */ } }
  private log(type: string, meta: Record<string, unknown> = {}) {
    this.state.activity.unshift({ id: Date.now(), type, ip: 'this browser', meta, at: new Date().toISOString() });
    this.state.activity = this.state.activity.slice(0, 100);
  }
  private need() { if (!this.state.user) throw new ApiError(401, 'Please sign in.'); return this.state.user; }
  private async bank() {
    const d = today();
    if (!this.txCache || this.txCache.day !== d) {
      const accounts = (await core()).sampleAccounts(d);
      this.txCache = { day: d, accounts, txs: accounts.flatMap((a) => a.transactions.map((t) => ({ ...t, account: `${a.name} ••${a.mask}` }))) };
    }
    return this.txCache;
  }

  async config(): Promise<Config> {
    return { mode: 'demo', auth: { password: true, workos: false, signup: true }, providers: { plaid: null, simplefin: false, demo: true }, billing: { enabled: false } };
  }
  async me() { return this.state.user; }
  async signUp(i: { email: string; password: string; name?: string }) { return this.signIn(i, i.name); }
  async signIn(i: { email: string; password: string }, name?: string) {
    const email = i.email.trim().toLowerCase() || 'demo@pushback.app';
    this.state.user = {
      id: 'demo', email, name: name ?? this.state.user?.name ?? '', currency: 'USD', preferences: this.state.user?.preferences ?? {},
      hasPassword: true, workos: false, emailVerified: false, calendar: false, createdAt: this.state.user?.createdAt ?? new Date().toISOString(),
    };
    this.log('login', { method: 'demo' });
    this.save();
  }
  async signOut() { this.state.user = null; this.save(); return { redirect: null }; }
  workosUrl() { return '#'; }
  async updateProfile(patch: { name?: string; preferences?: User['preferences'] }) {
    const u = this.need();
    this.state.user = { ...u, ...(patch.name !== undefined ? { name: patch.name } : {}), preferences: { ...u.preferences, ...(patch.preferences || {}) } };
    this.log('profile_updated'); this.save();
    return this.state.user;
  }
  async changePassword() { this.log('password_changed'); this.save(); }
  async sessions(): Promise<SessionInfo[]> {
    this.need();
    return [{ id: 'this', current: true, userAgent: navigator.userAgent, ip: 'this browser', createdAt: this.state.user!.createdAt, lastSeenAt: new Date().toISOString() }];
  }
  async revokeSession() { }
  async revokeOtherSessions() { return 0; }
  async activity() { this.need(); return this.state.activity; }

  async connections(): Promise<Connection[]> {
    this.need();
    if (!this.state.linked) return [];
    return [{
      id: this.state.linked.id, provider: 'demo', institution: 'Demo Bank', status: 'active', error: null,
      createdAt: this.state.linked.createdAt, lastSyncedAt: this.state.linked.lastSyncedAt,
      accounts: (await this.bank()).accounts.map((a) => ({ id: a.id, name: a.name, mask: a.mask, type: a.type, currency: 'USD', balance: a.balance })),
    }];
  }
  async linkDemo() {
    this.need();
    await Promise.all([this.bank(), wait(450)]);
    const now = new Date().toISOString();
    this.state.linked = { id: uid(), createdAt: now, lastSyncedAt: now };
    this.log('connection_added', { provider: 'demo' }); this.save();
    return { ok: true, added: (await this.bank()).txs.length };
  }
  async plaidLinkToken(): Promise<{ linkToken: string }> { throw new ApiError(400, 'Plaid works on a self-hosted server. This demo uses Demo Bank.'); }
  async plaidExchange(): Promise<never> { throw new ApiError(400, 'Plaid works on a self-hosted server.'); }
  async linkSimpleFin(): Promise<never> { throw new ApiError(400, 'SimpleFIN works on a self-hosted server. This demo uses Demo Bank.'); }
  async sync() {
    await wait(300);
    if (this.state.linked) this.state.linked.lastSyncedAt = new Date().toISOString();
    this.save();
    return { ok: true, added: 0 };
  }
  async unlink() {
    this.state.linked = null;
    this.log('connection_removed', { provider: 'demo' }); this.save();
  }

  async insights() {
    this.need();
    const { buildInsights } = await core();
    return buildInsights({
      transactions: this.state.linked ? (await this.bank()).txs : [],
      actions: Object.values(this.state.actions),
      trials: this.state.trials,
      manual: this.state.manual,
      today: today(),
      lastSyncedAt: this.state.linked?.lastSyncedAt ?? null,
    });
  }
  async setAction(key: string, patch: Omit<Action, 'itemKey'>) {
    this.state.actions[key] = { ...(this.state.actions[key] || {}), ...patch, itemKey: key, updatedAt: new Date().toISOString() };
    if (patch.decision === 'cancel') this.log('subscription_cancelled', { item: key });
    this.save();
  }
  async clearAction(key: string) { delete this.state.actions[key]; this.save(); }
  async addTrial(t: { name: string; endsOn: string; price?: number | null }) { this.state.trials.push({ id: uid(), ...t }); this.save(); }
  async removeTrial(id: string) { this.state.trials = this.state.trials.filter((t) => t.id !== id); this.save(); }
  async addManual(s: Omit<ManualSubscription, 'id'>) { this.state.manual.push({ id: uid(), ...s }); this.log('subscription_added', { name: s.name }); this.save(); }
  async removeManual(id: string) {
    this.state.manual = this.state.manual.filter((s) => s.id !== id);
    delete this.state.actions['manual:' + id];
    this.save();
  }

  /** No server to host a live feed, so the demo hands over a one-time .ics file instead. */
  async createCalendarFeed() {
    const ins = await this.insights();
    const { buildICS, calendarEvents } = await core();
    const blob = new Blob([buildICS(calendarEvents(ins))], { type: 'text/calendar' });
    return { url: URL.createObjectURL(blob) };
  }
  async disableCalendarFeed() { }
  async exportData() {
    const payload = { exportedAt: new Date().toISOString(), note: 'Demo data generated in your browser.', ...this.state };
    return new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
  }
  async checkout(): Promise<{ url: string }> { throw new ApiError(400, 'The demo has nothing to buy.', 'demo'); }
  async billingPortal(): Promise<{ url: string }> { throw new ApiError(400, 'The demo has nothing to buy.', 'demo'); }
  async deleteAccount(confirm: string) {
    const u = this.need();
    if (confirm.trim().toLowerCase() !== u.email) throw new ApiError(400, 'Type your email address exactly to confirm.');
    this.state = empty(); this.save();
  }
}

