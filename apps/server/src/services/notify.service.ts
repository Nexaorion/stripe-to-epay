import { and, eq, lte, or } from 'drizzle-orm';
import { formatMoneyFixed, fromMinorUnits, parseSafeHttpUrl } from '@stripe-to-epay/shared';
import { getDb } from '../db/index.js';
import { merchants, notifyLogs, orders } from '../db/schema.js';
import { decryptSecret } from '../lib/crypto.js';
import { signEpayMd5, signEpayRsa2 } from '../lib/epay-sign.js';
import { PublicError } from '../lib/errors.js';
import { safeOutboundRequest } from '../lib/url-security.js';
import { getSiteSettings } from './settings.service.js';

const RETRY_DELAYS_SECONDS = [15, 60, 300, 900, 3600];
const NOTIFY_LEASE_MS = 30_000;

export function buildEpayCallbackParams(
  order: typeof orders.$inferSelect,
  merchant: typeof merchants.$inferSelect,
): Record<string, string> {
  // Always report original merchant order amount so downstream shops pass amount verification.
  const money = formatMoneyFixed(
    fromMinorUnits(order.originalAmountMinor, order.originalCurrency),
    order.originalCurrency,
  );
  const type = order.epayType || order.stripePaymentMethodType || 'stripe';
  const base: Record<string, string> = {
    pid: merchant.pid,
    trade_no: order.tradeNo,
    out_trade_no: order.outTradeNo,
    type,
    name: order.name,
    money,
    trade_status: 'TRADE_SUCCESS',
  };
  if (order.param) {
    base.param = order.param;
  }

  if (order.protocol === 'v2') {
    base.timestamp = String(Math.floor(Date.now() / 1000));
    const privateKey = decryptSecret(merchant.platformPrivateKeyEnc);
    return {
      ...base,
      sign: signEpayRsa2(base, privateKey),
      sign_type: 'RSA2',
    };
  }

  return {
    ...base,
    sign: signEpayMd5(base, merchant.md5Key),
    sign_type: 'MD5',
  };
}

export function buildMerchantReturnUrl(
  order: typeof orders.$inferSelect,
  merchant: typeof merchants.$inferSelect,
): string | null {
  const safeBase = parseSafeHttpUrl(order.returnUrl);
  if (!safeBase) return null;
  const params = buildEpayCallbackParams(order, merchant);
  const url = new URL(safeBase);
  for (const [k, v] of Object.entries(params)) {
    url.searchParams.set(k, v);
  }
  return url.toString();
}

