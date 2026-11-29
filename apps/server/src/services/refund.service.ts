import { and, eq, inArray, ne, sql } from 'drizzle-orm';
import { toMinorUnits } from '@stripe-to-epay/shared';
import { getDb } from '../db/index.js';
import { orders, refunds } from '../db/schema.js';
import { generateTradeNo } from '../lib/crypto.js';
import { PublicError } from '../lib/errors.js';
import { getActiveStripeContext } from '../lib/stripe-client.js';

function computeOriginalRefundMinor(
  order: typeof orders.$inferSelect,
  settlementMinor: number,
  explicitOriginalMinor?: number,
): number {
  if (explicitOriginalMinor !== undefined) {
    return explicitOriginalMinor;
  }
  if (order.originalCurrency.toLowerCase() === order.settlementCurrency.toLowerCase()) {
    return Math.min(order.originalAmountMinor, settlementMinor);
  }
  if (settlementMinor >= order.convertedAmountMinor) {
    return order.originalAmountMinor;
  }
  return Math.max(
    1,
    Math.min(
      order.originalAmountMinor,
      Math.round((settlementMinor / Math.max(1, order.convertedAmountMinor)) * order.originalAmountMinor),
    ),
  );
}

export async function createOrderRefund(params: {
  orderId: string;
  amountMajor?: number;
  amountCurrency?: 'settlement' | 'original';
  includeFee?: boolean;
  outRefundNo?: string;
  reason?: 'duplicate' | 'fraudulent' | 'requested_by_customer';
}) {
  const db = getDb();
  const [order] = await db.select().from(orders).where(eq(orders.id, params.orderId));
  if (!order) throw new PublicError('订单不存在', 404);

  const normalizedOutRefundNo = params.outRefundNo?.trim() || undefined;
  if (normalizedOutRefundNo) {
    const [existingRefund] = await db
      .select()
      .from(refunds)
      .where(
        and(
          eq(refunds.orderId, order.id),
          eq(refunds.outRefundNo, normalizedOutRefundNo),
          ne(refunds.status, 'failed'),
        ),
      );
    if (existingRefund) {
      return {
        ...existingRefund,
        originalAmountMinor: computeOriginalRefundMinor(order, existingRefund.amountMinor),
        originalCurrency: order.originalCurrency,
      };
    }
  }

  if (order.status !== 'paid' && order.status !== 'partial_refunded') {
    throw new PublicError('仅已支付订单可发起退款');
  }
  if (!order.stripePaymentIntentId) {
    throw new PublicError('该订单缺少 Stripe PaymentIntent，无法原路退款');
  }

  const maxRefundableMinor = order.payableAmountMinor - order.refundedAmountMinor;
  if (maxRefundableMinor <= 0) {
    throw new PublicError('该订单已无可退余额');
  }

  const amountCurrency = params.amountCurrency ?? 'settlement';
  let requestedMinor: number;
  let explicitOriginalMinor: number | undefined;

  if (params.amountMajor != null) {
    if (amountCurrency === 'original') {
      const requestedOriginalMinor = toMinorUnits(params.amountMajor, order.originalCurrency);
      if (requestedOriginalMinor <= 0 || requestedOriginalMinor > order.originalAmountMinor) {
        throw new PublicError('退款金额超出原订单金额上限');
      }
      explicitOriginalMinor = requestedOriginalMinor;
      if (order.originalCurrency.toLowerCase() === order.settlementCurrency.toLowerCase()) {
        requestedMinor = requestedOriginalMinor;
      } else if (
        requestedOriginalMinor === order.originalAmountMinor &&
        order.refundedAmountMinor === 0 &&
        !params.includeFee
      ) {
        requestedMinor = order.convertedAmountMinor;
      } else {
        requestedMinor = Math.max(
          1,
          Math.round((requestedOriginalMinor / Math.max(1, order.originalAmountMinor)) * order.convertedAmountMinor),
        );
      }
    } else {
      requestedMinor = toMinorUnits(params.amountMajor, order.settlementCurrency);
    }
  } else {
    requestedMinor = params.includeFee
      ? maxRefundableMinor
      : Math.min(order.convertedAmountMinor, maxRefundableMinor);
  }

  if (requestedMinor <= 0 || requestedMinor > maxRefundableMinor) {
    throw new PublicError('退款金额超出可退上限');
  }

  const [reservedOrder] = await db
    .update(orders)
    .set({
      refundedAmountMinor: sql`${orders.refundedAmountMinor} + ${requestedMinor}`,
      status: sql`CASE WHEN ${orders.refundedAmountMinor} + ${requestedMinor} >= ${orders.payableAmountMinor} THEN 'refunded' ELSE 'partial_refunded' END`,
      updatedAt: new Date(),
    })
    .where(
      and(
        eq(orders.id, order.id),
        inArray(orders.status, ['paid', 'partial_refunded']),
        sql`${orders.refundedAmountMinor} + ${requestedMinor} <= ${orders.payableAmountMinor}`,
      ),
    )
    .returning();

  if (!reservedOrder) {
    throw new PublicError('退款金额超出可退余额或存在并发退款，请稍后重试');
  }

  const releaseQuota = async () => {
    await db
      .update(orders)
      .set({
        refundedAmountMinor: sql`GREATEST(0, ${orders.refundedAmountMinor} - ${requestedMinor})`,
        status: sql`CASE WHEN GREATEST(0, ${orders.refundedAmountMinor} - ${requestedMinor}) = 0 THEN 'paid' ELSE 'partial_refunded' END`,
        updatedAt: new Date(),
      })
      .where(eq(orders.id, order.id));
  };

  const refundNo = generateTradeNo('RF');
  let pendingRefundRow: typeof refunds.$inferSelect;
  try {
    const [inserted] = await db
      .insert(refunds)
      .values({
        orderId: order.id,
        refundNo,
        outRefundNo: normalizedOutRefundNo ?? null,
        stripeRefundId: null,
        amountMinor: requestedMinor,
        currency: order.settlementCurrency,
        includeFee: Boolean(params.includeFee),
        reason: params.reason ?? 'requested_by_customer',
        status: 'pending',
      })
      .returning();
    pendingRefundRow = inserted!;
  } catch (err) {
    await releaseQuota();
    if (normalizedOutRefundNo) {
      const [concurrent] = await db
        .select()
        .from(refunds)
        .where(
          and(
            eq(refunds.orderId, order.id),
            eq(refunds.outRefundNo, normalizedOutRefundNo),
            ne(refunds.status, 'failed'),
          ),
        );
      if (concurrent) {
        return {
          ...concurrent,
          originalAmountMinor: computeOriginalRefundMinor(order, concurrent.amountMinor),
          originalCurrency: order.originalCurrency,
        };
      }
    }
    throw err;
  }

  try {
    const { stripe } = await getActiveStripeContext();
    const stripeRefund = await stripe.refunds.create(
      {
        payment_intent: order.stripePaymentIntentId,
        amount: requestedMinor,
        reason: params.reason ?? 'requested_by_customer',
        metadata: {
          order_id: order.id,
          trade_no: order.tradeNo,
          refund_no: refundNo,
          ...(normalizedOutRefundNo ? { out_refund_no: normalizedOutRefundNo } : {}),
        },
      },
      {
        idempotencyKey: normalizedOutRefundNo
          ? `refund:${order.id}:${normalizedOutRefundNo}`
          : `refund:${refundNo}`,
      },
    );

    const [updatedRefund] = await db
      .update(refunds)
      .set({
        stripeRefundId: stripeRefund.id,
        status: stripeRefund.status ?? 'succeeded',
      })
      .where(eq(refunds.id, pendingRefundRow.id))
      .returning();

    const finalRow = updatedRefund ?? {
      ...pendingRefundRow,
      stripeRefundId: stripeRefund.id,
      status: stripeRefund.status ?? 'succeeded',
    };

    return {
      ...finalRow,
      originalAmountMinor: computeOriginalRefundMinor(order, finalRow.amountMinor, explicitOriginalMinor),
      originalCurrency: order.originalCurrency,
    };
  } catch (err) {
    await db.delete(refunds).where(eq(refunds.id, pendingRefundRow.id)).catch(() => undefined);
    await releaseQuota();
    throw err;
  }
}
