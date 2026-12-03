import type { Env } from '../env.js';
import { billingEnabled } from '../env.js';
import type { users } from '../db/schema.js';
import { HttpError } from './http.js';

type User = typeof users.$inferSelect;

/** Self-hosted (billing off): everyone has everything. Hosted: Pro unlocks the costly features. */
export const isPro = (env: Env, u: User) => !billingEnabled(env) || u.plan === 'pro';

/** Most bank connections a user may have. Real banks cost the host money per connection (Plaid bills per item). */
export const connectionLimit = (env: Env, u: User) => (isPro(env, u) ? 25 : env.FREE_CONNECTIONS);

export function requirePro(env: Env, u: User, feature: string) {
  if (!isPro(env, u)) throw new HttpError(402, `${feature} is part of Pushback Pro.`, 'plan_required');
}

export function publicPlan(env: Env, u: User) {
  return {
    tier: isPro(env, u) ? ('pro' as const) : ('free' as const),
    /** False when self-hosted: nothing to buy or manage. */
    billing: billingEnabled(env),
    status: u.planStatus,
    renewsAt: u.planRenewsAt,
    cancelsAtPeriodEnd: u.planCancelsAtPeriodEnd,
    canManage: !!u.stripeCustomerId,
    connectionLimit: connectionLimit(env, u),
  };
}