export async function dispatchMerchantNotify(
  orderId: string,
  options?: { force?: boolean },
): Promise<{
  succeeded: boolean;
  httpStatus?: number;
  responseBody: string;
  errorMessage?: string;
  skipped?: boolean;
}> {
  const db = getDb();
  const now = new Date();
  const leaseUntil = new Date(now.getTime() + NOTIFY_LEASE_MS);

  const claimCondition = options?.force
    ? and(
        eq(orders.id, orderId),
        or(eq(orders.notifyStatus, 'pending'), eq(orders.notifyStatus, 'failed'), eq(orders.notifyStatus, 'success'), eq(orders.notifyStatus, 'held'), and(eq(orders.notifyStatus, 'sending'), lte(orders.nextNotifyAt, now))),
      )
    : and(
        eq(orders.id, orderId),
        or(
          eq(orders.notifyStatus, 'pending'),
          and(eq(orders.notifyStatus, 'sending'), lte(orders.nextNotifyAt, now)),
        ),
      );

  const [order] = await db
    .update(orders)
    .set({
      notifyStatus: 'sending',
      nextNotifyAt: leaseUntil,
      updatedAt: now,
    })
    .where(claimCondition)
    .returning();

  if (!order) {
    const [existing] = await db.select({ id: orders.id }).from(orders).where(eq(orders.id, orderId));
    if (!existing) throw new PublicError('订单不存在', 404);
    return {
      succeeded: false,
      responseBody: '通知正在发送中或已完成，已跳过重复发送',
      skipped: true,
    };
  }

  if (!order.notifyUrl) {
    await db
      .update(orders)
      .set({
        notifyStatus: 'success',
        nextNotifyAt: null,
        updatedAt: new Date(),
      })
      .where(eq(orders.id, order.id));
    return { succeeded: true, responseBody: 'no notify_url configured' };
  }

  const attempt = order.notifyAttempts + 1;
  let httpStatus: number | undefined;
  let responseBody = '';
  let succeeded = false;
  let errorMessage: string | undefined;

  let requestUrl = order.notifyUrl;
  const isV2 = order.protocol === 'v2';
  const requestMethod: 'GET' | 'POST' = isV2 ? 'POST' : 'GET';
  let requestBody = '';

  try {
    const [[merchant], site] = await Promise.all([
      db.select().from(merchants).where(eq(merchants.id, order.merchantId)),
      getSiteSettings(),
    ]);
    if (!merchant) throw new Error('Merchant not found');

    const params = buildEpayCallbackParams(order, merchant);
    const qs = new URLSearchParams(params).toString();
    if (isV2) {
      requestBody = qs;
    } else {
      const sep = requestUrl.includes('?') ? '&' : '?';
      requestUrl = `${requestUrl}${sep}${qs}`;
    }

    const startMs = Date.now();
    try {
      const res = await safeOutboundRequest(
        requestUrl,
        {
          method: requestMethod,
          headers: isV2 ? { 'Content-Type': 'application/x-www-form-urlencoded' } : undefined,
          body: isV2 ? requestBody : undefined,
          timeoutMs: 10_000,
        },
        {
          allowedDomains: merchant.allowedDomains,
          allowInternalTestSink: {
            publicUrl: site.publicUrl,
            outTradeNo: order.outTradeNo,
          },
        },
      );
      httpStatus = res.status;
      responseBody = res.bodyText.slice(0, 2000);
      succeeded = res.status >= 200 && res.status < 300 && responseBody.trim().toLowerCase().includes('success');
    } catch (err) {
      errorMessage = (err instanceof Error ? err.message : String(err)).slice(0, 500);
    }

    const durationMs = Date.now() - startMs;

    await db.insert(notifyLogs).values({
      orderId: order.id,
      attempt,
      requestUrl,
      requestMethod,
      requestBody,
      httpStatus: httpStatus ?? null,
      responseBody,
      durationMs,
      succeeded,
      errorMessage: errorMessage ?? null,
    });
  } catch (err) {
    errorMessage = (err instanceof Error ? err.message : String(err)).slice(0, 500);
  } finally {
    const delaySec = RETRY_DELAYS_SECONDS[attempt - 1];
    const nextNotifyAt = !succeeded && delaySec ? new Date(Date.now() + delaySec * 1000) : null;

    await db
      .update(orders)
      .set({
        notifyStatus: succeeded ? 'success' : nextNotifyAt ? 'pending' : 'failed',
        notifyAttempts: attempt,
        nextNotifyAt,
        updatedAt: new Date(),
      })
      .where(eq(orders.id, order.id));
  }

  return { succeeded, httpStatus, responseBody, errorMessage };
}

export function startNotifyRetryWorker(): NodeJS.Timeout {
  return setInterval(async () => {
    try {
      const db = getDb();
      const now = new Date();
      const due = await db
        .select({ id: orders.id })
        .from(orders)
        .where(
          and(
            eq(orders.status, 'paid'),
            or(
              and(eq(orders.notifyStatus, 'pending'), lte(orders.nextNotifyAt, now)),
              and(eq(orders.notifyStatus, 'sending'), lte(orders.nextNotifyAt, now)),
            ),
          ),
        )
        .limit(10);

      for (const item of due) {
        await dispatchMerchantNotify(item.id);
      }
    } catch (err) {
      console.error('[notify-worker]', err);
    }
  }, 10_000);
}
