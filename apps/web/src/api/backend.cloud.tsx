// Pushback Cloud backend: Convex for data (apps/cloud/convex), WorkOS AuthKit for sign-in.
// Only the `--mode cloud` build includes this file (via the @backend alias in vite.config.ts).
//
// The rest of the app talks to the same `Api` interface as the self-hosted and demo builds.
// On top of that, Convex pushes live results: when a sync lands or you cancel something on your
// phone, every open tab updates without a refresh.
import { Component, useEffect, type ReactNode } from 'react';
import { useQuery as useRQ, useQueryClient } from '@tanstack/react-query';
import { AuthKitProvider, useAuth } from '@workos-inc/authkit-react';
import { ConvexProviderWithAuthKit } from '@convex-dev/workos';
import { ConvexReactClient, useConvexAuth, useQuery } from 'convex/react';
import { anyApi } from 'convex/server';
import { ConvexError } from 'convex/values';
import { ApiError, type Api, type Config, type Connection, type Insights, type SyncResult, type User, type ActivityEvent, type UploadInput, type UploadResult, type Bank } from './types';
import { keys } from './query';
import { todayISO } from '../lib/format';

const env = import.meta.env;
const convex = new ConvexReactClient(env.VITE_CONVEX_URL as string);
// Untyped references (`api.users.me`), so this build doesn't depend on apps/cloud's generated code.
const fn = anyApi;

const today = () => { const [y, m, d] = todayISO().split('-').map(Number); return Math.floor(Date.UTC(y, m - 1, d) / 86_400_000); };

/** Convex errors carry {status, message, code}; turn them into the ApiError the UI already shows. */
function wrap(e: unknown): never {
  if (e instanceof ConvexError && e.data && typeof e.data === 'object') {
    const d = e.data as { status?: number; message?: string; code?: string };
    throw new ApiError(d.status ?? 400, d.message ?? 'Something went wrong.', d.code ?? 'error');
  }
  throw new ApiError(500, 'Something went wrong on our side. Try again in a moment.', 'server_error');
}
const q = <T,>(ref: any, args: object = {}) => convex.query(ref, args).catch(wrap) as Promise<T>;
const m = <T,>(ref: any, args: object = {}) => convex.mutation(ref, args).catch(wrap) as Promise<T>;
const a = <T,>(ref: any, args: object = {}) => convex.action(ref, args).catch(wrap) as Promise<T>;
const noPasswords = () => Promise.reject(new ApiError(400, 'Pushback Cloud signs you in with WorkOS (passkeys, Google or email link).', 'unsupported'));

class CloudApi implements Api {
  auth: { signIn: () => unknown; signUp: () => unknown; signOut: () => unknown } | null = null;
  private authed: boolean | null = null;
  private waiters: ((v: boolean) => void)[] = [];

  /** Called by <Bridge> once Convex knows whether the WorkOS token is valid. */
  settle(authed: boolean) {
    this.authed = authed;
    for (const w of this.waiters.splice(0)) w(authed);
  }
  private signedIn() {
    return this.authed !== null ? Promise.resolve(this.authed) : new Promise<boolean>((r) => this.waiters.push(r));
  }

  config() { return q<Config>(fn.config.get); }
  async me() {
    if (!(await this.signedIn())) return null;
    let u = await q<User | null>(fn.users.me);
    if (!u) { await a(fn.users.syncFromWorkOS); u = await q<User | null>(fn.users.me); } // first visit: create the account
    return u;
  }
  signUp = noPasswords;
  signIn = noPasswords;
  changePassword = noPasswords;
  async signOut() { await this.auth?.signOut(); return {}; }
  workosUrl() { return '#'; }
  startWorkos(intent: 'signin' | 'signup') { if (intent === 'signup') this.auth?.signUp(); else this.auth?.signIn(); }
  updateProfile(patch: { name?: string; currency?: string; preferences?: User['preferences'] }) { return m<User>(fn.users.updateProfile, patch); }
  // Devices are managed by WorkOS sessions; there is nothing per-device to list here.
  async sessions() { return []; }
  async revokeSession() {}
  async revokeOtherSessions() { return 0; }
  activity() { return q<ActivityEvent[]>(fn.users.activity); }

  connections() { return q<Connection[]>(fn.connections.list); }
  linkDemo() { return a<SyncResult>(fn.connections.linkDemo); }
  plaidLinkToken(connectionId?: string) { return a<{ linkToken: string }>(fn.connections.plaidLinkToken, connectionId ? { connectionId } : {}); }
  plaidExchange(publicToken: string, institution: string) { return a<SyncResult>(fn.connections.plaidExchange, { publicToken, institution }); }
  linkSimpleFin(setupToken: string) { return a<SyncResult>(fn.connections.linkSimpleFin, { setupToken }); }
  uploadStatement(input: UploadInput) { return a<UploadResult>(fn.connections.uploadStatement, input); }
  async banks(country: string) { return (await a<{ banks: Bank[] }>(fn.connections.ebBanks, { country })).banks; }
  startBankLink(input: { country: string; bank: string; maxConsentDays?: number; connectionId?: string }) { return a<{ url: string }>(fn.connections.ebStart, input); }
  sync(connectionId: string) { return a<SyncResult>(fn.connections.sync, { connectionId }); }
  async unlink(connectionId: string) { await a(fn.connections.unlink, { connectionId }); }

