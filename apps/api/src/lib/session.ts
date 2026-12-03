import type { FastifyReply, FastifyRequest } from 'fastify';
import { and, eq, gt, lt } from 'drizzle-orm';
import type { DB } from '../db/index.js';
import { sessions, users } from '../db/schema.js';
import { randomToken, sha256, safeEqual } from './crypto.js';
import { forbidden, unauthorized } from './http.js';

const DAY = 86_400_000;
const LIFETIME = 30 * DAY; // sliding: every active day pushes expiry out again
const TOUCH_EVERY = 60 * 60_000;

export type SessionUser = typeof users.$inferSelect;
declare module 'fastify' {
  interface FastifyRequest { user: SessionUser | null; sessionId: string | null }
}

export class Sessions {
  readonly cookie: string;
  readonly csrfCookie: string;
  constructor(private db: DB, private secure: boolean) {
    // __Host- cookies can't be set by subdomains or over plain HTTP, and are pinned to this host.
    this.cookie = secure ? '__Host-pb_session' : 'pb_session';
    this.csrfCookie = secure ? '__Host-pb_csrf' : 'pb_csrf';
  }

  private opts(maxAgeMs: number, httpOnly = true) {
    return { path: '/', httpOnly, secure: this.secure, sameSite: 'lax' as const, maxAge: Math.floor(maxAgeMs / 1000) };
  }

  async create(req: FastifyRequest, reply: FastifyReply, userId: string, workosSid: string | null = null) {
    // A fresh id on every sign-in (no session fixation).
    const old = req.cookies[this.cookie];
    if (old) await this.db.delete(sessions).where(eq(sessions.id, sha256(old)));
    const token = randomToken(32);
    await this.db.insert(sessions).values({
      id: sha256(token), userId, workosSid, userAgent: String(req.headers['user-agent'] || '').slice(0, 300), ip: req.ip, expiresAt: new Date(Date.now() + LIFETIME),
    });
    reply.setCookie(this.cookie, token, this.opts(LIFETIME));
    this.issueCsrf(reply);
  }

  issueCsrf(reply: FastifyReply) {
    const t = randomToken(24);
    reply.setCookie(this.csrfCookie, t, this.opts(LIFETIME, false));
    return t;
  }

  async load(req: FastifyRequest) {
    req.user = null; req.sessionId = null;
    const token = req.cookies[this.cookie];
    if (!token || token.length > 100) return;
    const id = sha256(token);
    const rows = await this.db.select({ s: sessions, u: users }).from(sessions)
      .innerJoin(users, eq(users.id, sessions.userId))
      .where(and(eq(sessions.id, id), gt(sessions.expiresAt, new Date()))).limit(1);
    if (!rows.length) return;
    req.user = rows[0].u; req.sessionId = id;
    if (Date.now() - rows[0].s.lastSeenAt.getTime() > TOUCH_EVERY) {
      await this.db.update(sessions).set({ lastSeenAt: new Date(), expiresAt: new Date(Date.now() + LIFETIME), ip: req.ip }).where(eq(sessions.id, id));
    }
  }

  async destroy(req: FastifyRequest, reply: FastifyReply) {
    if (req.sessionId) await this.db.delete(sessions).where(eq(sessions.id, req.sessionId));
    reply.clearCookie(this.cookie, { path: '/' });
  }

  /** Double-submit CSRF: the header must echo the readable cookie. Cross-site pages can read neither. */
  checkCsrf(req: FastifyRequest) {
    const cookie = req.cookies[this.csrfCookie];
    const header = req.headers['x-csrf-token'];
    if (!cookie || typeof header !== 'string' || !safeEqual(cookie, header)) throw forbidden('Security check failed. Refresh the page and try again.');
  }

  purgeExpired() { return this.db.delete(sessions).where(lt(sessions.expiresAt, new Date())); }
}

export function requireUser(req: FastifyRequest): SessionUser {
  if (!req.user) throw unauthorized();
  return req.user;
}
