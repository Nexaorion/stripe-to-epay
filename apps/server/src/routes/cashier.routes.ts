import { asc, eq } from 'drizzle-orm';
import { Hono } from 'hono';
import { calculateFees, fromMinorUnits } from '@stripe-to-epay/shared';
import { getDb } from '../db/index.js';
import { merchants, orders, paymentChannelMappings } from '../db/schema.js';
import { toPublicErrorMessage } from '../lib/errors.js';
import { FixedWindowRateLimiter } from '../lib/rate-limit.js';
import { getClientIp } from '../middleware/admin-auth.js';
import { buildMerchantReturnUrl } from '../services/notify.service.js';
import {
  ensureStripeCheckoutSession,
  loadFeeRules,
  syncOrderWithStripe,
} from '../services/order.service.js';
import { getSiteSettings, getStripeSettings } from '../services/settings.service.js';

const cashierRateLimiter = new FixedWindowRateLimiter();
const syncThrottleMap = new Map<string, number>();
const SYNC_MIN_INTERVAL_MS = 5_000;

export function checkCashierRateLimit(key: string, limit: number, windowMs = 60_000): boolean {
  return cashierRateLimiter.check(key, limit, windowMs);
}

export function resetCashierRateLimits(): void {
  cashierRateLimiter.clear();
}

export function resetCashierSyncThrottle(): void {
  syncThrottleMap.clear();
}

function canSyncOrderNow(tradeNo: string): boolean {
  const now = Date.now();
  if (syncThrottleMap.size > 5_000) {
    for (const [k, ts] of syncThrottleMap) {
      if (now - ts >= SYNC_MIN_INTERVAL_MS) {
        syncThrottleMap.delete(k);
      }
    }
  }
  const last = syncThrottleMap.get(tradeNo);
  if (last !== undefined && now - last < SYNC_MIN_INTERVAL_MS) {
    return false;
  }
  syncThrottleMap.set(tradeNo, now);
  return true;
}

export const cashierRoutes = new Hono();

cashierRoutes.use('/api/cashier/*', async (c, next) => {
  await next();
  c.header('Cache-Control', 'no-store');
  c.header('Pragma', 'no-cache');
});

async function buildCashierPayload(order: typeof orders.$inferSelect, clientSecret: string | null, publishableKey: string) {
  const db = getDb();
  const [merchantRows, channels, stripeSettings, siteSettings, rules] = await Promise.all([
    db.select({ id: merchants.id, name: merchants.name, pid: merchants.pid }).from(merchants).where(eq(merchants.id, order.merchantId)),
    db.select().from(paymentChannelMappings).where(eq(paymentChannelMappings.enabled, true)).orderBy(asc(paymentChannelMappings.sortOrder)),
    getStripeSettings(),
    getSiteSettings(),
    loadFeeRules(),
  ]);

  const merchant = merchantRows[0];
  const convertedMajor = fromMinorUnits(order.convertedAmountMinor, order.settlementCurrency);

  const paymentMethods = channels
    .filter((ch) => !stripeSettings.excludedPaymentMethodTypes.includes(ch.stripePaymentMethodKey))
    .map((ch) => {
      const preview = calculateFees({
        amount: convertedMajor,
        currency: order.settlementCurrency,
        merchantId: order.merchantId,
        paymentMethod: ch.stripePaymentMethodKey,
        rules,
      });
      return {
        epayType: ch.epayType,
        key: ch.stripePaymentMethodKey,
        displayName: ch.displayName,
        icon: ch.icon,
        buyerFeeMinor: preview.buyerFeeMinor,
        buyerFeeAmount: preview.buyerFeeAmount,
      };
    });

  return {
    siteName: siteSettings.siteName,
    order: {
      tradeNo: order.tradeNo,
      outTradeNo: order.outTradeNo,
      name: order.name,
      customerEmail: order.customerEmail,
      status: order.status,
      merchantName: merchant?.name ?? '',
      selectedMethodKey: order.selectedMethodKey,
      originalAmountMinor: order.originalAmountMinor,
      originalCurrency: order.originalCurrency,
      settlementCurrency: order.settlementCurrency,
      exchangeRate: order.exchangeRate,
      convertedAmountMinor: order.convertedAmountMinor,
      buyerFeeMinor: order.buyerFeeMinor,
      payableAmountMinor: order.payableAmountMinor,
      feeRuleSnapshot: order.feeRuleSnapshot,
      adaptiveCurrency: order.adaptiveCurrency,
      adaptiveAmountMinor: order.adaptiveAmountMinor,
      expiresAt: order.expiresAt.toISOString(),
      createdAt: order.createdAt.toISOString(),
      paidAt: order.paidAt?.toISOString() ?? null,
    },
    stripe: {
      publishableKey,
      clientSecret,
      adaptivePricingEnabled: stripeSettings.adaptivePricingEnabled,
      expressCheckoutEnabled: stripeSettings.expressCheckoutEnabled,
      appearanceTheme: stripeSettings.appearanceTheme,
      accentColor: stripeSettings.accentColor,
      mode: stripeSettings.mode,
      advancedFraudSignalsEnabled: stripeSettings.advancedFraudSignalsEnabled,
      showFraudPrivacyNotice: stripeSettings.showFraudPrivacyNotice,
      billingAddressCollection: stripeSettings.billingAddressCollection,
      automaticTaxEnabled: stripeSettings.automaticTaxEnabled,
      nameCollectionEnabled: stripeSettings.nameCollectionEnabled,
      phoneNumberCollectionEnabled: stripeSettings.phoneNumberCollectionEnabled,
    },
    paymentMethods,
  };
}