  insights() { return q<Insights>(fn.insights.get, { today: today() }); }
  async setAction(itemKey: string, patch: object) {
    const clean = Object.fromEntries(Object.entries(patch).filter(([k, v]) => v !== undefined && k !== 'itemKey' && k !== 'updatedAt'));
    await m(fn.insights.setAction, { itemKey, ...clean });
  }
  async clearAction(itemKey: string) { await m(fn.insights.clearAction, { itemKey }); }
  async addTrial(t: { name: string; endsOn: string; price?: number | null }) { await m(fn.insights.addTrial, t); }
  async removeTrial(id: string) { await m(fn.insights.removeTrial, { id }); }
  async addManual(s: { name: string; amount: number; cadence: string; nextOn: string; currency?: string | null }) { await m(fn.insights.addManual, s); }
  async removeManual(id: string) { await m(fn.insights.removeManual, { id }); }

  createCalendarFeed() { return a<{ url: string }>(fn.users.createCalendarFeed); }
  async disableCalendarFeed() { await m(fn.users.disableCalendarFeed); }
  async exportData() { return new Blob([JSON.stringify(await q(fn.users.exportData), null, 2)], { type: 'application/json' }); }
  async deleteAccount(confirm: string) { await a(fn.users.deleteAccount, { confirm }); }
  checkout(interval: 'month' | 'year') { return a<{ url: string }>(fn.billing.checkout, { interval }); }
  billingPortal() { return a<{ url: string }>(fn.billing.portal); }
}

const cloud = new CloudApi();
export function createApi(): Api { return cloud; }

/** Connects AuthKit and Convex to the app's query cache, and streams live results into it. */
function Bridge() {
  const auth = useAuth();
  const { isLoading, isAuthenticated } = useConvexAuth();
  const qc = useQueryClient();
  cloud.auth = auth;

  useEffect(() => {
    if (isLoading) return;
    cloud.settle(isAuthenticated);
    qc.invalidateQueries({ queryKey: keys.me });
  }, [isLoading, isAuthenticated, qc]);

  // Subscribe only once the account exists. On a first visit, users.me is null until
  // syncFromWorkOS creates the row, and these queries would fail with "Please sign in" until then.
  const me = useRQ({ queryKey: keys.me, queryFn: () => cloud.me(), staleTime: 60_000 }).data;
  return isAuthenticated && me ? <Quiet><Live /></Quiet> : null;
}

/** Live: Convex re-runs these on every relevant write and pushes the result here. */
function Live() {
  const qc = useQueryClient();
  const insights = useQuery(fn.insights.get, { today: today() });
  const connections = useQuery(fn.connections.list, {});
  useEffect(() => { if (insights) qc.setQueryData(keys.insights, insights); }, [insights, qc]);
  useEffect(() => { if (connections) qc.setQueryData(keys.connections, connections); }, [connections, qc]);
  return null;
}

/**
 * Convex's useQuery throws a failed query's error during render. Live updates are a bonus on top of
 * the regular fetches, so a failure here turns them off instead of taking the whole app down.
 */
class Quiet extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  componentDidCatch(e: unknown) { console.warn('Live updates paused:', e); }
  render() { return this.state.failed ? null : this.props.children; }
}

export function Backend({ children }: { children: ReactNode }) {
  return (
    <AuthKitProvider
      clientId={env.VITE_WORKOS_CLIENT_ID as string}
      // Back to wherever the app is served (works at a sub-path like /pushback/app/).
      redirectUri={(env.VITE_WORKOS_REDIRECT_URI as string | undefined) || `${window.location.origin}${window.location.pathname}`}
      // Best: a custom auth domain (WorkOS → Domains) keeps the refresh token in a secure same-site cookie.
      {...(env.VITE_WORKOS_API_HOSTNAME ? { apiHostname: env.VITE_WORKOS_API_HOSTNAME as string } : {})}
      // Hosts that can't have one (e.g. *.github.io) keep it in localStorage instead.
      {...(env.VITE_WORKOS_DEV_MODE === 'true' ? { devMode: true } : {})}
      onRedirectCallback={() => window.history.replaceState({}, '', `${window.location.pathname}#/`)}
    >
      <ConvexProviderWithAuthKit client={convex} useAuth={useAuth}>
        <Bridge />
        {children}
      </ConvexProviderWithAuthKit>
    </AuthKitProvider>
  );
}
