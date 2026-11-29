import { and, count, desc, eq, gte, inArray, isNotNull, notInArray } from 'drizzle-orm';
import { Hono } from 'hono';
import { fromMinorUnits } from '@stripe-to-epay/shared';
import { getDb } from '../../db/index.js';
import { merchants, orders, stripeWebhookEvents } from '../../db/schema.js';
import { requireAdminAuth, type AdminContextVariables } from '../../middleware/admin-auth.js';
import {
  getActiveStripeCredentials,
  getSiteSettings,
  getStripeSettings,
} from '../../services/settings.service.js';

export const adminDashboardRoutes = new Hono<{ Variables: AdminContextVariables }>();
adminDashboardRoutes.use('*', requireAdminAuth);

adminDashboardRoutes.get('/', async (c) => {
  const db = getDb();
  const now = new Date();
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const startOf30d = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000);
  const startOf14d = new Date(now.getTime() - 13 * 24 * 60 * 60 * 1000);

  const [
    recent30dOrders,
    latestOrders,
    merchantRows,
    recentWebhooks,
    stripeSettings,
    siteSettings,
    [openReviewRow],
    [actionableEfwRow],
    [openDisputeRow],
    [highRiskRow],
  ] = await Promise.all([
    db.select().from(orders).where(gte(orders.createdAt, startOf30d)),
    db.select().from(orders).orderBy(desc(orders.createdAt)).limit(8),
    db.select({ id: merchants.id, name: merchants.name, pid: merchants.pid }).from(merchants),
    db
      .select({
        id: stripeWebhookEvents.id,
        eventType: stripeWebhookEvents.eventType,
        processed: stripeWebhookEvents.processed,
        createdAt: stripeWebhookEvents.createdAt,
      })
      .from(stripeWebhookEvents)
      .orderBy(desc(stripeWebhookEvents.createdAt))
      .limit(5),
    getStripeSettings(),
    getSiteSettings(),
    db.select({ total: count() }).from(orders).where(eq(orders.radarReviewStatus, 'open')),
    db
      .select({ total: count() })
      .from(orders)
      .where(and(eq(orders.radarEarlyFraudWarning, true), inArray(orders.status, ['paid', 'partial_refunded']))),
    db
      .select({ total: count() })
      .from(orders)
      .where(and(isNotNull(orders.disputeStatus), notInArray(orders.disputeStatus, ['won', 'lost', 'warning_closed']))),
    db
      .select({ total: count() })
      .from(orders)
      .where(inArray(orders.radarRiskLevel, ['elevated', 'highest'])),
  ]);

  const merchantMap = new Map(merchantRows.map((m) => [m.id, m]));
  const isPaidStatus = (s: string) => s === 'paid' || s === 'partial_refunded' || s === 'refunded';

  let todayVolumeMinor = 0;
  let todayOrders = 0;
  let todayPaidOrders = 0;
  let total30dVolumeMinor = 0;
  let total30dFeeMinor = 0;
  let total30dOrders = recent30dOrders.length;
  let total30dPaid = 0;

  const dailyBuckets = new Map<string, { date: string; volume: number; count: number; fee: number }>();
  for (let i = 0; i < 14; i++) {
    const d = new Date(startOf14d.getTime() + i * 86_400_000);
    const key = d.toISOString().slice(0, 10);
    dailyBuckets.set(key, { date: key, volume: 0, count: 0, fee: 0 });
  }

  const methodDistribution: Record<string, { count: number; volumeMinor: number }> = {};

  for (const ord of recent30dOrders) {
    const paid = isPaidStatus(ord.status);
    if (ord.createdAt >= startOfToday) {
      todayOrders += 1;
      if (paid) {
        todayPaidOrders += 1;
        todayVolumeMinor += ord.payableAmountMinor;
      }
    }

    if (paid) {
      total30dPaid += 1;
      total30dVolumeMinor += ord.payableAmountMinor;
      total30dFeeMinor += ord.buyerFeeMinor + ord.merchantFeeMinor;

      const dayKey = ord.createdAt.toISOString().slice(0, 10);
      const bucket = dailyBuckets.get(dayKey);
      if (bucket) {
        bucket.volume += fromMinorUnits(ord.payableAmountMinor, ord.settlementCurrency);
        bucket.fee += fromMinorUnits(ord.buyerFeeMinor + ord.merchantFeeMinor, ord.settlementCurrency);
        bucket.count += 1;
      }

      const method = ord.stripePaymentMethodType || ord.selectedMethodKey || 'other';
      const entry = methodDistribution[method] ?? { count: 0, volumeMinor: 0 };
      entry.count += 1;
      entry.volumeMinor += ord.payableAmountMinor;
      methodDistribution[method] = entry;
    }
  }

  const creds = getActiveStripeCredentials(stripeSettings);
  const currency = stripeSettings.settlementCurrency;

  return c.json({
    currency,
    stripeStatus: {
      mode: creds.mode,
      configured: Boolean(creds.secretKey && creds.publishableKey),
      webhookConfigured: Boolean(creds.webhookSecret),
      adaptivePricingEnabled: stripeSettings.adaptivePricingEnabled,
      advancedFraudSignalsEnabled: stripeSettings.advancedFraudSignalsEnabled,
      webhookUrl: `${siteSettings.publicUrl}/api/webhooks/stripe`,
      lastWebhookAt: recentWebhooks[0]?.createdAt.toISOString() ?? null,
    },
    radarAlerts: {
      openReviews: openReviewRow?.total ?? 0,
      actionableEfws: actionableEfwRow?.total ?? 0,
      openDisputes: openDisputeRow?.total ?? 0,
      highRiskOrders: highRiskRow?.total ?? 0,
    },
    kpis: {
      todayVolume: fromMinorUnits(todayVolumeMinor, currency),
      todayOrders,
      todayPaidOrders,
      monthVolume: fromMinorUnits(total30dVolumeMinor, currency),
      monthFee: fromMinorUnits(total30dFeeMinor, currency),
      monthOrders: total30dOrders,
      monthPaidOrders: total30dPaid,
      successRate: total30dOrders > 0 ? Number(((total30dPaid / total30dOrders) * 100).toFixed(1)) : 0,
      merchantCount: merchantRows.length,
    },
    dailySeries: [...dailyBuckets.values()],
    methodDistribution: Object.entries(methodDistribution).map(([method, stats]) => ({
      method,
      count: stats.count,
      volume: fromMinorUnits(stats.volumeMinor, currency),
    })),
    recentOrders: latestOrders.map((o) => ({
      id: o.id,
      tradeNo: o.tradeNo,
      outTradeNo: o.outTradeNo,
      name: o.name,
      merchantName: merchantMap.get(o.merchantId)?.name ?? '',
      status: o.status,
      payableAmountMinor: o.payableAmountMinor,
      buyerFeeMinor: o.buyerFeeMinor,
      settlementCurrency: o.settlementCurrency,
      notifyStatus: o.notifyStatus,
      createdAt: o.createdAt.toISOString(),
    })),
  });
});
