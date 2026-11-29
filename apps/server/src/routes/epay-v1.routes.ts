import { and, desc, eq, or, sum } from 'drizzle-orm';
import { Hono, type Context } from 'hono';
import { formatMoneyFixed, fromMinorUnits } from '@stripe-to-epay/shared';
import { getDb } from '../db/index.js';
import { merchants, orders } from '../db/schema.js';
import { verifyEpayMd5 } from '../lib/epay-sign.js';
import { getClientIp } from '../middleware/admin-auth.js';
import { createOrReuseOrder } from '../services/order.service.js';
import { createOrderRefund } from '../services/refund.service.js';
import { getSiteSettings } from '../services/settings.service.js';

async function readFlexibleParams(c: Context): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  const url = new URL(c.req.url);
  for (const [k, v] of url.searchParams.entries()) {
    out[k] = v;
  }

  if (c.req.method === 'POST') {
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
  }
  return out;
}

function formatDateTime(d: Date | null | undefined): string {
  if (!d) return '';
  return d.toISOString().replace('T', ' ').slice(0, 19);
}

function formatOrderForEpay(order: typeof orders.$inferSelect, pid: string) {
  return {
    trade_no: order.tradeNo,
    out_trade_no: order.outTradeNo,
    api_trade_no: order.stripePaymentIntentId ?? order.stripeSessionId ?? '',
    type: order.epayType || order.stripePaymentMethodType || 'stripe',
    pid,
    addtime: formatDateTime(order.createdAt),
    endtime: formatDateTime(order.paidAt),
    name: order.name,
    money: formatMoneyFixed(
      fromMinorUnits(order.originalAmountMinor, order.originalCurrency),
      order.originalCurrency,
    ),
    status: order.status === 'paid' || order.status === 'partial_refunded' || order.status === 'refunded' ? 1 : 0,
    param: order.param,
    buyer: order.customerEmail || '',
  };
}

async function resolveV1Merchant(pid: string) {
  const db = getDb();
  const [merchant] = await db.select().from(merchants).where(eq(merchants.pid, pid));
  if (!merchant) return { error: '商户 PID 不存在' };
  if (merchant.status !== 'active') return { error: '商户已被禁用' };
  if (merchant.epayVersion === 'v2') return { error: '该商户仅允许使用 V2 接口' };
  return { merchant };
}

