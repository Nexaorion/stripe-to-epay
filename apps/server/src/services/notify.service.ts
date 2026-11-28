import { and, eq, lte } from 'drizzle-orm';
import { formatMoneyFixed, fromMinorUnits } from '@stripe-to-epay/shared';
import { getDb } from '../db/index.js';
import { merchants, notifyLogs, orders } from '../db/schema.js';
import { decryptSecret } from '../lib/crypto.js';
import { signEpayMd5, signEpayRsa2 } from '../lib/epay-sign.js';

const RETRY_DELAYS_SECONDS = [15, 60, 300, 900, 3600];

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
  if (!order.returnUrl) return null;
  const params = buildEpayCallbackParams(order, merchant);
  const url = new URL(order.returnUrl);
  for (const [k, v] of Object.entries(params)) {
    url.searchParams.set(k, v);
  }
  return url.toString();
}

export async function dispatchMerchantNotify(orderId: string): Promise<{
  succeeded: boolean;
  httpStatus?: number;
  responseBody: string;
  errorMessage?: string;
}> {
  const db = getDb();
  const [order] = await db.select().from(orders).where(eq(orders.id, orderId));
  if (!order) throw new Error('Order not found');
  if (!order.notifyUrl) {
    return { succeeded: true, responseBody: 'no notify_url configured' };
  }

  const [merchant] = await db.select().from(merchants).where(eq(merchants.id, order.merchantId));
  if (!merchant) throw new Error('Merchant not found');

  const params = buildEpayCallbackParams(order, merchant);
  const attempt = order.notifyAttempts + 1;
  const startMs = Date.now();
  const isV2 = order.protocol === 'v2';

  let requestUrl = order.notifyUrl;
  let requestMethod: 'GET' | 'POST' = isV2 ? 'POST' : 'GET';
  let requestBody = '';

  const qs = new URLSearchParams(params).toString();
  if (isV2) {
    requestBody = qs;
  } else {
    const sep = requestUrl.includes('?') ? '&' : '?';
    requestUrl = `${requestUrl}${sep}${qs}`;
  }

  let httpStatus: number | undefined;
  let responseBody = '';
  let succeeded = false;
  let errorMessage: string | undefined;

  try {
    const res = await fetch(requestUrl, {
      method: requestMethod,
      headers: isV2 ? { 'Content-Type': 'application/x-www-form-urlencoded' } : undefined,
      body: isV2 ? requestBody : undefined,
      signal: AbortSignal.timeout(10_000),
    });
    httpStatus = res.status;
    responseBody = (await res.text()).slice(0, 2000);
    succeeded = res.ok && responseBody.trim().toLowerCase().includes('success');
  } catch (err) {
    errorMessage = err instanceof Error ? err.message : String(err);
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

  return { succeeded, httpStatus, responseBody, errorMessage };
}

export function startNotifyRetryWorker(): NodeJS.Timeout {
  return setInterval(async () => {
    try {
      const db = getDb();
      const due = await db
        .select({ id: orders.id })
        .from(orders)
        .where(and(eq(orders.status, 'paid'), eq(orders.notifyStatus, 'pending'), lte(orders.nextNotifyAt, new Date())))
        .limit(10);

      for (const item of due) {
        await dispatchMerchantNotify(item.id);
      }
    } catch (err) {
      console.error('[notify-worker]', err);
    }
  }, 10_000);
}
