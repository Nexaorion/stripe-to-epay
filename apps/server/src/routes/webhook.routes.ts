import { eq, or, sql } from 'drizzle-orm';
import { Hono } from 'hono';
import type Stripe from 'stripe';
import type { OrderRadarSnapshot } from '@stripe-to-epay/shared';
import { getDb } from '../db/index.js';
import { orders, stripeWebhookEvents } from '../db/schema.js';
import { getActiveStripeContext } from '../lib/stripe-client.js';
import { dispatchMerchantNotify } from '../services/notify.service.js';
import { extractRadarSnapshotFromCharge, markOrderPaidFromStripeSession } from '../services/order.service.js';
import { createOrderRefund } from '../services/refund.service.js';
import { getStripeSettings } from '../services/settings.service.js';

export const webhookRoutes = new Hono();

async function findOrderByStripeRefs(refs: {
  orderId?: string | null;
  paymentIntentId?: string | null;
}) {
  const db = getDb();
  const conditions = [];
  if (refs.orderId) {
    conditions.push(eq(orders.id, refs.orderId));
  }
  if (refs.paymentIntentId) {
    conditions.push(eq(orders.stripePaymentIntentId, refs.paymentIntentId));
  }
  if (conditions.length === 0) return null;

  const [order] = await db
    .select()
    .from(orders)
    .where(conditions.length === 1 ? conditions[0]! : or(...conditions));
  return order ?? null;
}

