import type { DB } from '../db/index.js';
import { auditEvents } from '../db/schema.js';

export type AuditType =
  | 'signup' | 'login' | 'login_failed' | 'logout' | 'password_changed' | 'session_revoked' | 'sessions_revoked'
  | 'connection_added' | 'connection_removed' | 'connection_error' | 'export' | 'profile_updated' | 'calendar_rotated'
  | 'subscription_cancelled' | 'subscription_kept' | 'plan_upgraded' | 'plan_downgraded';

/** Security-relevant events, visible to the person under Settings → Activity. Never contains secrets. */
export async function audit(db: DB, e: { userId: string | null; type: AuditType; ip?: string; meta?: Record<string, unknown> }) {
  try {
    await db.insert(auditEvents).values({ userId: e.userId, type: e.type, ip: e.ip ?? '', meta: e.meta ?? {} });
  } catch { /* auditing must never break the request */ }
}
