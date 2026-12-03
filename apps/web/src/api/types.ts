import type { Insights, Action, ManualSubscription } from '@pushback/core';
export type { Insights, Item, Action, Alert, Service, Upcoming, Trial, Verification, ManualSubscription } from '@pushback/core';

export interface Config {
  mode: 'server' | 'demo' | 'cloud';
  auth: { password: boolean; workos: boolean; signup: boolean };
  providers: { plaid: string | null; simplefin: boolean; demo: boolean };
  /** Only on a paid hosted instance. Self-hosted servers and the demo have everything unlocked. */
  billing?: { enabled: true; monthly: string; yearly: string | null; freeConnections: number } | { enabled: false };
}

export interface Plan {
  tier: 'free' | 'pro';
  billing: boolean;
  status: string | null;
  renewsAt: string | null;
  cancelsAtPeriodEnd: boolean;
  canManage: boolean;
  connectionLimit: number;
}

export interface User {
  id: string;
  email: string;
  name: string;
  currency: string;
  preferences: { letterName?: string; last4?: string; cardType?: 'credit' | 'debit' };
  hasPassword: boolean;
  workos: boolean;
  emailVerified: boolean;
  calendar: boolean;
  createdAt: string;
  /** Missing (demo) means everything is unlocked. */
  plan?: Plan;
}

export interface BankAccount { id: string; name: string; mask: string | null; type: string | null; currency: string | null; balance: number | null }
export interface Connection {
  id: string;
  provider: 'plaid' | 'simplefin' | 'demo' | 'upload';
  institution: string;
  status: 'active' | 'syncing' | 'error' | 'reauth';
  error: string | null;
  createdAt: string;
  lastSyncedAt: string | null;
  accounts: BankAccount[];
}

export interface SessionInfo { id: string; current: boolean; userAgent: string; ip: string; createdAt: string; lastSeenAt: string }
export interface ActivityEvent { id: number; type: string; ip: string; meta: Record<string, unknown>; at: string }
export interface SyncResult { ok: boolean; error?: string; reauth?: boolean; added?: number }

export interface Api {
  config(): Promise<Config>;
  me(): Promise<User | null>;
  signUp(input: { email: string; password: string; name?: string }): Promise<void>;
  signIn(input: { email: string; password: string }): Promise<void>;
  signOut(): Promise<{ redirect?: string | null }>;
  workosUrl(intent: 'signin' | 'signup'): string;
  /** When set, sign-in starts in code (AuthKit's PKCE redirect) instead of following workosUrl. */
  startWorkos?(intent: 'signin' | 'signup'): void;
  updateProfile(patch: { name?: string; preferences?: User['preferences'] }): Promise<User>;
  changePassword(current: string | undefined, next: string): Promise<void>;
  sessions(): Promise<SessionInfo[]>;
  revokeSession(id: string): Promise<void>;
  revokeOtherSessions(): Promise<number>;
  activity(): Promise<ActivityEvent[]>;

  connections(): Promise<Connection[]>;
  linkDemo(): Promise<SyncResult>;
  plaidLinkToken(connectionId?: string): Promise<{ linkToken: string }>;
  plaidExchange(publicToken: string, institution: string): Promise<SyncResult>;
  linkSimpleFin(setupToken: string): Promise<SyncResult>;
  sync(connectionId: string): Promise<SyncResult>;
  unlink(connectionId: string): Promise<void>;

  insights(): Promise<Insights>;
  setAction(itemKey: string, patch: Omit<Action, 'itemKey'>): Promise<void>;
  clearAction(itemKey: string): Promise<void>;
  addTrial(t: { name: string; endsOn: string; price?: number | null }): Promise<void>;
  removeTrial(id: string): Promise<void>;
  /** A subscription typed in by hand: no bank needed. */
  addManual(s: Omit<ManualSubscription, 'id'>): Promise<void>;
  removeManual(id: string): Promise<void>;

  createCalendarFeed(): Promise<{ url: string }>;
  disableCalendarFeed(): Promise<void>;
  exportData(): Promise<Blob>;
  deleteAccount(confirm: string, password?: string): Promise<void>;
  checkout(interval: 'month' | 'year'): Promise<{ url: string }>;
  billingPortal(): Promise<{ url: string }>;
}

export class ApiError extends Error {
  constructor(public status: number, message: string, public code = 'error') { super(message); }
}
