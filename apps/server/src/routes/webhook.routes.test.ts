import { beforeEach, describe, expect, it, vi } from 'vitest';
import { orders, stripeWebhookEvents } from '../db/schema.js';

const state = vi.hoisted(() => ({
  orderRow: null as any,
  webhookEventRow: null as any,
  constructEventMock: vi.fn<(...args: any[]) => any>(),
  chargesRetrieveMock: vi.fn<(...args: any[]) => Promise<any>>(),
  dispatchNotifyMock: vi.fn<(orderId: string) => Promise<any>>(),
  createOrderRefundMock: vi.fn<(args: unknown) => Promise<any>>(),
  stripeSettings: {
    holdNotifyOnRadarReview: true,
    autoRefundOnEarlyFraudWarning: true,
  },
}));

vi.mock('../db/index.js', () => ({
  getDb: () => ({
    select: () => ({
      from: (table: unknown) => {
        if (table === stripeWebhookEvents) {
          return {
            where: async () => (state.webhookEventRow ? [state.webhookEventRow] : []),
          };
        }
        if (table === orders) {
          return {
            where: async () => (state.orderRow ? [state.orderRow] : []),
          };
        }
        return {
          where: async () => [],
        };
      },
    }),
    insert: (table: unknown) => ({
      values: (vals: Record<string, unknown>) => ({
        returning: async () => {
          if (table === stripeWebhookEvents) {
            state.webhookEventRow = { id: 'evt-row-1', ...vals };
            return [state.webhookEventRow];
          }
          return [vals];
        },
      }),
    }),
    update: (table: unknown) => ({
      set: (patch: Record<string, unknown>) => {
        if (table === orders && state.orderRow) {
          state.orderRow = { ...state.orderRow, ...patch };
        }
        if (table === stripeWebhookEvents && state.webhookEventRow) {
          state.webhookEventRow = { ...state.webhookEventRow, ...patch };
        }
        return {
          where: async () => [],
        };
      },
    }),
  }),
}));

vi.mock('../lib/stripe-client.js', () => ({
  getActiveStripeContext: async () => ({
    stripe: {
      webhooks: {
        constructEvent: state.constructEventMock,
      },
      charges: {
        retrieve: state.chargesRetrieveMock,
      },
    },
    creds: {
      webhookSecret: 'whsec_test_123',
      secretKey: 'sk_test_123',
      publishableKey: 'pk_test_123',
      mode: 'test',
    },
    settings: state.stripeSettings,
  }),
}));

vi.mock('../services/settings.service.js', () => ({
  getStripeSettings: async () => state.stripeSettings,
}));

vi.mock('../services/notify.service.js', () => ({
  dispatchMerchantNotify: (orderId: string) => state.dispatchNotifyMock(orderId),
}));

vi.mock('../services/order.service.js', () => ({
  extractRadarSnapshotFromCharge: vi.fn<(charge: any, existing: any) => any>(
    (charge: any, existing: any) => ({
      radarRiskLevel: charge.outcome?.risk_level ?? null,
      radarRiskScore: charge.outcome?.risk_score ?? null,
      radarReviewStatus: existing?.review?.open ? 'open' : null,
      radarSnapshot: {
        ...(existing ?? {}),
        outcome: {
          type: charge.outcome?.type ?? null,
          reason: charge.outcome?.reason ?? null,
          riskLevel: charge.outcome?.risk_level ?? null,
          riskScore: charge.outcome?.risk_score ?? null,
        },
      },
    }),
  ),
  markOrderPaidFromStripeSession: vi.fn<() => Promise<boolean>>(),
}));

vi.mock('../services/refund.service.js', () => ({
  createOrderRefund: (args: unknown) => state.createOrderRefundMock(args),
}));

import { webhookRoutes } from './webhook.routes.js';