webhookRoutes.post('/api/webhooks/stripe', async (c) => {
  const sig = c.req.header('stripe-signature');
  if (!sig) {
    return c.json({ error: 'Missing stripe-signature header' }, 400);
  }

  let rawBody: string;
  try {
    rawBody = await c.req.text();
  } catch {
    return c.json({ error: 'Unable to read request body' }, 400);
  }

  let event: Stripe.Event;
  try {
    const { stripe, creds } = await getActiveStripeContext();
    if (!creds.webhookSecret) {
      return c.json({ error: 'Stripe Webhook Secret 未配置' }, 500);
    }
    event = stripe.webhooks.constructEvent(rawBody, sig, creds.webhookSecret);
    if (typeof event.livemode === 'boolean' && event.livemode !== (creds.mode === 'live')) {
      console.error(`[webhook] livemode mismatch: event.livemode=${event.livemode}, mode=${creds.mode}`);
      return c.json({ error: 'Webhook 模式与当前 Stripe 配置不匹配' }, 400);
    }
  } catch (err) {
    console.error('[webhook] signature verification failed:', err);
    return c.json({ error: 'Webhook 签名验证失败' }, 400);
  }

  const db = getDb();
  const [existing] = await db
    .select()
    .from(stripeWebhookEvents)
    .where(eq(stripeWebhookEvents.stripeEventId, event.id));

  if (existing?.processed) {
    return c.json({ received: true, duplicate: true });
  }

  const [eventRow] = existing
    ? [existing]
    : await db
        .insert(stripeWebhookEvents)
        .values({
          stripeEventId: event.id,
          eventType: event.type,
          verified: true,
          processed: false,
          payload: event as unknown as Record<string, unknown>,
        })
        .returning();

  let relatedOrderId: string | null = null;
  let errorMsg: string | null = null;

  try {
    switch (event.type) {
      case 'checkout.session.completed':
      case 'checkout.session.async_payment_succeeded': {
        const session = event.data.object as Stripe.Checkout.Session;
        relatedOrderId = session.metadata?.order_id ?? null;
        await markOrderPaidFromStripeSession(session);
        break;
      }
      case 'checkout.session.async_payment_failed': {
        const session = event.data.object as Stripe.Checkout.Session;
        relatedOrderId = session.metadata?.order_id ?? null;
        if (relatedOrderId) {
          await db
            .update(orders)
            .set({ status: 'failed', updatedAt: new Date() })
            .where(eq(orders.id, relatedOrderId));
        }
        break;
      }
      case 'checkout.session.expired': {
        const session = event.data.object as Stripe.Checkout.Session;
        relatedOrderId = session.metadata?.order_id ?? null;
        if (relatedOrderId) {
          const [order] = await db.select().from(orders).where(eq(orders.id, relatedOrderId));
          if (order && order.status === 'pending') {
            await db
              .update(orders)
              .set({ status: 'expired', updatedAt: new Date() })
              .where(eq(orders.id, relatedOrderId));
          }
        }
        break;
      }
      case 'charge.refunded': {
        const charge = event.data.object as Stripe.Charge;
        const piId = typeof charge.payment_intent === 'string' ? charge.payment_intent : charge.payment_intent?.id;
        if (piId) {
          const [order] = await db.select().from(orders).where(eq(orders.stripePaymentIntentId, piId));
          if (order) {
            relatedOrderId = order.id;
            const refundedMinor = charge.amount_refunded ?? order.refundedAmountMinor;
            await db
              .update(orders)
              .set({
                refundedAmountMinor: sql`GREATEST(${orders.refundedAmountMinor}, ${refundedMinor})`,
                status: sql`CASE WHEN GREATEST(${orders.refundedAmountMinor}, ${refundedMinor}) >= ${orders.payableAmountMinor} THEN 'refunded' ELSE 'partial_refunded' END`,
                updatedAt: new Date(),
              })
              .where(eq(orders.id, order.id));
          }
        }
        break;
      }
      case 'payment_intent.payment_failed': {
        const pi = event.data.object as Stripe.PaymentIntent;
        const order = await findOrderByStripeRefs({
          orderId: pi.metadata?.order_id ?? null,
          paymentIntentId: pi.id,
        });
        if (order) {
          relatedOrderId = order.id;
          const lastErr = pi.last_payment_error;
          let chargeRadar: ReturnType<typeof extractRadarSnapshotFromCharge> | null = null;
          if (lastErr?.charge) {
            try {
              const { stripe } = await getActiveStripeContext();
              const charge = await stripe.charges.retrieve(lastErr.charge);
              chargeRadar = extractRadarSnapshotFromCharge(charge, order.radarSnapshot);
            } catch {
              // Non-fatal if restricted key lacks Charges:Read.
            }
          }
          const nextSnapshot: OrderRadarSnapshot = {
            ...(chargeRadar?.radarSnapshot ?? order.radarSnapshot ?? {}),
            lastFailure: {
              declineCode: lastErr?.decline_code ?? lastErr?.code ?? null,
              networkDeclineCode: chargeRadar?.radarSnapshot.outcome?.reason ?? null,
              message: lastErr?.message ?? null,
              riskLevel: chargeRadar?.radarRiskLevel ?? order.radarRiskLevel ?? null,
              riskScore: chargeRadar?.radarRiskScore ?? order.radarRiskScore ?? null,
              at: new Date().toISOString(),
            },
          };
          await db
            .update(orders)
            .set({
              ...(chargeRadar
                ? {
                    radarRiskLevel: chargeRadar.radarRiskLevel,
                    radarRiskScore: chargeRadar.radarRiskScore,
                  }
                : {}),
              radarSnapshot: nextSnapshot,
              updatedAt: new Date(),
            })
            .where(eq(orders.id, order.id));
        }
        break;
      }
      case 'review.opened': {
        const review = event.data.object as Stripe.Review;
        const piId =
          typeof review.payment_intent === 'string'
            ? review.payment_intent
            : (review.payment_intent?.id ?? null);
        const order = await findOrderByStripeRefs({ paymentIntentId: piId });
        if (order) {
          relatedOrderId = order.id;
          const settings = await getStripeSettings();
          const nextSnapshot: OrderRadarSnapshot = {
            ...(order.radarSnapshot ?? {}),
            review: {
              id: review.id,
              open: true,
              reason: review.opened_reason ?? review.reason ?? null,
              closedReason: null,
              openedAt: new Date(review.created * 1000).toISOString(),
              closedAt: null,
            },
          };
          const shouldHold = Boolean(settings.holdNotifyOnRadarReview) && order.notifyStatus === 'pending';
          await db
            .update(orders)
            .set({
              radarReviewStatus: 'open',
              radarSnapshot: nextSnapshot,
              ...(shouldHold ? { notifyStatus: 'held', nextNotifyAt: null } : {}),
              updatedAt: new Date(),
            })
            .where(eq(orders.id, order.id));
        }
        break;
      }
      case 'review.closed': {
        const review = event.data.object as Stripe.Review;
        const piId =
          typeof review.payment_intent === 'string'
            ? review.payment_intent
            : (review.payment_intent?.id ?? null);
        const order = await findOrderByStripeRefs({ paymentIntentId: piId });
        if (order) {
          relatedOrderId = order.id;
          const closedReason = review.closed_reason ?? 'closed';
          const nextSnapshot: OrderRadarSnapshot = {
            ...(order.radarSnapshot ?? {}),
            review: {
              ...(order.radarSnapshot?.review ?? {}),
              id: review.id,
              open: false,
              reason: review.opened_reason ?? order.radarSnapshot?.review?.reason ?? review.reason ?? null,
              closedReason,
              closedAt: new Date().toISOString(),
            },
          };
          const shouldReleaseNotify =
            closedReason === 'approved' && order.status === 'paid' && order.notifyStatus === 'held';
          await db
            .update(orders)
            .set({
              radarReviewStatus: closedReason,
              radarSnapshot: nextSnapshot,
              ...(shouldReleaseNotify ? { notifyStatus: 'pending', nextNotifyAt: new Date() } : {}),
              updatedAt: new Date(),
            })
            .where(eq(orders.id, order.id));

          if (shouldReleaseNotify) {
            void dispatchMerchantNotify(order.id).catch((err) => {
              console.error('[notify] review approved dispatch failed:', err);
            });
          }
        }
        break;
      }
      case 'radar.early_fraud_warning.created':
      case 'radar.early_fraud_warning.updated': {
        const efw = event.data.object as Stripe.Radar.EarlyFraudWarning;
        let piId =
          typeof efw.payment_intent === 'string'
            ? efw.payment_intent
            : (efw.payment_intent?.id ?? null);
        if (!piId && efw.charge) {
          const chargeId = typeof efw.charge === 'string' ? efw.charge : efw.charge.id;
          try {
            const { stripe } = await getActiveStripeContext();
            const charge = await stripe.charges.retrieve(chargeId);
            piId =
              typeof charge.payment_intent === 'string'
                ? charge.payment_intent
                : (charge.payment_intent?.id ?? null);
          } catch {
            // Non-fatal if charge retrieve fails.
          }
        }

        const order = await findOrderByStripeRefs({ paymentIntentId: piId });
        if (order) {
          relatedOrderId = order.id;
          const settings = await getStripeSettings();
          const alreadyAutoRefunded = Boolean(order.radarSnapshot?.earlyFraudWarning?.autoRefunded);
          let autoRefunded = alreadyAutoRefunded;

          if (
            efw.actionable &&
            settings.autoRefundOnEarlyFraudWarning &&
            !alreadyAutoRefunded &&
            (order.status === 'paid' || order.status === 'partial_refunded')
          ) {
            await createOrderRefund({
              orderId: order.id,
              includeFee: true,
              reason: 'fraudulent',
            });
            autoRefunded = true;
          }

          const nextSnapshot: OrderRadarSnapshot = {
            ...(order.radarSnapshot ?? {}),
            earlyFraudWarning: {
              id: efw.id,
              fraudType: efw.fraud_type,
              actionable: efw.actionable,
              createdAt: new Date(efw.created * 1000).toISOString(),
              autoRefunded,
            },
          };

          await db
            .update(orders)
            .set({
              radarEarlyFraudWarning: true,
              radarSnapshot: nextSnapshot,
              updatedAt: new Date(),
            })
            .where(eq(orders.id, order.id));
        }
        break;
      }
      case 'charge.dispute.created':
      case 'charge.dispute.updated':
      case 'charge.dispute.closed': {
        const dispute = event.data.object as Stripe.Dispute;
        const piId =
          typeof dispute.payment_intent === 'string'
            ? dispute.payment_intent
            : (dispute.payment_intent?.id ?? null);
        const order = await findOrderByStripeRefs({ paymentIntentId: piId });
        if (order) {
          relatedOrderId = order.id;
          const nextSnapshot: OrderRadarSnapshot = {
            ...(order.radarSnapshot ?? {}),
            dispute: {
              id: dispute.id,
              reason: dispute.reason,
              status: dispute.status,
              amountMinor: dispute.amount,
              currency: dispute.currency,
              evidenceDueBy: dispute.evidence_details?.due_by
                ? new Date(dispute.evidence_details.due_by * 1000).toISOString()
                : null,
              createdAt: new Date(dispute.created * 1000).toISOString(),
            },
          };
          await db
            .update(orders)
            .set({
              disputeStatus: dispute.status,
              radarSnapshot: nextSnapshot,
              updatedAt: new Date(),
            })
            .where(eq(orders.id, order.id));
        }
        break;
      }
      default:
        break;
    }
  } catch (err) {
    errorMsg = err instanceof Error ? err.message : String(err);
    console.error('[stripe-webhook]', event.type, err);
  }

  await db
    .update(stripeWebhookEvents)
    .set({
      orderId: relatedOrderId,
      processed: errorMsg === null,
      error: errorMsg,
    })
    .where(eq(stripeWebhookEvents.id, eventRow!.id));

  if (errorMsg) {
    return c.json({ error: errorMsg }, 500);
  }
  return c.json({ received: true });
});
