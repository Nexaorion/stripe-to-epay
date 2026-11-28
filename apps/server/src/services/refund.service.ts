import { eq } from 'drizzle-orm';
import { toMinorUnits } from '@stripe-to-epay/shared';
import { getDb } from '../db/index.js';
import { orders, refunds } from '../db/schema.js';
import { generateTradeNo } from '../lib/crypto.js';
import { getActiveStripeContext } from '../lib/stripe-client.js';

export async function createOrderRefund(params: {
  orderId: string;
  amountMajor?: number;
  includeFee?: boolean;
  outRefundNo?: string;
  reason?: 'duplicate' | 'fraudulent' | 'requested_by_customer';
}) {
  const db = getDb();
  const [order] = await db.select().from(orders).where(eq(orders.id, params.orderId));
  if (!order) throw new Error('订单不存在');
  if (order.status !== 'paid' && order.status !== 'partial_refunded') {
    throw new Error('仅已支付订单可发起退款');
  }
  if (!order.stripePaymentIntentId) {
    throw new Error('该订单缺少 Stripe PaymentIntent，无法原路退款');
  }

  const maxRefundableMinor = order.payableAmountMinor - order.refundedAmountMinor;
  if (maxRefundableMinor <= 0) {
    throw new Error('该订单已无可退余额');
  }

  let requestedMinor: number;
  if (params.amountMajor != null) {
    requestedMinor = toMinorUnits(params.amountMajor, order.settlementCurrency);
  } else {
    requestedMinor = params.includeFee
      ? maxRefundableMinor
      : Math.min(order.convertedAmountMinor, maxRefundableMinor);
  }

  if (requestedMinor <= 0 || requestedMinor > maxRefundableMinor) {
    throw new Error('退款金额超出可退上限');
  }

  const { stripe } = await getActiveStripeContext();
  const refundNo = generateTradeNo('RF');
  const stripeRefund = await stripe.refunds.create({
    payment_intent: order.stripePaymentIntentId,
    amount: requestedMinor,
    reason: params.reason ?? 'requested_by_customer',
    metadata: {
      order_id: order.id,
      trade_no: order.tradeNo,
      refund_no: refundNo,
    },
  });

  const newRefundedTotal = order.refundedAmountMinor + requestedMinor;
  const newStatus = newRefundedTotal >= order.payableAmountMinor ? 'refunded' : 'partial_refunded';

  const [refundRow] = await db
    .insert(refunds)
    .values({
      orderId: order.id,
      refundNo,
      outRefundNo: params.outRefundNo ?? null,
      stripeRefundId: stripeRefund.id,
      amountMinor: requestedMinor,
      currency: order.settlementCurrency,
      includeFee: Boolean(params.includeFee),
      reason: params.reason ?? 'requested_by_customer',
      status: stripeRefund.status ?? 'succeeded',
    })
    .returning();

  await db
    .update(orders)
    .set({
      refundedAmountMinor: newRefundedTotal,
      status: newStatus,
      updatedAt: new Date(),
    })
    .where(eq(orders.id, order.id));

  return refundRow!;
}
