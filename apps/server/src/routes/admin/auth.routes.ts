import { count, desc, eq } from 'drizzle-orm';
import { Hono, type Context } from 'hono';
import { deleteCookie, getCookie, setCookie } from 'hono/cookie';
import type { AuthenticationResponseJSON, RegistrationResponseJSON } from '@simplewebauthn/server';
import { getDb } from '../../db/index.js';
import { adminPasskeys, adminSessions } from '../../db/schema.js';
import { getEnv } from '../../env.js';
import { randomToken, sha256Hex } from '../../lib/crypto.js';
import { toPublicErrorMessage } from '../../lib/errors.js';
import { generateTotpQrDataUrl, verifyTotpCode } from '../../lib/totp.js';
import {
  consumeChallenge,
  createPasskeyAuthOptions,
  createPasskeyRegistrationOptions,
  saveChallenge,
  verifyPasskeyAuth,
  verifyPasskeyRegistration,
} from '../../lib/webauthn.js';
import {
  ADMIN_SESSION_COOKIE,
  checkAuthRateLimit,
  createRequireAdminEntry,
  getClientIp,
  recordAdminAudit,
  requireAdminAuth,
  resetAuthRateLimit,
  type AdminContextVariables,
} from '../../middleware/admin-auth.js';
import type { SiteSettingsInput } from '@stripe-to-epay/shared';
import { getSiteSettings } from '../../services/settings.service.js';

const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;

async function issueAdminSession(c: Context, authMethod: 'totp' | 'passkey', passkeyId?: string) {
  const db = getDb();
  const rawToken = randomToken(32);
  const expiresAt = new Date(Date.now() + SESSION_TTL_MS);

  await db.insert(adminSessions).values({
    tokenHash: sha256Hex(rawToken),
    authMethod,
    passkeyId: passkeyId ?? null,
    ipAddress: getClientIp(c),
    userAgent: (c.req.header('user-agent') || '').slice(0, 300),
    expiresAt,
  });

  const isHttps = getEnv().publicUrl.startsWith('https://');
  setCookie(c, ADMIN_SESSION_COOKIE, rawToken, {
    httpOnly: true,
    sameSite: 'Lax',
    secure: isHttps,
    path: '/',
    maxAge: Math.floor(SESSION_TTL_MS / 1000),
  });
}

