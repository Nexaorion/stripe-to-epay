import { and, count, desc, eq, ilike, inArray, isNotNull, or } from 'drizzle-orm';
import { Hono } from 'hono';
import { refundRequestSchema, type OrderRadarSnapshot } from '@stripe-to-epay/shared';
import { getDb } from '../../db/index.js';
import { merchants, notifyLogs, orders, refunds } from '../../db/schema.js';
import { toPublicErrorMessage } from '../../lib/errors.js';
import { getActiveStripeContext } from '../../lib/stripe-client.js';
import {
  recordAdminAudit,
  requireAdminAuth,
  type AdminContextVariables,
} from '../../middleware/admin-auth.js';
import { dispatchMerchantNotify } from '../../services/notify.service.js';
import { syncOrderWithStripe } from '../../services/order.service.js';
import { createOrderRefund } from '../../services/refund.service.js';

export const adminOrderRoutes = new Hono<{ Variables: AdminContextVariables }>();
adminOrderRoutes.use('*', requireAdminAuth);

adminOrderRoutes.get('/', async (c) => {
  const db = getDb();
  const page = Math.max(Number(c.req.query('page') || 1), 1);
  const pageSize = Math.min(Math.max(Number(c.req.query('pageSize') || 20), 1), 100);
  const status = c.req.query('status') || '';
  const risk = c.req.query('risk') || '';
  const merchantId = c.req.query('merchantId') || '';
  const search = c.req.query('search')?.trim() || '';

  const filters = [];
  if (status && status !== 'all') filters.push(eq(orders.status, status));
  if (risk === 'alerts') {
    filters.push(
      or(
        eq(orders.radarReviewStatus, 'open'),
        eq(orders.radarEarlyFraudWarning, true),
        isNotNull(orders.disputeStatus),
        inArray(orders.radarRiskLevel, ['elevated', 'highest']),
      ),
    );
  } else if (risk === 'review_open') {
    filters.push(eq(orders.radarReviewStatus, 'open'));
  } else if (risk === 'efw') {
    filters.push(eq(orders.radarEarlyFraudWarning, true));
  } else if (risk === 'disputed') {
    filters.push(isNotNull(orders.disputeStatus));
  } else if (risk === 'high_risk') {
    filters.push(inArray(orders.radarRiskLevel, ['elevated', 'highest']));
  }
  if (merchantId && merchantId !== 'all') filters.push(eq(orders.merchantId, merchantId));
  if (search) {
    filters.push(
      or(
        ilike(orders.tradeNo, `%${search}%`),
        ilike(orders.outTradeNo, `%${search}%`),
        ilike(orders.name, `%${search}%`),
        ilike(orders.customerEmail, `%${search}%`),
        ilike(orders.stripePaymentIntentId, `%${search}%`),
      ),
    );
  }

  const whereClause = filters.length > 0 ? and(...filters) : undefined;

  const [[totalRow], rows, merchantRows] = await Promise.all([
    db.select({ total: count() }).from(orders).where(whereClause),
    db
      .select()
      .from(orders)
      .where(whereClause)
      .orderBy(desc(orders.createdAt))
      .limit(pageSize)
      .offset((page - 1) * pageSize),
    db.select({ id: merchants.id, pid: merchants.pid, name: merchants.name }).from(merchants),
  ]);

  const merchantMap = new Map(merchantRows.map((m) => [m.id, m]));

  return c.json({
    total: totalRow?.total ?? 0,
    page,
    pageSize,
    items: rows.map((o) => ({
      ...o,
      stripeClientSecretEnc: undefined,
      merchantName: merchantMap.get(o.merchantId)?.name ?? '',
      merchantPid: merchantMap.get(o.merchantId)?.pid ?? '',
      createdAt: o.createdAt.toISOString(),
      updatedAt: o.updatedAt.toISOString(),
      paidAt: o.paidAt?.toISOString() ?? null,
      expiresAt: o.expiresAt.toISOString(),
      nextNotifyAt: o.nextNotifyAt?.toISOString() ?? null,
    })),
  });
});

