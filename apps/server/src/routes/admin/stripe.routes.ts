import { asc, eq } from 'drizzle-orm';
import { Hono } from 'hono';
import { channelMappingWriteSchema, stripeSettingsSchema } from '@stripe-to-epay/shared';
import { getDb } from '../../db/index.js';
import { paymentChannelMappings } from '../../db/schema.js';
import { toPublicErrorMessage } from '../../lib/errors.js';
import { resolveExchangeRate } from '../../lib/exchange-rate.js';
import { listStripePaymentMethodConfigs, testStripeConnection } from '../../lib/stripe-client.js';
import {
  recordAdminAudit,
  requireAdminAuth,
  type AdminContextVariables,
} from '../../middleware/admin-auth.js';
import {
  getStripeSettings,
  sanitizeStripeSettingsForClient,
  saveStripeSettings,
} from '../../services/settings.service.js';

export const adminStripeRoutes = new Hono<{ Variables: AdminContextVariables }>();
adminStripeRoutes.use('*', requireAdminAuth);

adminStripeRoutes.get('/settings', async (c) => {
  const settings = await getStripeSettings();
  return c.json(sanitizeStripeSettingsForClient(settings));
});

adminStripeRoutes.put('/settings', async (c) => {
  const body = await c.req.json().catch(() => null);
  const parsed = stripeSettingsSchema.safeParse(body);
  if (!parsed.success) {
    return c.json({ error: parsed.error.issues[0]?.message || 'Stripe 配置参数无效' }, 400);
  }
  const saved = await saveStripeSettings(parsed.data);
  await recordAdminAudit(c, 'stripe.update_settings', 'settings', 'stripe_settings', {
    mode: saved.mode,
    settlementCurrency: saved.settlementCurrency,
    adaptivePricingEnabled: saved.adaptivePricingEnabled,
  });
  return c.json(sanitizeStripeSettingsForClient(saved));
});

adminStripeRoutes.post('/test-connection', async (c) => {
  try {
    const info = await testStripeConnection();
    return c.json(info);
  } catch (err) {
    return c.json({ ok: false, error: toPublicErrorMessage(err, '连接测试失败', 'admin-stripe:test') }, 400);
  }
});

adminStripeRoutes.get('/pmcs', async (c) => {
  try {
    const list = await listStripePaymentMethodConfigs();
    return c.json(list);
  } catch (err) {
    return c.json({ error: toPublicErrorMessage(err, '拉取支付方式配置失败', 'admin-stripe:pmcs') }, 400);
  }
});

adminStripeRoutes.get('/exchange-rate', async (c) => {
  const forceRefresh = c.req.query('refresh') === '1';
  const settings = await getStripeSettings();
  const resolved = await resolveExchangeRate({
    fromCurrency: settings.inputCurrency,
    toCurrency: settings.settlementCurrency,
    mode: settings.exchangeRateMode,
    fixedRate: settings.fixedExchangeRate,
    markupPercent: settings.rateMarkupPercent,
    forceRefresh,
  });
  return c.json({
    fromCurrency: settings.inputCurrency,
    toCurrency: settings.settlementCurrency,
    ...resolved,
  });
});

adminStripeRoutes.get('/channels', async (c) => {
  const db = getDb();
  const rows = await db
    .select()
    .from(paymentChannelMappings)
    .orderBy(asc(paymentChannelMappings.sortOrder));
  return c.json(rows);
});

adminStripeRoutes.post('/channels', async (c) => {
  const body = await c.req.json().catch(() => null);
  const parsed = channelMappingWriteSchema.safeParse(body);
  if (!parsed.success) {
    return c.json({ error: parsed.error.issues[0]?.message || '通道参数无效' }, 400);
  }

  const db = getDb();
  const [created] = await db
    .insert(paymentChannelMappings)
    .values({
      ...parsed.data,
      stripePmcId: parsed.data.stripePmcId || null,
    })
    .returning();
  await recordAdminAudit(c, 'channel.create', 'channel', created!.id);
  return c.json(created, 201);
});

adminStripeRoutes.put('/channels/:id', async (c) => {
  const id = c.req.param('id');
  const body = await c.req.json().catch(() => null);
  const parsed = channelMappingWriteSchema.safeParse(body);
  if (!parsed.success) {
    return c.json({ error: parsed.error.issues[0]?.message || '通道参数无效' }, 400);
  }

  const db = getDb();
  const [updated] = await db
    .update(paymentChannelMappings)
    .set({
      ...parsed.data,
      stripePmcId: parsed.data.stripePmcId || null,
      updatedAt: new Date(),
    })
    .where(eq(paymentChannelMappings.id, id))
    .returning();
  if (!updated) return c.json({ error: '通道不存在' }, 404);
  await recordAdminAudit(c, 'channel.update', 'channel', id);
  return c.json(updated);
});

adminStripeRoutes.delete('/channels/:id', async (c) => {
  const id = c.req.param('id');
  const db = getDb();
  await db.delete(paymentChannelMappings).where(eq(paymentChannelMappings.id, id));
  await recordAdminAudit(c, 'channel.delete', 'channel', id);
  return c.json({ ok: true });
});