cashierRoutes.get('/api/cashier/:tradeNo', async (c) => {
  const ip = getClientIp(c) || 'unknown';
  if (!checkCashierRateLimit(`view:ip:${ip}`, 60)) {
    return c.json({ error: '请求过于频繁，请稍后再试' }, 429);
  }

  const tradeNo = c.req.param('tradeNo');
  const db = getDb();
  const [order] = await db.select().from(orders).where(eq(orders.tradeNo, tradeNo));
  if (!order) return c.json({ error: '订单不存在' }, 404);

  if (order.status !== 'pending') {
    const [merchant] = await db.select().from(merchants).where(eq(merchants.id, order.merchantId));
    const radarReviewHeld = order.status === 'paid' && order.notifyStatus === 'held';
    const returnUrl =
      order.status === 'paid' && !radarReviewHeld && merchant
        ? buildMerchantReturnUrl(order, merchant)
        : null;
    const payload = await buildCashierPayload(order, null, '');
    return c.json({ ...payload, merchantReturnUrl: returnUrl, radarReviewHeld });
  }

  try {
    const sessionRes = await ensureStripeCheckoutSession(order.id);
    const payload = await buildCashierPayload(sessionRes.order, sessionRes.clientSecret, sessionRes.publishableKey);
    return c.json(payload);
  } catch (err) {
    return c.json({ error: toPublicErrorMessage(err, '初始化支付会话失败', 'cashier:init') }, 400);
  }
});

cashierRoutes.post('/api/cashier/:tradeNo/session', async (c) => {
  const tradeNo = c.req.param('tradeNo');
  const ip = getClientIp(c) || 'unknown';
  if (
    !checkCashierRateLimit(`session:ip:${ip}`, 15) ||
    !checkCashierRateLimit(`session:order:${tradeNo}`, 10)
  ) {
    return c.json({ error: '请求过于频繁，请稍后再试' }, 429);
  }

  const body = (await c.req.json().catch(() => ({}))) as { selectedMethodKey?: string | null };
  const db = getDb();
  const [order] = await db.select().from(orders).where(eq(orders.tradeNo, tradeNo));
  if (!order) return c.json({ error: '订单不存在' }, 404);

  try {
    const sessionRes = await ensureStripeCheckoutSession(order.id, {
      selectedMethodKey: body.selectedMethodKey === undefined ? undefined : body.selectedMethodKey,
    });
    const payload = await buildCashierPayload(sessionRes.order, sessionRes.clientSecret, sessionRes.publishableKey);
    return c.json({ ...payload, recreated: sessionRes.recreated });
  } catch (err) {
    return c.json({ error: toPublicErrorMessage(err, '切换支付方式失败', 'cashier:session') }, 400);
  }
});

cashierRoutes.get('/api/cashier/:tradeNo/status', async (c) => {
  const tradeNo = c.req.param('tradeNo');
  const ip = getClientIp(c) || 'unknown';
  if (
    !checkCashierRateLimit(`status:ip:${ip}`, 120) ||
    !checkCashierRateLimit(`status:order:${tradeNo}`, 60)
  ) {
    return c.json({ error: '请求过于频繁，请稍后再试' }, 429);
  }

  const sync = c.req.query('sync') === '1';
  const db = getDb();
  let [order] = await db.select().from(orders).where(eq(orders.tradeNo, tradeNo));
  if (!order) return c.json({ error: '订单不存在' }, 404);

  if (sync && order.status === 'pending' && order.stripeSessionId && canSyncOrderNow(tradeNo)) {
    try {
      order = await syncOrderWithStripe(order.id);
    } catch {
      // Fall back to current DB status while webhook arrives.
    }
  }

  const [merchant] = await db.select().from(merchants).where(eq(merchants.id, order.merchantId));
  const radarReviewHeld = order.status === 'paid' && order.notifyStatus === 'held';
  const merchantReturnUrl =
    order.status === 'paid' && !radarReviewHeld && merchant
      ? buildMerchantReturnUrl(order, merchant)
      : null;

  return c.json({
    tradeNo: order.tradeNo,
    outTradeNo: order.outTradeNo,
    name: order.name,
    customerEmail: order.customerEmail,
    status: order.status,
    paidAt: order.paidAt?.toISOString() ?? null,
    payableAmountMinor: order.payableAmountMinor,
    settlementCurrency: order.settlementCurrency,
    adaptiveCurrency: order.adaptiveCurrency,
    adaptiveAmountMinor: order.adaptiveAmountMinor,
    radarReviewHeld,
    merchantReturnUrl,
  });
});
