import { defineSchema, defineTable } from 'convex/server';
import { v } from 'convex/values';

// Pushback Cloud's data. Mirrors apps/api/src/db/schema.ts (the self-hosted PostgreSQL schema).
export default defineSchema({
  users: defineTable({
    /** WorkOS user id (the JWT subject). */
    workosId: v.string(),
    email: v.string(),
    name: v.string(),
    currency: v.string(),
    preferences: v.object({ letterName: v.optional(v.string()), last4: v.optional(v.string()), cardType: v.optional(v.union(v.literal('credit'), v.literal('debit'))) }),
    /** sha256 of the private calendar-feed token. The token itself is only ever shown once. */
    calendarToken: v.optional(v.string()),
    plan: v.union(v.literal('free'), v.literal('pro')),
    planStatus: v.optional(v.string()),
    planRenewsAt: v.optional(v.number()),
    planCancelsAtPeriodEnd: v.boolean(),
    stripeCustomerId: v.optional(v.string()),
    stripeSubscriptionId: v.optional(v.string()),
  })
    .index('by_workos', ['workosId'])
    .index('by_calendar', ['calendarToken'])
    .index('by_stripe', ['stripeCustomerId'])
    .index('by_plan', ['plan']),

  connections: defineTable({
    userId: v.id('users'),
    provider: v.union(v.literal('plaid'), v.literal('simplefin'), v.literal('enablebanking'), v.literal('upload'), v.literal('demo')),
    institution: v.string(),
    status: v.union(v.literal('active'), v.literal('syncing'), v.literal('error'), v.literal('reauth')),
    error: v.optional(v.string()),
    /** AES-256-GCM sealed access token / access URL. Never returned to clients. */
    secret: v.optional(v.string()),
    cursor: v.optional(v.string()),
    lastSyncedAt: v.optional(v.number()),
    /** Set while a sync runs, so two can't overlap (cleared on finish; stale after 10 minutes). */
    syncStartedAt: v.optional(v.number()),
  }).index('by_user', ['userId']),

  accounts: defineTable({
    userId: v.id('users'),
    connectionId: v.id('connections'),
    externalId: v.string(),
    name: v.string(),
    mask: v.union(v.string(), v.null()),
    type: v.union(v.string(), v.null()),
    currency: v.union(v.string(), v.null()),
    balance: v.union(v.number(), v.null()),
  }).index('by_connection', ['connectionId', 'externalId']).index('by_user', ['userId']),

  transactions: defineTable({
    userId: v.id('users'),
    connectionId: v.id('connections'),
    externalId: v.string(),
    accountExternalId: v.union(v.string(), v.null()),
    /** "Card name ••1234", denormalized so insights need no join. */
    account: v.union(v.string(), v.null()),
    /** The account's currency (ISO 4217), denormalized like `account`. */
    currency: v.optional(v.union(v.string(), v.null())),
    date: v.string(),
    desc: v.string(),
    amount: v.number(),
    pending: v.boolean(),
  }).index('by_user', ['userId']).index('by_connection', ['connectionId', 'externalId']),

  actions: defineTable({
    userId: v.id('users'),
    itemKey: v.string(),
    decision: v.optional(v.union(v.literal('keep'), v.literal('cancel'), v.null())),
    cancelledOn: v.optional(v.union(v.string(), v.null())),
    method: v.optional(v.union(v.string(), v.null())),
    confirmation: v.optional(v.union(v.string(), v.null())),
    notes: v.optional(v.union(v.string(), v.null())),
    label: v.optional(v.union(v.string(), v.null())),
    dismissed: v.optional(v.boolean()),
    updatedAt: v.number(),
  }).index('by_user', ['userId', 'itemKey']),

  trials: defineTable({
    userId: v.id('users'),
    name: v.string(),
    endsOn: v.string(),
    price: v.union(v.number(), v.null()),
  }).index('by_user', ['userId']),

  /** Subscriptions someone typed in instead of linking a bank. */
  manualSubs: defineTable({
    userId: v.id('users'),
    name: v.string(),
    amount: v.number(),
    cadence: v.union(v.literal('weekly'), v.literal('biweekly'), v.literal('monthly'), v.literal('quarterly'), v.literal('semiannual'), v.literal('annual')),
    nextOn: v.string(),
    currency: v.optional(v.union(v.string(), v.null())),
  }).index('by_user', ['userId']),

  /** ECB reference rates per 1 EUR, refreshed daily. */
  rates: defineTable({ date: v.string(), rates: v.record(v.string(), v.number()) }),

  events: defineTable({
    userId: v.id('users'),
    type: v.string(),
    meta: v.any(),
  }).index('by_user', ['userId']),
});