function makeOrder(overrides: Partial<typeof orders.$inferSelect> = {}) {
  return {
    id: '00000000-0000-0000-0000-000000000100',
    tradeNo: 'SE202611290100',
    outTradeNo: 'XB202611290100',
    merchantId: '00000000-0000-0000-0000-000000000001',
    protocol: 'v1',
    epayType: 'card',
    selectedMethodKey: 'card',
    name: 'Pro Plan',
    customerEmail: 'buyer@example.com',
    param: '',
    notifyUrl: 'https://shop.example.com/notify',
    returnUrl: 'https://shop.example.com/return',
    clientIp: '203.0.113.10',
    originalAmountMinor: 10000,
    originalCurrency: 'cny',
    settlementCurrency: 'usd',
    exchangeRate: '0.14',
    convertedAmountMinor: 1400,
    buyerFeeMinor: 0,
    merchantFeeMinor: 0,
    feeRuleSnapshot: {},
    payableAmountMinor: 1400,
    stripeSessionId: 'cs_test_100',
    stripeClientSecretEnc: 'enc',
    stripePaymentIntentId: 'pi_test_100',
    stripePaymentMethodType: 'card',
    adaptiveCurrency: null,
    adaptiveAmountMinor: null,
    radarRiskLevel: null,
    radarRiskScore: null,
    radarReviewStatus: null,
    radarEarlyFraudWarning: false,
    disputeStatus: null,
    radarSnapshot: {},
    status: 'paid',
    refundedAmountMinor: 0,
    paidAt: new Date(),
    expiresAt: new Date(Date.now() + 600_000),
    notifyStatus: 'pending',
    notifyAttempts: 0,
    nextNotifyAt: null,
    createdAt: new Date(),
    updatedAt: new Date(),
    ...overrides,
  };
}

async function postWebhook(event: Record<string, unknown>) {
  state.webhookEventRow = null;
  state.constructEventMock.mockReturnValue(event);
  return webhookRoutes.request('/api/webhooks/stripe', {
    method: 'POST',
    headers: { 'stripe-signature': 't=1,v1=sig' },
    body: JSON.stringify(event),
  });
}