export function createAdminAuthRoutes(
  loadSiteSettings: () => Promise<SiteSettingsInput> = getSiteSettings,
) {
  const routes = new Hono<{ Variables: AdminContextVariables }>();
  const requireAdminEntry = createRequireAdminEntry(loadSiteSettings);

  routes.get('/status', requireAdminEntry, async (c) => {
    const db = getDb();
    const [pkCount] = await db.select({ total: count() }).from(adminPasskeys);
    const site = await loadSiteSettings();
    return c.json({
      siteName: site.siteName,
      hasPasskeys: (pkCount?.total ?? 0) > 0,
    });
  });

  routes.post('/totp', requireAdminEntry, async (c) => {
    const ip = getClientIp(c);
    if (!checkAuthRateLimit(ip)) {
      return c.json({ error: '尝试次数过多，请 5 分钟后再试' }, 429);
    }

    const body = (await c.req.json().catch(() => ({}))) as { code?: string };
    if (!body.code) {
      return c.json({ error: '请输入 6 位动态验证码' }, 400);
    }

    const valid = verifyTotpCode(getEnv().adminOtpSecret, body.code);
    if (!valid) {
      await recordAdminAudit(c, 'auth.totp_failed', 'auth');
      return c.json({ error: '验证码无效或已过期' }, 401);
    }

    resetAuthRateLimit(ip);
    await issueAdminSession(c, 'totp');
    await recordAdminAudit(c, 'auth.totp_login', 'auth');
    return c.json({ ok: true });
  });

  routes.post('/passkey/login/options', requireAdminEntry, async (c) => {
    const ip = getClientIp(c);
    if (!checkAuthRateLimit(ip, 20)) {
      return c.json({ error: '请求过于频繁，请稍后再试' }, 429);
    }

    const db = getDb();
    const passkeys = await db.select().from(adminPasskeys);
    if (passkeys.length === 0) {
      return c.json({ error: '尚未绑定 Passkey，请先使用 OTP 登录并在安全设置中绑定' }, 400);
    }

    const options = await createPasskeyAuthOptions(
      passkeys.map((pk) => ({ credentialId: pk.credentialId, transports: pk.transports })),
    );
    const challengeId = randomToken(16);
    saveChallenge(challengeId, options.challenge);
    return c.json({ challengeId, options });
  });

  routes.post('/passkey/login/verify', requireAdminEntry, async (c) => {
    const ip = getClientIp(c);
    if (!checkAuthRateLimit(ip)) {
      return c.json({ error: '尝试次数过多，请稍后再试' }, 429);
    }

    const body = (await c.req.json().catch(() => ({}))) as {
      challengeId?: string;
      response?: AuthenticationResponseJSON;
    };
    if (!body.challengeId || !body.response) {
      return c.json({ error: '缺少验证参数' }, 400);
    }

    const expectedChallenge = consumeChallenge(body.challengeId);
    if (!expectedChallenge) {
      return c.json({ error: '验证请求已过期，请重试' }, 400);
    }

    const db = getDb();
    const [passkey] = await db
      .select()
      .from(adminPasskeys)
      .where(eq(adminPasskeys.credentialId, body.response.id));

    if (!passkey) {
      return c.json({ error: '未识别的 Passkey 设备' }, 401);
    }

    try {
      const verification = await verifyPasskeyAuth(body.response, expectedChallenge, {
        credentialId: passkey.credentialId,
        publicKey: passkey.publicKey,
        counter: passkey.counter,
        transports: passkey.transports,
      });

      if (!verification.verified) {
        return c.json({ error: 'Passkey 验证未通过' }, 401);
      }

      await db
        .update(adminPasskeys)
        .set({
          counter: verification.authenticationInfo.newCounter,
          lastUsedAt: new Date(),
        })
        .where(eq(adminPasskeys.id, passkey.id));

      resetAuthRateLimit(ip);
      await issueAdminSession(c, 'passkey', passkey.id);
      await recordAdminAudit(c, 'auth.passkey_login', 'passkey', passkey.id);
      return c.json({ ok: true });
    } catch (err) {
      return c.json({ error: toPublicErrorMessage(err, 'Passkey 校验失败', 'admin-auth:passkey-login') }, 401);
    }
  });

  routes.get('/me', requireAdminAuth, async (c) => {
    const session = c.get('adminSession');
    const site = await loadSiteSettings();
    return c.json({
      authenticated: true,
      authMethod: session.authMethod,
      sessionId: session.id,
      expiresAt: session.expiresAt.toISOString(),
      siteName: site.siteName,
    });
  });

  routes.post('/logout', async (c) => {
    const rawToken = getCookie(c, ADMIN_SESSION_COOKIE);
    if (rawToken) {
      const db = getDb();
      await db.delete(adminSessions).where(eq(adminSessions.tokenHash, sha256Hex(rawToken)));
    }
    deleteCookie(c, ADMIN_SESSION_COOKIE, { path: '/' });
    return c.json({ ok: true });
  });

  routes.post('/totp/qr', requireAdminAuth, async (c) => {
    const ip = getClientIp(c);
    if (!checkAuthRateLimit(`totp-qr:${ip}`, 10)) {
      return c.json({ error: '尝试次数过多，请 5 分钟后再试' }, 429);
    }

    const body = (await c.req.json().catch(() => ({}))) as { code?: string };
    if (!body.code) {
      return c.json({ error: '请输入当前 6 位动态验证码以确认身份' }, 400);
    }

    const valid = verifyTotpCode(getEnv().adminOtpSecret, body.code);
    if (!valid) {
      await recordAdminAudit(c, 'auth.totp_qr_failed', 'auth');
      return c.json({ error: '验证码无效或已过期' }, 401);
    }

    resetAuthRateLimit(`totp-qr:${ip}`);
    const site = await loadSiteSettings();
    const data = await generateTotpQrDataUrl(getEnv().adminOtpSecret, site.siteName);
    await recordAdminAudit(c, 'auth.totp_qr_viewed', 'auth');
    c.header('Cache-Control', 'no-store');
    return c.json(data);
  });

  routes.get('/passkeys', requireAdminAuth, async (c) => {
    const db = getDb();
    const list = await db.select().from(adminPasskeys).orderBy(desc(adminPasskeys.createdAt));
    return c.json(
      list.map((p) => ({
        id: p.id,
        deviceName: p.deviceName,
        transports: p.transports,
        lastUsedAt: p.lastUsedAt?.toISOString() ?? null,
        createdAt: p.createdAt.toISOString(),
      })),
    );
  });

  routes.post('/passkeys/register/options', requireAdminAuth, async (c) => {
    const db = getDb();
    const existing = await db.select({ credentialId: adminPasskeys.credentialId }).from(adminPasskeys);
    const site = await loadSiteSettings();
    const options = await createPasskeyRegistrationOptions(
      existing.map((e) => e.credentialId),
      site.siteName,
    );
    const challengeId = randomToken(16);
    saveChallenge(challengeId, options.challenge);
    return c.json({ challengeId, options });
  });

  routes.post('/passkeys/register/verify', requireAdminAuth, async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as {
      challengeId?: string;
      deviceName?: string;
      response?: RegistrationResponseJSON;
    };
    if (!body.challengeId || !body.response) {
      return c.json({ error: '缺少注册参数' }, 400);
    }

    const expectedChallenge = consumeChallenge(body.challengeId);
    if (!expectedChallenge) {
      return c.json({ error: '注册请求已过期，请重试' }, 400);
    }

    try {
      const verification = await verifyPasskeyRegistration(body.response, expectedChallenge);
      if (!verification.verified || !verification.registrationInfo) {
        return c.json({ error: 'Passkey 注册验证失败' }, 400);
      }

      const { credential } = verification.registrationInfo;
      const db = getDb();
      const [created] = await db
        .insert(adminPasskeys)
        .values({
          credentialId: credential.id,
          publicKey: Buffer.from(credential.publicKey).toString('base64url'),
          counter: credential.counter,
          transports: body.response.response.transports ?? [],
          deviceName: body.deviceName?.trim() || 'Passkey 设备',
        })
        .returning();

      await recordAdminAudit(c, 'auth.passkey_register', 'passkey', created!.id);
      return c.json({
        id: created!.id,
        deviceName: created!.deviceName,
        createdAt: created!.createdAt.toISOString(),
      });
    } catch (err) {
      return c.json({ error: toPublicErrorMessage(err, '注册 Passkey 失败', 'admin-auth:passkey-register') }, 400);
    }
  });

  routes.patch('/passkeys/:id', requireAdminAuth, async (c) => {
    const id = c.req.param('id');
    const body = (await c.req.json().catch(() => ({}))) as { deviceName?: string };
    const name = body.deviceName?.trim();
    if (!name) return c.json({ error: '请输入设备名称' }, 400);

    const db = getDb();
    const [updated] = await db
      .update(adminPasskeys)
      .set({ deviceName: name })
      .where(eq(adminPasskeys.id, id))
      .returning();
    if (!updated) return c.json({ error: 'Passkey 不存在' }, 404);
    return c.json({ id: updated.id, deviceName: updated.deviceName });
  });

  routes.delete('/passkeys/:id', requireAdminAuth, async (c) => {
    const id = c.req.param('id');
    const db = getDb();
    await db.delete(adminPasskeys).where(eq(adminPasskeys.id, id));
    await recordAdminAudit(c, 'auth.passkey_delete', 'passkey', id);
    return c.json({ ok: true });
  });

  routes.get('/sessions', requireAdminAuth, async (c) => {
    const current = c.get('adminSession');
    const db = getDb();
    const list = await db.select().from(adminSessions).orderBy(desc(adminSessions.createdAt)).limit(30);
    return c.json(
      list.map((s) => ({
        id: s.id,
        authMethod: s.authMethod,
        ipAddress: s.ipAddress,
        userAgent: s.userAgent,
        current: s.id === current.id,
        createdAt: s.createdAt.toISOString(),
        expiresAt: s.expiresAt.toISOString(),
      })),
    );
  });

  routes.delete('/sessions/:id', requireAdminAuth, async (c) => {
    const id = c.req.param('id');
    const db = getDb();
    await db.delete(adminSessions).where(eq(adminSessions.id, id));
    return c.json({ ok: true });
  });

  return routes;
}

export const adminAuthRoutes = createAdminAuthRoutes();