adminOrderRoutes.get('/:id', async (c) => {
  const id = c.req.param('id');
  const db = getDb();
  const [order] = await db.select().from(orders).where(eq(orders.id, id));
  if (!order) return c.json({ error: '订单不存在' }, 404);

  const [[merchant], logs, refundRows] = await Promise.all([
    db.select({ id: merchants.id, pid: merchants.pid, name: merchants.name }).from(merchants).where(eq(merchants.id, order.merchantId)),
    db.select().from(notifyLogs).where(eq(notifyLogs.orderId, order.id)).orderBy(desc(notifyLogs.createdAt)).limit(20),
    db.select().from(refunds).where(eq(refunds.orderId, order.id)).orderBy(desc(refunds.createdAt)),
  ]);

  return c.json({
    order: {
      ...order,
      stripeClientSecretEnc: undefined,
      merchantName: merchant?.name ?? '',
      merchantPid: merchant?.pid ?? '',
      createdAt: order.createdAt.toISOString(),
      updatedAt: order.updatedAt.toISOString(),
      paidAt: order.paidAt?.toISOString() ?? null,
      expiresAt: order.expiresAt.toISOString(),
      nextNotifyAt: order.nextNotifyAt?.toISOString() ?? null,
    },
    notifyLogs: logs.map((l) => ({ ...l, createdAt: l.createdAt.toISOString() })),
    refunds: refundRows.map((r) => ({ ...r, createdAt: r.createdAt.toISOString() })),
  });
});

adminOrderRoutes.post('/:id/notify', async (c) => {
  const id = c.req.param('id');
  try {
    const res = await dispatchMerchantNotify(id, { force: true });
    await recordAdminAudit(c, 'order.resend_notify', 'order', id, { succeeded: res.succeeded });
    return c.json(res);
  } catch (err) {
    return c.json({ error: toPublicErrorMessage(err, '发送通知失败', 'admin-orders:notify') }, 400);
  }
});

adminOrderRoutes.post('/:id/sync', async (c) => {
  const id = c.req.param('id');
  try {
    const fresh = await syncOrderWithStripe(id);
    await recordAdminAudit(c, 'order.sync_stripe', 'order', id, { status: fresh.status });
    return c.json({ ok: true, status: fresh.status });
  } catch (err) {
    return c.json({ error: toPublicErrorMessage(err, '同步失败', 'admin-orders:sync') }, 400);
  }
});

adminOrderRoutes.post('/:id/mark-paid', async (c) => {
  const id = c.req.param('id');
  const db = getDb();
  const [order] = await db.select().from(orders).where(eq(orders.id, id));
  if (!order) return c.json({ error: '订单不存在' }, 404);
  if (order.status === 'paid') return c.json({ error: '订单已是已支付状态' }, 400);

  await db
    .update(orders)
    .set({
      status: 'paid',
      paidAt: new Date(),
      notifyStatus: 'pending',
      nextNotifyAt: new Date(),
      updatedAt: new Date(),
    })
    .where(eq(orders.id, id));

  const notifyRes = await dispatchMerchantNotify(id);
  await recordAdminAudit(c, 'order.manual_mark_paid', 'order', id);
  return c.json({ ok: true, notify: notifyRes });
});

adminOrderRoutes.post('/:id/refund', async (c) => {
  const id = c.req.param('id');
  const body = await c.req.json().catch(() => ({}));
  const parsed = refundRequestSchema.safeParse(body);
  if (!parsed.success) {
    return c.json({ error: parsed.error.issues[0]?.message || '退款参数无效' }, 400);
  }

  try {
    const refund = await createOrderRefund({
      orderId: id,
      amountMajor: parsed.data.amount,
      includeFee: parsed.data.includeFee,
      reason: parsed.data.reason,
    });
    await recordAdminAudit(c, 'order.refund', 'order', id, {
      refundNo: refund.refundNo,
      amountMinor: refund.amountMinor,
    });
    return c.json({ ok: true, refund });
  } catch (err) {
    return c.json({ error: toPublicErrorMessage(err, '退款失败', 'admin-orders:refund') }, 400);
  }
});