describe('Stripe Radar & Dispute webhooks', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    state.webhookEventRow = null;
    state.stripeSettings.holdNotifyOnRadarReview = true;
    state.stripeSettings.autoRefundOnEarlyFraudWarning = true;
    state.dispatchNotifyMock.mockResolvedValue({ succeeded: true });
    state.createOrderRefundMock.mockResolvedValue({
      refundNo: 'RF202611290001',
      amountMinor: 1400,
    });
    state.orderRow = makeOrder();
  });

  it('rejects webhooks whose livemode mismatches active Stripe mode', async () => {
    const res = await postWebhook({
      id: 'evt_wrong_mode',
      type: 'review.opened',
      livemode: true,
      data: { object: { id: 'prv_1' } },
    });
    expect(res.status).toBe(400);
    expect(state.orderRow.radarReviewStatus).toBeNull();
  });

  it('handles review.opened (holds pending notify) and review.closed approved (releases notify)', async () => {
    const openRes = await postWebhook({
      id: 'evt_rev_open',
      type: 'review.opened',
      data: {
        object: {
          id: 'prv_123',
          payment_intent: 'pi_test_100',
          open: true,
          opened_reason: 'rule',
          reason: 'rule',
          created: 1_764_400_000,
        },
      },
    });
    expect(openRes.status).toBe(200);
    expect(state.orderRow.radarReviewStatus).toBe('open');
    expect(state.orderRow.notifyStatus).toBe('held');
    expect(state.orderRow.radarSnapshot?.review?.open).toBe(true);

    const closeRes = await postWebhook({
      id: 'evt_rev_close',
      type: 'review.closed',
      data: {
        object: {
          id: 'prv_123',
          payment_intent: 'pi_test_100',
          open: false,
          opened_reason: 'rule',
          closed_reason: 'approved',
          reason: 'approved',
          created: 1_764_400_000,
        },
      },
    });
    expect(closeRes.status).toBe(200);
    expect(state.orderRow.radarReviewStatus).toBe('approved');
    expect(state.orderRow.notifyStatus).toBe('pending');
    expect(state.orderRow.radarSnapshot?.review?.open).toBe(false);
    expect(state.dispatchNotifyMock).toHaveBeenCalledWith(state.orderRow.id);
  });

  it('triggers idempotent fraudulent refund on actionable early fraud warning when auto-refund is enabled', async () => {
    const efwEvent = {
      id: 'evt_efw_1',
      type: 'radar.early_fraud_warning.created',
      data: {
        object: {
          id: 'issfr_123',
          payment_intent: 'pi_test_100',
          charge: 'ch_test_100',
          fraud_type: 'unauthorized_use_of_card',
          actionable: true,
          created: 1_764_400_100,
        },
      },
    };

    const res1 = await postWebhook(efwEvent);
    expect(res1.status).toBe(200);
    expect(state.orderRow.radarEarlyFraudWarning).toBe(true);
    expect(state.orderRow.radarSnapshot?.earlyFraudWarning?.autoRefunded).toBe(true);
    expect(state.createOrderRefundMock).toHaveBeenCalledTimes(1);
    expect(state.createOrderRefundMock).toHaveBeenCalledWith({
      orderId: state.orderRow.id,
      includeFee: true,
      reason: 'fraudulent',
    });

    // Subsequent updated event must not double-refund.
    const res2 = await postWebhook({
      ...efwEvent,
      id: 'evt_efw_2',
      type: 'radar.early_fraud_warning.updated',
    });
    expect(res2.status).toBe(200);
    expect(state.createOrderRefundMock).toHaveBeenCalledTimes(1);
  });

  it('records charge.dispute.created and charge.dispute.closed without altering order validity', async () => {
    const res1 = await postWebhook({
      id: 'evt_dp_1',
      type: 'charge.dispute.created',
      data: {
        object: {
          id: 'dp_123',
          payment_intent: 'pi_test_100',
          reason: 'fraudulent',
          status: 'needs_response',
          amount: 1400,
          currency: 'usd',
          created: 1_764_400_200,
          evidence_details: { due_by: 1_765_000_000 },
        },
      },
    });
    expect(res1.status).toBe(200);
    expect(state.orderRow.disputeStatus).toBe('needs_response');
    expect(state.orderRow.radarSnapshot?.dispute?.id).toBe('dp_123');

    const res2 = await postWebhook({
      id: 'evt_dp_2',
      type: 'charge.dispute.closed',
      data: {
        object: {
          id: 'dp_123',
          payment_intent: 'pi_test_100',
          reason: 'fraudulent',
          status: 'won',
          amount: 1400,
          currency: 'usd',
          created: 1_764_400_200,
          evidence_details: { due_by: 1_765_000_000 },
        },
      },
    });
    expect(res2.status).toBe(200);
    expect(state.orderRow.disputeStatus).toBe('won');
  });

  it('records payment_intent.payment_failed risk telemetry while keeping pending order retryable', async () => {
    state.orderRow = makeOrder({ status: 'pending', paidAt: null });
    state.chargesRetrieveMock.mockResolvedValue({
      id: 'ch_fail_1',
      outcome: {
        type: 'blocked',
        reason: 'highest_risk_level',
        risk_level: 'highest',
        risk_score: 96,
      },
    });

    const res = await postWebhook({
      id: 'evt_pi_fail',
      type: 'payment_intent.payment_failed',
      data: {
        object: {
          id: 'pi_test_100',
          metadata: { order_id: state.orderRow.id },
          last_payment_error: {
            code: 'card_declined',
            decline_code: 'fraudulent',
            message: 'Your card was declined.',
            charge: 'ch_fail_1',
          },
        },
      },
    });

    expect(res.status).toBe(200);
    expect(state.orderRow.status).toBe('pending');
    expect(state.orderRow.radarRiskLevel).toBe('highest');
    expect(state.orderRow.radarRiskScore).toBe(96);
    expect(state.orderRow.radarSnapshot?.lastFailure?.declineCode).toBe('fraudulent');
  });
});
