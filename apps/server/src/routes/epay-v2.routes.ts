import { and, eq, or } from 'drizzle-orm';
import { Hono, type Context } from 'hono';
import { formatMoneyFixed, fromMinorUnits } from '@stripe-to-epay/shared';
import { getDb } from '../db/index.js';
import { merchants, orders } from '../db/schema.js';
import { decryptSecret } from '../lib/crypto.js';
import { isTimestampFresh, signEpayRsa2, verifyEpayRsa2 } from '../lib/epay-sign.js';
import { toPublicErrorMessage } from '../lib/errors.js';
import { getClientIp } from '../middleware/admin-auth.js';
import { createOrReuseOrder } from '../services/order.service.js';
import { createOrderRefund } from '../services/refund.service.js';
import { getSiteSettings } from '../services/settings.service.js';

async function readV2Body(c: Context): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  const ct = c.req.header('content-type') ?? '';
  if (ct.includes('application/json')) {
    const json = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
    for (const [k, v] of Object.entries(json)) {
      if (v !== undefined && v !== null) out[k] = String(v);
    }
  } else {
    const form = await c.req.parseBody().catch(() => ({}));
    for (const [k, v] of Object.entries(form)) {
      if (typeof v === 'string') out[k] = v;
    }
  }
  return out;
}

async function authenticateV2Request(params: Record<string, string>) {
  const pid = params.pid || params.merchant_no;
  if (!pid || !params.sign || !params.timestamp) {
    return { error: '缺少必填参数 (pid/timestamp/sign)' };
  }
  if (!isTimestampFresh(params.timestamp)) {
    return { error: '请求时间戳已过期或误差超过 300 秒' };
  }

  const db = getDb();
  const [merchant] = await db.select().from(merchants).where(eq(merchants.pid, pid));
  if (!merchant) return { error: '商户 PID 不存在' };
  if (merchant.status !== 'active') return { error: '商户已被禁用' };
  if (merchant.epayVersion === 'v1') return { error: '该商户未启用 V2 RSA2 接口' };
  if (!merchant.rsaPublicKey) return { error: '该商户未配置 RSA2 商户公钥' };

  if (!verifyEpayRsa2(params, merchant.rsaPublicKey, params.sign)) {
    return { error: 'RSA2 签名验证失败' };
  }
  return { merchant };
}

function signV2Response(
  merchant: typeof merchants.$inferSelect,
  payload: Record<string, string | number>,
) {
  const withTimestamp: Record<string, string | number> = {
    ...payload,
    timestamp: Math.floor(Date.now() / 1000),
  };
  const privateKey = decryptSecret(merchant.platformPrivateKeyEnc);
  return {
    ...withTimestamp,
    sign: signEpayRsa2(withTimestamp, privateKey),
    sign_type: 'RSA2',
  };
}

export const epayV2Routes = new Hono();

epayV2Routes.post('/api/pay/create', async (c) => {
  const params = await readV2Body(c);
  const { merchant, error } = await authenticateV2Request(params);
  if (!merchant) return c.json({ code: -1, msg: error }, 403);

  const outTradeNo = params.out_trade_no;
  const name = params.name || params.subject || '';
  const moneyStr = params.money || params.amount || '';
  const notifyUrl = params.notify_url || '';
  const returnUrl = params.return_url || '';
  const epayType = params.type || params.channel || '';
  const customerEmail = params.customer_email || params.email || '';
  const parsedMoney = Number(moneyStr);

  if (!outTradeNo || !name || !notifyUrl || !Number.isFinite(parsedMoney) || parsedMoney <= 0) {
    return c.json({ code: -1, msg: '订单参数无效或缺失' }, 400);
  }

  try {
    const order = await createOrReuseOrder({
      merchant,
      protocol: 'v2',
      outTradeNo,
      name,
      money: parsedMoney,
      epayType,
      notifyUrl,
      returnUrl,
      customerEmail,
      param: params.param || '',
      clientIp: params.clientip || getClientIp(c),
    });
    const site = await getSiteSettings();
    const payUrl = `${site.publicUrl}/pay/${order.tradeNo}`;
    return c.json(
      signV2Response(merchant, {
        code: 0,
        msg: '下单成功',
        trade_no: order.tradeNo,
        out_trade_no: order.outTradeNo,
        pay_type: 'jump',
        pay_info: payUrl,
      }),
    );
  } catch (err) {
    return c.json({ code: -1, msg: toPublicErrorMessage(err, '下单失败', 'epay-v2:create') }, 400);
  }
});

