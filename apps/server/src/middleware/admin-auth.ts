import crypto from 'node:crypto';
import net from 'node:net';
import { getConnInfo } from '@hono/node-server/conninfo';
import { normalizeAdminPath, type SiteSettingsInput } from '@stripe-to-epay/shared';
import { and, eq, gt } from 'drizzle-orm';
import type { Context, MiddlewareHandler } from 'hono';
import { getCookie } from 'hono/cookie';
import { getDb } from '../db/index.js';
import { adminAuditLogs, adminSessions } from '../db/schema.js';
import { getEnv } from '../env.js';
import { sha256Hex } from '../lib/crypto.js';
import { FixedWindowRateLimiter } from '../lib/rate-limit.js';

export const ADMIN_SESSION_COOKIE = 'se_admin_session';
export const ADMIN_ENTRY_HEADER = 'x-admin-entry';

export interface AdminContextVariables {
  adminSession: typeof adminSessions.$inferSelect;
}

const authRateLimiter = new FixedWindowRateLimiter();
const entryProbeLimiter = new FixedWindowRateLimiter();

function normalizeIpAddress(raw: string | undefined): string {
  if (!raw) return '';
  let ip = raw.trim();
  if (!ip) return '';
  if (ip.startsWith('::ffff:')) {
    const mapped = ip.slice('::ffff:'.length);
    if (net.isIPv4(mapped)) {
      ip = mapped;
    }
  }
  return net.isIP(ip) ? ip : '';
}

function buildTrustedProxyMatcher(entries: string[]): net.BlockList | null {
  if (entries.length === 0) return null;
  const blockList = new net.BlockList();
  let added = false;

  const addEntry = (token: string) => {
    const trimmed = token.trim();
    if (!trimmed) return;
    const lower = trimmed.toLowerCase();
    if (lower === 'loopback') {
      blockList.addSubnet('127.0.0.0', 8, 'ipv4');
      blockList.addAddress('::1', 'ipv6');
      added = true;
      return;
    }
    if (lower === 'private') {
      blockList.addSubnet('10.0.0.0', 8, 'ipv4');
      blockList.addSubnet('172.16.0.0', 12, 'ipv4');
      blockList.addSubnet('192.168.0.0', 16, 'ipv4');
      blockList.addSubnet('fc00::', 7, 'ipv6');
      blockList.addSubnet('fe80::', 10, 'ipv6');
      added = true;
      return;
    }

    const slashIdx = trimmed.indexOf('/');
    if (slashIdx > 0) {
      const addr = normalizeIpAddress(trimmed.slice(0, slashIdx));
      const rawPrefix = trimmed.slice(slashIdx + 1);
      if (!/^\d+$/.test(rawPrefix)) {
        return;
      }
      const prefix = Number(rawPrefix);
      const kind = net.isIP(addr);
      if (kind === 4 && prefix >= 0 && prefix <= 32) {
        blockList.addSubnet(addr, prefix, 'ipv4');
        added = true;
      } else if (kind === 6 && prefix >= 0 && prefix <= 128) {
        blockList.addSubnet(addr, prefix, 'ipv6');
        added = true;
      }
      return;
    }

    const ip = normalizeIpAddress(trimmed);
    const kind = net.isIP(ip);
    if (kind === 4) {
      blockList.addAddress(ip, 'ipv4');
      added = true;
    } else if (kind === 6) {
      blockList.addAddress(ip, 'ipv6');
      added = true;
    }
  };

  for (const entry of entries) {
    addEntry(entry);
  }
  return added ? blockList : null;
}

function getTrustedProxiesFromEnv(): string[] {
  return (process.env.TRUSTED_PROXY_IPS ?? '')
    .split(',')
    .map((entry) => entry.trim())
    .filter(Boolean);
}

function getConnectionPeerIp(c: Context): string {
  const env = c.env as
    | {
        incoming?: { socket?: { remoteAddress?: string } };
        server?: { incoming?: { socket?: { remoteAddress?: string } } };
      }
    | undefined;
  if (!env?.incoming?.socket && !env?.server?.incoming?.socket) {
    return '';
  }
  try {
    const info = getConnInfo(c);
    return normalizeIpAddress(info.remote.address);
  } catch {
    return '';
  }
}

