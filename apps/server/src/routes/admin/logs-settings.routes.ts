import { desc, eq } from 'drizzle-orm';
import { Hono } from 'hono';
import { simulateOrderSchema, siteSettingsSchema } from '@stripe-to-epay/shared';
import { getDb } from '../../db/index.js';
import {
  adminAuditLogs,
  merchants,
  notifyLogs,
  orders,
  stripeWebhookEvents,
} from '../../db/schema.js';
import { generateTradeNo } from '../../lib/crypto.js';
import { buildTestNotifySinkToken } from '../../lib/url-security.js';
import {
  getClientIp,
  recordAdminAudit,
  requireAdminAuth,
  type AdminContextVariables,
} from '../../middleware/admin-auth.js';
import { createOrReuseOrder } from '../../services/order.service.js';
import { getSiteSettings, saveSiteSettings } from '../../services/settings.service.js';

export const adminMiscRoutes = new Hono<{ Variables: AdminContextVariables }>();
adminMiscRoutes.use('*', requireAdminAuth);

adminMiscRoutes.get('/logs/notify', async (c) => {
  const db = getDb();
  const rows = await db
    .select({
      log: notifyLogs,
      tradeNo: orders.tradeNo,
      outTradeNo: orders.outTradeNo,
    })
    .from(notifyLogs)
    .leftJoin(orders, eq(notifyLogs.orderId, orders.id))
    .orderBy(desc(notifyLogs.createdAt))
    .limit(60);

  return c.json(
    rows.map(({ log, tradeNo, outTradeNo }) => ({
      ...log,
      tradeNo: tradeNo ?? '',
      outTradeNo: outTradeNo ?? '',
      createdAt: log.createdAt.toISOString(),
    })),
  );
});

adminMiscRoutes.get('/logs/webhooks', async (c) => {
  const db = getDb();
  const rows = await db
    .select()
    .from(stripeWebhookEvents)
    .orderBy(desc(stripeWebhookEvents.createdAt))
    .limit(60);

  return c.json(
    rows.map((r) => ({
      id: r.id,
      stripeEventId: r.stripeEventId,
      eventType: r.eventType,
      orderId: r.orderId,
      verified: r.verified,
      processed: r.processed,
      error: r.error,
      createdAt: r.createdAt.toISOString(),
    })),
  );
});

adminMiscRoutes.get('/logs/audit', async (c) => {
  const db = getDb();
  const rows = await db
    .select()
    .from(adminAuditLogs)
    .orderBy(desc(adminAuditLogs.createdAt))
    .limit(80);
  return c.json(rows.map((r) => ({ ...r, createdAt: r.createdAt.toISOString() })));
});

adminMiscRoutes.get('/settings/site', async (c) => {
  const site = await getSiteSettings();
  return c.json(site);
});

adminMiscRoutes.put('/settings/site', async (c) => {
  const body = await c.req.json().catch(() => null);
  const parsed = siteSettingsSchema.safeParse(body);
  if (!parsed.success) {
    return c.json({ error: parsed.error.issues[0]?.message || '站点配置无效' }, 400);
  }
  const previous = await getSiteSettings();
  const saved = await saveSiteSettings(parsed.data);
  await recordAdminAudit(c, 'settings.update_site', 'settings', 'site_settings', {
    adminPathChanged: previous.adminPath !== saved.adminPath,
    rootPageMode: saved.rootPageMode,
  });
  return c.json(saved);
});

adminMiscRoutes.post('/simulate-order', async (c) => {
  const body = await c.req.json().catch(() => null);
  const parsed = simulateOrderSchema.safeParse(body);
  if (!parsed.success) {
    return c.json({ error: parsed.error.issues[0]?.message || '测试单参数无效' }, 400);
  }

  const db = getDb();
  const [merchant] = await db
    .select()
    .from(merchants)
    .where(eq(merchants.id, parsed.data.merchantId));
  if (!merchant) return c.json({ error: '商户不存在' }, 404);

  const site = await getSiteSettings();
  const outTradeNo = generateTradeNo('TEST');
  const sinkToken = buildTestNotifySinkToken(outTradeNo);
  const order = await createOrReuseOrder({
    merchant,
    protocol: parsed.data.protocol,
    outTradeNo,
    name: parsed.data.name,
    money: parsed.data.money,
    epayType: parsed.data.type,
    notifyUrl: `${site.publicUrl}/api/test-notify-sink?sink_token=${encodeURIComponent(sinkToken)}`,
    returnUrl: `${site.publicUrl}${site.adminPath}/orders`,
    clientIp: getClientIp(c),
    skipCallbackUrlDomainCheck: true,
  });

  await recordAdminAudit(c, 'order.simulate', 'order', order.id);
  return c.json({
    tradeNo: order.tradeNo,
    outTradeNo: order.outTradeNo,
    payUrl: `${site.publicUrl}/pay/${order.tradeNo}`,
    payPath: `/pay/${order.tradeNo}`,
  });
});
