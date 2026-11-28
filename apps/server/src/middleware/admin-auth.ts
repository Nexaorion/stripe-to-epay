import { and, eq, gt } from 'drizzle-orm';
import type { Context, MiddlewareHandler } from 'hono';
import { getCookie } from 'hono/cookie';
import { getDb } from '../db/index.js';
import { adminAuditLogs, adminSessions } from '../db/schema.js';
import { sha256Hex } from '../lib/crypto.js';

export const ADMIN_SESSION_COOKIE = 'se_admin_session';

export interface AdminContextVariables {
  adminSession: typeof adminSessions.$inferSelect;
}

const rateBuckets = new Map<string, { count: number; resetAt: number }>();

export function getClientIp(c: Context): string {
  const fwd = c.req.header('x-forwarded-for');
  if (fwd) return fwd.split(',')[0]?.trim() || '';
  return c.req.header('x-real-ip') || '';
}

export function checkAuthRateLimit(ip: string, limit = 10, windowMs = 5 * 60_000): boolean {
  const key = ip || 'unknown';
  const now = Date.now();
  const bucket = rateBuckets.get(key);
  if (!bucket || bucket.resetAt <= now) {
    rateBuckets.set(key, { count: 1, resetAt: now + windowMs });
    return true;
  }
  if (bucket.count >= limit) return false;
  bucket.count += 1;
  return true;
}

export function resetAuthRateLimit(ip: string): void {
  rateBuckets.delete(ip || 'unknown');
}

export const requireAdminAuth: MiddlewareHandler<{ Variables: AdminContextVariables }> = async (
  c,
  next,
) => {
  const rawToken = getCookie(c, ADMIN_SESSION_COOKIE);
  if (!rawToken) {
    return c.json({ error: '未登录或会话已过期' }, 401);
  }

  const db = getDb();
  const [session] = await db
    .select()
    .from(adminSessions)
    .where(and(eq(adminSessions.tokenHash, sha256Hex(rawToken)), gt(adminSessions.expiresAt, new Date())));

  if (!session) {
    return c.json({ error: '会话已失效，请重新登录' }, 401);
  }

  c.set('adminSession', session);
  await next();
};

export async function recordAdminAudit(
  c: Context,
  action: string,
  targetType = 'system',
  targetId?: string,
  detail?: Record<string, unknown>,
) {
  try {
    const db = getDb();
    await db.insert(adminAuditLogs).values({
      action,
      targetType,
      targetId: targetId ?? null,
      detail: detail ?? {},
      ipAddress: getClientIp(c),
    });
  } catch (err) {
    console.error('[audit]', err);
  }
}