adminOrderRoutes.post('/:id/radar/approve-review', async (c) => {
  const id = c.req.param('id');
  const db = getDb();
  const [order] = await db.select().from(orders).where(eq(orders.id, id));
  if (!order) return c.json({ error: '订单不存在' }, 404);
  if (order.radarReviewStatus !== 'open' && order.notifyStatus !== 'held') {
    return c.json({ error: '当前订单没有待批准的 Radar 审核' }, 400);
  }

  const reviewId = order.radarSnapshot?.review?.id;
  if (reviewId && order.radarSnapshot?.review?.open !== false) {
    try {
      const { stripe } = await getActiveStripeContext();
      await stripe.reviews.approve(reviewId);
    } catch (err) {
      return c.json({ error: toPublicErrorMessage(err, '调用 Stripe 批准审核失败', 'admin-orders:approve-review') }, 400);
    }
  }

  const nextSnapshot: OrderRadarSnapshot = {
    ...(order.radarSnapshot ?? {}),
    ...(order.radarSnapshot?.review
      ? {
          review: {
            ...order.radarSnapshot.review,
            open: false,
            closedReason: 'approved',
            closedAt: new Date().toISOString(),
          },
        }
      : {}),
  };

  const shouldNotify = order.status === 'paid' && order.notifyStatus === 'held';
  await db
    .update(orders)
    .set({
      radarReviewStatus: 'approved',
      radarSnapshot: nextSnapshot,
      ...(shouldNotify ? { notifyStatus: 'pending', nextNotifyAt: new Date() } : {}),
      updatedAt: new Date(),
    })
    .where(eq(orders.id, order.id));

  let notifyRes: Awaited<ReturnType<typeof dispatchMerchantNotify>> | null = null;
  if (shouldNotify) {
    notifyRes = await dispatchMerchantNotify(order.id);
  }

  await recordAdminAudit(c, 'order.radar_approve_review', 'order', id, {
    reviewId: reviewId ?? null,
    releasedNotify: shouldNotify,
  });

  return c.json({ ok: true, releasedNotify: shouldNotify, notify: notifyRes });
});

adminOrderRoutes.post('/:id/radar/refund-fraud', async (c) => {
  const id = c.req.param('id');
  const db = getDb();
  const [order] = await db.select().from(orders).where(eq(orders.id, id));
  if (!order) return c.json({ error: '订单不存在' }, 404);

  try {
    const refund = await createOrderRefund({
      orderId: id,
      includeFee: true,
      reason: 'fraudulent',
    });

    if (order.radarReviewStatus === 'open' && order.radarSnapshot?.review) {
      const nextSnapshot: OrderRadarSnapshot = {
        ...order.radarSnapshot,
        review: {
          ...order.radarSnapshot.review,
          open: false,
          closedReason: 'refunded_as_fraud',
          closedAt: new Date().toISOString(),
        },
      };
      await db
        .update(orders)
        .set({
          radarReviewStatus: 'refunded_as_fraud',
          radarSnapshot: nextSnapshot,
          updatedAt: new Date(),
        })
        .where(eq(orders.id, id));
    }

    await recordAdminAudit(c, 'order.radar_refund_fraud', 'order', id, {
      refundNo: refund.refundNo,
      amountMinor: refund.amountMinor,
    });
    return c.json({ ok: true, refund });
  } catch (err) {
    return c.json({ error: toPublicErrorMessage(err, '欺诈退款失败', 'admin-orders:refund-fraud') }, 400);
  }
});
