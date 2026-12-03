import { sql } from 'drizzle-orm';
import {
  pgTable, uuid, text, timestamp, boolean, numeric, date, jsonb, bigserial, index, uniqueIndex, primaryKey,
} from 'drizzle-orm/pg-core';

const created = () => timestamp('created_at', { withTimezone: true }).notNull().defaultNow();

export const users = pgTable('users', {
  id: uuid('id').primaryKey().default(sql`gen_random_uuid()`),
  email: text('email').notNull(),
  name: text('name').notNull().default(''),
  /** Null for people who only sign in through WorkOS. */
  passwordHash: text('password_hash'),
  workosId: text('workos_id'),
  emailVerified: boolean('email_verified').notNull().default(false),
  /** Display currency for totals, or 'auto' (the one most charges are in). */
  currency: text('currency').notNull().default('auto'),
  /** Letter details (name on card, last 4, card type). Never card numbers. */
  preferences: jsonb('preferences').$type<{ letterName?: string; last4?: string; cardType?: 'credit' | 'debit' }>().notNull().default({}),
  calendarToken: text('calendar_token'),
  /** Only meaningful when billing is on (hosted). Self-hosted instances treat everyone as Pro. */
  plan: text('plan', { enum: ['free', 'pro'] }).notNull().default('free'),
  /** Stripe subscription status, e.g. active, trialing, past_due, canceled. */
  planStatus: text('plan_status'),
  planRenewsAt: timestamp('plan_renews_at', { withTimezone: true }),
  planCancelsAtPeriodEnd: boolean('plan_cancels_at_period_end').notNull().default(false),
  stripeCustomerId: text('stripe_customer_id'),
  stripeSubscriptionId: text('stripe_subscription_id'),
  createdAt: created(),
}, (t) => [
  uniqueIndex('users_stripe_customer_idx').on(t.stripeCustomerId),
  uniqueIndex('users_email_idx').on(sql`lower(${t.email})`),
  uniqueIndex('users_calendar_idx').on(t.calendarToken),
  uniqueIndex('users_workos_idx').on(t.workosId),
]);

export const sessions = pgTable('sessions', {
  /** sha256 of the cookie value. The raw token is never stored. */
  id: text('id').primaryKey(),
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  userAgent: text('user_agent').notNull().default(''),
  ip: text('ip').notNull().default(''),
  /** WorkOS session id, so signing out here also ends the hosted sign-in session. */
  workosSid: text('workos_sid'),
  createdAt: created(),
  lastSeenAt: timestamp('last_seen_at', { withTimezone: true }).notNull().defaultNow(),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
}, (t) => [index('sessions_user_idx').on(t.userId)]);

export const connections = pgTable('connections', {
  id: uuid('id').primaryKey().default(sql`gen_random_uuid()`),
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  provider: text('provider', { enum: ['plaid', 'simplefin', 'enablebanking', 'demo', 'upload'] }).notNull(),
  institution: text('institution').notNull().default(''),
  status: text('status', { enum: ['active', 'syncing', 'error', 'reauth'] }).notNull().default('active'),
  error: text('error'),
  /** Provider credentials (access token / access URL), AES-256-GCM encrypted. */
  secret: text('secret'),
  cursor: text('cursor'),
  createdAt: created(),
  lastSyncedAt: timestamp('last_synced_at', { withTimezone: true }),
}, (t) => [index('connections_user_idx').on(t.userId)]);

export const accounts = pgTable('accounts', {
  id: uuid('id').primaryKey().default(sql`gen_random_uuid()`),
  connectionId: uuid('connection_id').notNull().references(() => connections.id, { onDelete: 'cascade' }),
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  externalId: text('external_id').notNull(),
  name: text('name').notNull().default(''),
  mask: text('mask'),
  type: text('type'),
  currency: text('currency'),
  balance: numeric('balance', { precision: 14, scale: 2, mode: 'number' }),
}, (t) => [uniqueIndex('accounts_ext_idx').on(t.connectionId, t.externalId)]);

export const transactions = pgTable('transactions', {
  id: uuid('id').primaryKey().default(sql`gen_random_uuid()`),
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  connectionId: uuid('connection_id').notNull().references(() => connections.id, { onDelete: 'cascade' }),
  accountExternalId: text('account_external_id'),
  externalId: text('external_id').notNull(),
  postedOn: date('posted_on', { mode: 'string' }).notNull(),
  description: text('description').notNull(),
  /** Positive = money out (a charge). Negative = money in. */
  amount: numeric('amount', { precision: 12, scale: 2, mode: 'number' }).notNull(),
  pending: boolean('pending').notNull().default(false),
}, (t) => [
  uniqueIndex('tx_ext_idx').on(t.connectionId, t.externalId),
  index('tx_user_date_idx').on(t.userId, t.postedOn),
]);

/** What the user decided or did about one detected subscription. */
export const subscriptionActions = pgTable('subscription_actions', {
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  itemKey: text('item_key').notNull(),
  decision: text('decision', { enum: ['keep', 'cancel'] }),
  cancelledOn: date('cancelled_on', { mode: 'string' }),
  method: text('method'),
  confirmation: text('confirmation'),
  notes: text('notes'),
  /** The person's own name for a seat, e.g. "work account" or the login email it belongs to. */
  label: text('label'),
  dismissed: boolean('dismissed').notNull().default(false),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => [primaryKey({ columns: [t.userId, t.itemKey] })]);

export const trials = pgTable('trials', {
  id: uuid('id').primaryKey().default(sql`gen_random_uuid()`),
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  name: text('name').notNull(),
  endsOn: date('ends_on', { mode: 'string' }).notNull(),
  price: numeric('price', { precision: 10, scale: 2, mode: 'number' }),
  createdAt: created(),
}, (t) => [index('trials_user_idx').on(t.userId)]);

/** Subscriptions someone typed in instead of linking a bank (no bank needed, e.g. outside Plaid's countries). */
export const manualSubscriptions = pgTable('manual_subscriptions', {
  id: uuid('id').primaryKey().default(sql`gen_random_uuid()`),
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  name: text('name').notNull(),
  amount: numeric('amount', { precision: 10, scale: 2, mode: 'number' }).notNull(),
  cadence: text('cadence', { enum: ['weekly', 'biweekly', 'monthly', 'quarterly', 'semiannual', 'annual'] }).notNull(),
  /** The next renewal when it was entered; the engine rolls it forward. */
  nextOn: date('next_on', { mode: 'string' }).notNull(),
  /** ISO 4217; null = the display currency. */
  currency: text('currency'),
  createdAt: created(),
}, (t) => [index('manual_subscriptions_user_idx').on(t.userId)]);

export const auditEvents = pgTable('audit_events', {
  id: bigserial('id', { mode: 'number' }).primaryKey(),
  userId: uuid('user_id').references(() => users.id, { onDelete: 'cascade' }),
  type: text('type').notNull(),
  meta: jsonb('meta').$type<Record<string, unknown>>().notNull().default({}),
  ip: text('ip').notNull().default(''),
  createdAt: created(),
}, (t) => [index('audit_user_idx').on(t.userId, t.createdAt)]);