export function isValidAdminEntry(candidate: string | undefined, configuredAdminPath: string): boolean {
  if (!candidate || !candidate.trim()) return false;
  const a = crypto.createHash('sha256').update(normalizeAdminPath(candidate)).digest();
  const b = crypto.createHash('sha256').update(normalizeAdminPath(configuredAdminPath)).digest();
  return crypto.timingSafeEqual(a, b);
}

export function checkEntryProbeRateLimit(ip: string, limit = 30, windowMs = 5 * 60_000): boolean {
  return entryProbeLimiter.check(ip, limit, windowMs);
}

export function resetEntryProbeRateLimits(): void {
  entryProbeLimiter.clear();
}

export function createRequireAdminEntry(
  loadSiteSettings: () => Promise<Pick<SiteSettingsInput, 'adminPath'>>,
): MiddlewareHandler {
  return async (c, next) => {
    const candidate = c.req.header(ADMIN_ENTRY_HEADER);
    if (!candidate || !candidate.trim()) {
      return c.json({ error: 'Not Found' }, 404);
    }

    const ip = getClientIp(c);
    if (!checkEntryProbeRateLimit(ip)) {
      return c.json({ error: 'Too Many Requests' }, 429);
    }

    const site = await loadSiteSettings();
    if (!isValidAdminEntry(candidate, site.adminPath)) {
      return c.json({ error: 'Not Found' }, 404);
    }
    await next();
  };
}

export function getClientIp(c: Context, trustedProxies = getTrustedProxiesFromEnv()): string {
  const peerIp = getConnectionPeerIp(c);
  if (!peerIp) return '';

  const matcher = buildTrustedProxyMatcher(trustedProxies);
  const peerType = net.isIP(peerIp) === 6 ? 'ipv6' : 'ipv4';
  if (!matcher || !matcher.check(peerIp, peerType)) {
    return peerIp;
  }

  const realIp = normalizeIpAddress(c.req.header('x-real-ip'));
  if (realIp) {
    return realIp;
  }

  const fwd = c.req.header('x-forwarded-for');
  if (fwd) {
    const parts = fwd.split(',').map((item) => normalizeIpAddress(item)).filter(Boolean);
    for (let i = parts.length - 1; i >= 0; i -= 1) {
      const candidate = parts[i]!;
      const kind = net.isIP(candidate) === 6 ? 'ipv6' : 'ipv4';
      if (!matcher.check(candidate, kind)) {
        return candidate;
      }
    }
    if (parts[0]) {
      return parts[0];
    }
  }

  return peerIp;
}

export function checkAuthRateLimit(ip: string, limit = 10, windowMs = 5 * 60_000): boolean {
  return authRateLimiter.check(ip, limit, windowMs);
}

export function resetAuthRateLimit(ip: string): void {
  authRateLimiter.reset(ip);
}

function getAllowedAdminOrigins(c: Context): Set<string> {
  const allowed = new Set<string>();
  try {
    allowed.add(new URL(c.req.url).origin);
  } catch {
    // Ignore malformed request URL
  }
  try {
    allowed.add(new URL(getEnv().publicUrl).origin);
  } catch {
    // Env may be unconfigured in unit tests
  }
  return allowed;
}

function isSameOriginAdminRequest(c: Context): boolean {
  const secFetchSite = c.req.header('sec-fetch-site')?.trim().toLowerCase();
  if (secFetchSite === 'cross-site') {
    return false;
  }

  const allowedOrigins = getAllowedAdminOrigins(c);
  const originHeader = c.req.header('origin')?.trim();
  if (originHeader) {
    try {
      return allowedOrigins.has(new URL(originHeader).origin);
    } catch {
      return false;
    }
  }

  const method = c.req.method.toUpperCase();
  if (method !== 'GET' && method !== 'HEAD' && method !== 'OPTIONS') {
    const referer = c.req.header('referer')?.trim();
    if (referer) {
      try {
        return allowedOrigins.has(new URL(referer).origin);
      } catch {
        return false;
      }
    }
  }

  return true;
}

export const requireAdminAuth: MiddlewareHandler<{ Variables: AdminContextVariables }> = async (
  c,
  next,
) => {
  c.header('Cache-Control', 'no-store');
  if (!isSameOriginAdminRequest(c)) {
    return c.json({ error: '禁止跨站请求' }, 403);
  }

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