function renderHtmlError(message: string): string {
  const escaped = message.replace(/[&<>"']/g, (ch) =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]!,
  );
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>支付请求错误</title><style>body{font-family:system-ui,-apple-system,sans-serif;background:#fafafa;color:#18181b;display:grid;place-items:center;min-height:100vh;margin:0;padding:1rem}.box{max-width:420px;background:#fff;border:1px solid #e4e4e7;border-radius:12px;padding:24px;text-align:center}h1{font-size:18px;margin:0 0 8px}p{font-size:14px;color:#52525b;margin:0}</style></head><body><div class="box"><h1>无法创建支付订单</h1><p>${escaped}</p></div></body></html>`;
}

export const epayV1Routes = new Hono();

async function handleSubmit(c: Context) {
  const params = await readFlexibleParams(c);
  const {
    pid,
    out_trade_no,
    notify_url,
    return_url = '',
    name,
    money,
    type = '',
    param = '',
    customer_email = '',
    email = '',
    sign,
  } = params;

  if (!pid || !out_trade_no || !notify_url || !name || !money || !sign) {
    return c.html(renderHtmlError('缺少必填参数 (pid/out_trade_no/notify_url/name/money/sign)'), 400);
  }

  const parsedMoney = Number(money);
  if (!Number.isFinite(parsedMoney) || parsedMoney <= 0) {
    return c.html(renderHtmlError('订单金额格式无效'), 400);
  }

  const { merchant, error } = await resolveV1Merchant(pid);
  if (!merchant) return c.html(renderHtmlError(error!), 403);

  if (!verifyEpayMd5(params, merchant.md5Key, sign)) {
    return c.html(renderHtmlError('MD5 签名校验失败'), 403);
  }

  try {
    const order = await createOrReuseOrder({
      merchant,
      protocol: 'v1',
      outTradeNo: out_trade_no,
      name,
      money: parsedMoney,
      epayType: type,
      notifyUrl: notify_url,
      returnUrl: return_url,
      customerEmail: customer_email || email,
      param,
      clientIp: getClientIp(c),
    });
    const site = await getSiteSettings();
    return c.redirect(`${site.publicUrl}/pay/${order.tradeNo}`, 302);
  } catch (err) {
    return c.html(renderHtmlError(err instanceof Error ? err.message : '下单失败'), 400);
  }
}

epayV1Routes.get('/submit.php', handleSubmit);
epayV1Routes.post('/submit.php', handleSubmit);

epayV1Routes.post('/mapi.php', async (c) => {
  const params = await readFlexibleParams(c);
  const {
    pid,
    out_trade_no,
    notify_url,
    return_url = '',
    name,
    money,
    type = '',
    param = '',
    clientip = '',
    customer_email = '',
    email = '',
    sign,
  } = params;

  if (!pid || !out_trade_no || !notify_url || !name || !money || !sign) {
    return c.json({ code: -1, msg: '缺少必填参数' }, 400);
  }

  const parsedMoney = Number(money);
  if (!Number.isFinite(parsedMoney) || parsedMoney <= 0) {
    return c.json({ code: -1, msg: '订单金额格式无效' }, 400);
  }

  const { merchant, error } = await resolveV1Merchant(pid);
  if (!merchant) return c.json({ code: -1, msg: error }, 403);

  if (!verifyEpayMd5(params, merchant.md5Key, sign)) {
    return c.json({ code: -1, msg: 'MD5 签名校验失败' }, 403);
  }

  try {
    const order = await createOrReuseOrder({
      merchant,
      protocol: 'v1',
      outTradeNo: out_trade_no,
      name,
      money: parsedMoney,
      epayType: type,
      notifyUrl: notify_url,
      returnUrl: return_url,
      customerEmail: customer_email || email,
      param,
      clientIp: clientip || getClientIp(c),
    });
    const site = await getSiteSettings();
    const payurl = `${site.publicUrl}/pay/${order.tradeNo}`;
    return c.json({
      code: 1,
      msg: '下单成功',
      pid: merchant.pid,
      trade_no: order.tradeNo,
      out_trade_no: order.outTradeNo,
      type: order.epayType || 'stripe',
      name: order.name,
      money: formatMoneyFixed(
        fromMinorUnits(order.originalAmountMinor, order.originalCurrency),
        order.originalCurrency,
      ),
      payurl,
      qrcode: payurl,
      url: payurl,
    });
  } catch (err) {
    return c.json({ code: -1, msg: err instanceof Error ? err.message : '下单失败' }, 400);
  }
});

async function handleApiPhp(c: Context) {
  const params = await readFlexibleParams(c);
  const { act, pid, key } = params;

  if (!act || !pid || !key) {
    return c.json({ code: -1, msg: '缺少必填参数 (act/pid/key)' }, 400);
  }

  const { merchant, error } = await resolveV1Merchant(pid);
  if (!merchant) return c.json({ code: -1, msg: error }, 403);
  if (merchant.md5Key !== key) {
    return c.json({ code: -1, msg: '商户密钥错误' }, 403);
  }

  const db = getDb();

  if (act === 'query') {
    const [agg] = await db
      .select({ total: sum(orders.originalAmountMinor) })
      .from(orders)
      .where(and(eq(orders.merchantId, merchant.id), eq(orders.status, 'paid')));
    const totalMinor = Number(agg?.total ?? 0);
    return c.json({
      code: 1,
      msg: '获取商户信息成功',
      pid: merchant.pid,
      key: merchant.md5Key,
      active: merchant.status === 'active' ? 1 : 0,
      money: formatMoneyFixed(fromMinorUnits(totalMinor, 'cny'), 'cny'),
      type: 1,
      account: 'Stripe',
      username: merchant.name,
      orders: 0,
      order_today: 0,
    });
  }

  if (act === 'order') {
    const { trade_no, out_trade_no } = params;
    if (!trade_no && !out_trade_no) {
      return c.json({ code: -1, msg: '请提供 trade_no 或 out_trade_no' }, 400);
    }
    const condition = trade_no && out_trade_no
      ? or(eq(orders.tradeNo, trade_no), eq(orders.outTradeNo, out_trade_no))
      : trade_no
        ? eq(orders.tradeNo, trade_no)
        : eq(orders.outTradeNo, out_trade_no!);

    const [order] = await db
      .select()
      .from(orders)
      .where(and(eq(orders.merchantId, merchant.id), condition));

    if (!order) {
      return c.json({ code: -1, msg: '订单不存在' }, 404);
    }
    return c.json({
      code: 1,
      msg: '查询订单号成功',
      ...formatOrderForEpay(order, merchant.pid),
    });
  }

  if (act === 'orders') {
    const limit = Math.min(Math.max(Number(params.limit || 20), 1), 100);
    const page = Math.max(Number(params.page || 1), 1);
    const rows = await db
      .select()
      .from(orders)
      .where(eq(orders.merchantId, merchant.id))
      .orderBy(desc(orders.createdAt))
      .limit(limit)
      .offset((page - 1) * limit);

    return c.json({
      code: 1,
      msg: '获取订单列表成功',
      data: rows.map((row) => formatOrderForEpay(row, merchant.pid)),
    });
  }

  if (act === 'refund') {
    const { trade_no, out_trade_no, money } = params;
    if (!trade_no && !out_trade_no) {
      return c.json({ code: -1, msg: '请提供 trade_no 或 out_trade_no' }, 400);
    }
    const condition = trade_no
      ? eq(orders.tradeNo, trade_no)
      : eq(orders.outTradeNo, out_trade_no!);
    const [order] = await db
      .select()
      .from(orders)
      .where(and(eq(orders.merchantId, merchant.id), condition));

    if (!order) return c.json({ code: -1, msg: '订单不存在' }, 404);

    try {
      const amountMajor = money ? Number(money) : undefined;
      const refund = await createOrderRefund({
        orderId: order.id,
        amountMajor: Number.isFinite(amountMajor) && (amountMajor ?? 0) > 0 ? amountMajor : undefined,
        includeFee: false,
      });
      return c.json({
        code: 1,
        msg: '退款成功',
        trade_no: order.tradeNo,
        out_trade_no: order.outTradeNo,
        refund_no: refund.refundNo,
        refund_money: formatMoneyFixed(fromMinorUnits(refund.amountMinor, refund.currency), refund.currency),
      });
    } catch (err) {
      return c.json({ code: -1, msg: err instanceof Error ? err.message : '退款失败' }, 400);
    }
  }

  return c.json({ code: -1, msg: `不支持的 act 操作: ${act}` }, 400);
}

epayV1Routes.get('/api.php', handleApiPhp);
epayV1Routes.post('/api.php', handleApiPhp);