epayV2Routes.post('/api/pay/query', async (c) => {
  const params = await readV2Body(c);
  const { merchant, error } = await authenticateV2Request(params);
  if (!merchant) return c.json({ code: -1, msg: error }, 403);

  const { trade_no, out_trade_no } = params;
  if (!trade_no && !out_trade_no) {
    return c.json({ code: -1, msg: '请提供 trade_no 或 out_trade_no' }, 400);
  }

  const db = getDb();
  const condition = trade_no && out_trade_no
    ? or(eq(orders.tradeNo, trade_no), eq(orders.outTradeNo, out_trade_no))
    : trade_no
      ? eq(orders.tradeNo, trade_no)
      : eq(orders.outTradeNo, out_trade_no!);

  const [order] = await db
    .select()
    .from(orders)
    .where(and(eq(orders.merchantId, merchant.id), condition));

  if (!order) return c.json({ code: -1, msg: '订单不存在' }, 404);

  return c.json(
    signV2Response(merchant, {
      code: 0,
      msg: '查询订单成功',
      trade_no: order.tradeNo,
      out_trade_no: order.outTradeNo,
      api_trade_no: order.stripePaymentIntentId ?? '',
      type: order.epayType || order.stripePaymentMethodType || 'stripe',
      status: order.status === 'paid' || order.status === 'partial_refunded' || order.status === 'refunded' ? 1 : 0,
      money: formatMoneyFixed(
        fromMinorUnits(order.originalAmountMinor, order.originalCurrency),
        order.originalCurrency,
      ),
      fee_money: formatMoneyFixed(
        fromMinorUnits(order.buyerFeeMinor, order.settlementCurrency),
        order.settlementCurrency,
      ),
      settlement_currency: order.settlementCurrency.toUpperCase(),
      buyer: order.customerEmail || '',
    }),
  );
});

epayV2Routes.post('/api/pay/refund', async (c) => {
  const params = await readV2Body(c);
  const { merchant, error } = await authenticateV2Request(params);
  if (!merchant) return c.json({ code: -1, msg: error }, 403);

  const { trade_no, out_trade_no } = params;
  if (!trade_no && !out_trade_no) {
    return c.json({ code: -1, msg: '请提供 trade_no 或 out_trade_no' }, 400);
  }

  const db = getDb();
  const condition = trade_no
    ? eq(orders.tradeNo, trade_no)
    : eq(orders.outTradeNo, out_trade_no!);
  const [order] = await db
    .select()
    .from(orders)
    .where(and(eq(orders.merchantId, merchant.id), condition));

  if (!order) return c.json({ code: -1, msg: '订单不存在' }, 404);

  try {
    const moneyRaw = params.money || params.refund_amount;
    const amountMajor = moneyRaw ? Number(moneyRaw) : undefined;
    const refund = await createOrderRefund({
      orderId: order.id,
      amountMajor: Number.isFinite(amountMajor) && (amountMajor ?? 0) > 0 ? amountMajor : undefined,
      amountCurrency: 'original',
      outRefundNo: params.refund_no || params.out_refund_no,
      includeFee: false,
    });
    return c.json(
      signV2Response(merchant, {
        code: 0,
        msg: '退款成功',
        trade_no: order.tradeNo,
        out_trade_no: order.outTradeNo,
        refund_no: refund.refundNo,
        refund_money: formatMoneyFixed(
          fromMinorUnits(refund.originalAmountMinor, refund.originalCurrency),
          refund.originalCurrency,
        ),
        settlement_refund_money: formatMoneyFixed(fromMinorUnits(refund.amountMinor, refund.currency), refund.currency),
        settlement_currency: refund.currency.toUpperCase(),
      }),
    );
  } catch (err) {
    return c.json({ code: -1, msg: toPublicErrorMessage(err, '退款失败', 'epay-v2:refund') }, 400);
  }
});

epayV2Routes.post('/api/merchant/info', async (c) => {
  const params = await readV2Body(c);
  const { merchant, error } = await authenticateV2Request(params);
  if (!merchant) return c.json({ code: -1, msg: error }, 403);

  return c.json(
    signV2Response(merchant, {
      code: 0,
      msg: '查询成功',
      pid: merchant.pid,
      name: merchant.name,
      status: merchant.status === 'active' ? 1 : 0,
    }),
  );
});
