// The GitHub Pages build has no server. This implements the same Api in the browser with the
// shared engine, so the demo behaves exactly like a self-hosted install. Nothing leaves the browser.
import type { Action, DemoAccount, ManualSubscription } from '@pushback/core';
// The engine (~100 KB) loads on first use, not with the page.
const core = () => import('@pushback/core');
import type { Api, Config, Connection, SessionInfo, ActivityEvent, User, UploadInput, UploadResult } from './types';
import { ApiError } from './types';

const KEY = 'pushback-demo-v2';
interface State {
  user: User | null;
  linked: { id: string; createdAt: string; lastSyncedAt: string } | null;
  actions: Record<string, Action>;
  trials: { id: string; name: string; endsOn: string; price?: number | null }[];
  manual: ManualSubscription[];
  /** Statements uploaded in the demo, kept only in this browser. */
  uploads: { id: string; name: string; currency: string; createdAt: string; txs: { date: string; desc: string; amount: number; currency?: string }[] }[];
  activity: ActivityEvent[];
}
const empty = (): State => ({ user: null, linked: null, actions: {}, trials: [], manual: [], uploads: [], activity: [] });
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
    return { mode: 'demo', auth: { password: true, workos: false, signup: true }, providers: { plaid: null, simplefin: false, enablebanking: false, upload: true, demo: true }, billing: { enabled: false } };
  }
  async me() { return this.state.user; }
  async signUp(i: { email: string; password: string; name?: string }) { return this.signIn(i, i.name); }
  async signIn(i: { email: string; password: string }, name?: string) {
    const email = i.email.trim().toLowerCase() || 'demo@pushback.app';
    this.state.user = {
      id: 'demo', email, name: name ?? this.state.user?.name ?? '', currency: this.state.user?.currency ?? 'auto', preferences: this.state.user?.preferences ?? {},
      hasPassword: true, workos: false, emailVerified: false, calendar: false, createdAt: this.state.user?.createdAt ?? new Date().toISOString(),
    };
    this.log('login', { method: 'demo' });
    this.save();
  }
  async signOut() { this.state.user = null; this.save(); return { redirect: null }; }
  workosUrl() { return '#'; }
  async updateProfile(patch: { name?: string; currency?: string; preferences?: User['preferences'] }) {
    const u = this.need();
    this.state.user = { ...u, ...(patch.name !== undefined ? { name: patch.name } : {}), ...(patch.currency ? { currency: patch.currency } : {}), preferences: { ...u.preferences, ...(patch.preferences || {}) } };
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
    const uploads: Connection[] = this.state.uploads.map((u) => ({
      id: u.id, provider: 'upload', institution: u.name, status: 'active', error: null, createdAt: u.createdAt, lastSyncedAt: u.createdAt,
      accounts: [...new Set(u.txs.map((t) => t.currency || u.currency))].map((c) => ({ id: `${u.id}:${c}`, name: u.name, mask: null, type: null, currency: c, balance: null })),
    }));
    if (!this.state.linked) return uploads;
    return [{
      id: this.state.linked.id, provider: 'demo', institution: 'Demo Bank', status: 'active', error: null,
      createdAt: this.state.linked.createdAt, lastSyncedAt: this.state.linked.lastSyncedAt,
      accounts: (await this.bank()).accounts.map((a) => ({ id: a.id, name: a.name, mask: a.mask, type: a.type, currency: 'USD', balance: a.balance })),
    }, ...uploads];
  }
  async uploadStatement(input: UploadInput): Promise<UploadResult> {
    const u = this.need();
    const { parseStatement, normCurrency } = await core();
    const parsed = parseStatement(input.text, input.filename);
    if (!parsed.transactions.length) throw new ApiError(400, parsed.warnings?.[0] || 'No transactions found in that file. Try the CSV export from your bank.');
    const currency = normCurrency(input.currency) || parsed.currency || normCurrency(u.currency) || 'USD';
    const txs = parsed.transactions.map((t) => ({ date: t.date, desc: t.desc, amount: t.amount, ...(t.currency ? { currency: t.currency } : {}) }));
    const existing = input.connectionId ? this.state.uploads.find((x) => x.id === input.connectionId) : null;
    let id: string;
    if (existing) {
      const seen = new Set(existing.txs.map((t) => `${t.date}|${t.amount}|${t.desc}`));
      existing.txs.push(...txs.filter((t) => !seen.has(`${t.date}|${t.amount}|${t.desc}`)));
      id = existing.id;
    } else {
      id = uid();
      this.state.uploads.push({ id, name: input.name, currency, createdAt: new Date().toISOString(), txs });
      this.log('connection_added', { provider: 'upload' });
    }
    try { this.save(); } catch { /* storage full: still works until reload */ }
    const dates = txs.map((t) => t.date).sort();
    return { id, ok: true, added: txs.length, currency, from: dates[0], to: dates[dates.length - 1], warnings: parsed.warnings ?? [] };
  }
  async banks(): Promise<never> { throw new ApiError(400, 'Linking European banks works on a self-hosted server with Enable Banking. In the demo, upload a statement instead.'); }
  async startBankLink(): Promise<never> { throw new ApiError(400, 'Linking European banks works on a self-hosted server with Enable Banking.'); }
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
  async unlink(id: string) {
    if (this.state.uploads.some((u) => u.id === id)) this.state.uploads = this.state.uploads.filter((u) => u.id !== id);
    else this.state.linked = null;
    this.log('connection_removed', { provider: 'demo' }); this.save();
  }

  async insights() {
    this.need();
    const { buildInsights } = await core();
    const uploaded = this.state.uploads.flatMap((u) => u.txs.map((t) => ({ ...t, currency: t.currency || u.currency, account: u.name })));
    return buildInsights({
      currency: this.state.user?.currency || 'auto',
      transactions: [...(this.state.linked ? (await this.bank()).txs.map((t) => ({ ...t, currency: 'USD' })) : []), ...uploaded],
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

