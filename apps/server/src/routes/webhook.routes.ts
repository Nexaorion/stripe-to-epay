import { eq } from 'drizzle-orm';
import { Hono } from 'hono';
import type Stripe from 'stripe';
import { getDb } from '../db/index.js';
import { orders, stripeWebhookEvents } from '../db/schema.js';
import { getActiveStripeContext } from '../lib/stripe-client.js';
import { markOrderPaidFromStripeSession } from '../services/order.service.js';

export const webhookRoutes = new Hono();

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
  } catch (err) {
    return c.json(
      { error: `Webhook 签名验证失败: ${err instanceof Error ? err.message : String(err)}` },
      400,
    );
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
            const nextStatus = refundedMinor >= order.payableAmountMinor ? 'refunded' : 'partial_refunded';
            await db
              .update(orders)
              .set({
                refundedAmountMinor: refundedMinor,
                status: nextStatus,
                updatedAt: new Date(),
              })
              .where(eq(orders.id, order.id));
          }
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
