import { beforeEach, describe, expect, it, vi } from 'vitest';
import { orders, refunds } from '../db/schema.js';

const state = vi.hoisted(() => ({
  orderRow: null as any,
  refundRows: [] as any[],
  stripeRefundCreateMock: vi.fn<(params: any, opts?: any) => Promise<any>>(),
  quotaUpdateSucceeds: true,
}));

vi.mock('../lib/crypto.js', () => ({
  generateTradeNo: (prefix: string) => `${prefix}202611290001`,
}));

vi.mock('../lib/stripe-client.js', () => ({
  getActiveStripeContext: async () => ({
    stripe: {
      refunds: {
        create: state.stripeRefundCreateMock,
      },
    },
  }),
}));

vi.mock('../db/index.js', () => ({
  getDb: () => ({
    select: () => ({
      from: (table: unknown) => ({
        where: async () => {
          if (table === orders) return state.orderRow ? [state.orderRow] : [];
          if (table === refunds) return state.refundRows;
          return [];
        },
      }),
    }),
    update: (table: unknown) => ({
      set: (patch: Record<string, unknown>) => ({
        where: () => {
          if (table === orders) {
            if (state.quotaUpdateSucceeds && state.orderRow) {
              if (typeof patch.refundedAmountMinor === 'number') {
                state.orderRow.refundedAmountMinor = patch.refundedAmountMinor;
              }
              return {
                returning: async () => [state.orderRow],
              };
            }
            return {
              returning: async () => [],
            };
          }
          if (table === refunds && state.refundRows[0]) {
            state.refundRows[0] = { ...state.refundRows[0], ...patch };
            return {
              returning: async () => [state.refundRows[0]],
            };
          }
          return {
            returning: async () => [],
          };
        },
      }),
    }),
    insert: (table: unknown) => ({
      values: (vals: Record<string, unknown>) => ({
        returning: async () => {
          if (table === refunds) {
            const row = { id: 'rf-row-1', createdAt: new Date(), ...vals };
            state.refundRows.push(row);
            return [row];
          }
          return [vals];
        },
      }),
    }),
    delete: (table: unknown) => ({
      where: async () => {
        if (table === refunds) {
          state.refundRows = [];
        }
        return [];
      },
    }),
  }),
}));

import { createOrderRefund } from './refund.service.js';

function makePaidOrder(overrides: Partial<typeof orders.$inferSelect> = {}) {
  return {
    id: '00000000-0000-0000-0000-000000000200',
    tradeNo: 'SE202611290200',
    outTradeNo: 'OUT200',
    merchantId: '00000000-0000-0000-0000-000000000001',
    protocol: 'v1',
    epayType: 'card',
    selectedMethodKey: 'card',
    name: 'Test Item',
    customerEmail: '',
    param: '',
    notifyUrl: 'https://shop.example.com/notify',
    returnUrl: 'https://shop.example.com/return',
    clientIp: '127.0.0.1',
    originalAmountMinor: 10000, // 100.00 CNY
    originalCurrency: 'cny',
    settlementCurrency: 'usd',
    exchangeRate: '0.14',
    convertedAmountMinor: 1400, // 14.00 USD
    buyerFeeMinor: 0,
    merchantFeeMinor: 0,
    feeRuleSnapshot: {},
    payableAmountMinor: 1400,
    stripeSessionId: 'cs_test_200',
    stripeClientSecretEnc: 'enc',
    stripePaymentIntentId: 'pi_test_200',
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
    notifyStatus: 'success',
    notifyAttempts: 1,
    nextNotifyAt: null,
    createdAt: new Date(),
    updatedAt: new Date(),
    ...overrides,
  };
}

describe('refund.service currency conversion and idempotency', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    state.refundRows = [];
    state.quotaUpdateSucceeds = true;
    state.orderRow = makePaidOrder();
    state.stripeRefundCreateMock.mockResolvedValue({
      id: 're_test_1',
      status: 'succeeded',
    });
  });

  it('converts original currency refund amount (CNY -> USD) proportionally instead of treating it as USD', async () => {
    const res = await createOrderRefund({
      orderId: state.orderRow.id,
      amountMajor: 10, // 10 CNY out of 100 CNY => 1.40 USD (140 cents)
      amountCurrency: 'original',
      outRefundNo: 'RF_ORIG_1',
    });

    expect(state.stripeRefundCreateMock).toHaveBeenCalledWith(
      expect.objectContaining({
        payment_intent: 'pi_test_200',
        amount: 140,
      }),
      { idempotencyKey: `refund:${state.orderRow.id}:RF_ORIG_1` },
    );
    expect(res.amountMinor).toBe(140);
    expect(res.originalAmountMinor).toBe(1000);
    expect(res.originalCurrency).toBe('cny');
  });

  it('rejects original-currency refund exceeding original order amount', async () => {
    await expect(
      createOrderRefund({
        orderId: state.orderRow.id,
        amountMajor: 150,
        amountCurrency: 'original',
      }),
    ).rejects.toThrow(/原订单金额上限/);
    expect(state.stripeRefundCreateMock).not.toHaveBeenCalled();
  });

  it('returns existing refund for duplicate outRefundNo without calling Stripe again', async () => {
    state.refundRows = [
      {
        id: 'rf-existing',
        orderId: state.orderRow.id,
        refundNo: 'RF202611290000',
        outRefundNo: 'DUP_RF_1',
        stripeRefundId: 're_existing',
        amountMinor: 140,
        currency: 'usd',
        includeFee: false,
        reason: 'requested_by_customer',
        status: 'succeeded',
        createdAt: new Date(),
      },
    ];

    const res = await createOrderRefund({
      orderId: state.orderRow.id,
      amountMajor: 10,
      amountCurrency: 'original',
      outRefundNo: 'DUP_RF_1',
    });

    expect(res.refundNo).toBe('RF202611290000');
    expect(state.stripeRefundCreateMock).not.toHaveBeenCalled();
  });

  it('rejects when atomic quota reservation fails under concurrent refund', async () => {
    state.quotaUpdateSucceeds = false;

    await expect(
      createOrderRefund({
        orderId: state.orderRow.id,
        amountMajor: 5,
        amountCurrency: 'settlement',
      }),
    ).rejects.toThrow(/并发退款|可退余额/);
    expect(state.stripeRefundCreateMock).not.toHaveBeenCalled();
  });

  it('cleans up pending refund row when Stripe refund creation fails', async () => {
    state.stripeRefundCreateMock.mockRejectedValueOnce(new Error('Stripe error'));

    await expect(
      createOrderRefund({
        orderId: state.orderRow.id,
        amountMajor: 5,
        amountCurrency: 'settlement',
        outRefundNo: 'FAIL_RF_1',
      }),
    ).rejects.toThrow('Stripe error');
    expect(state.refundRows).toHaveLength(0);
  });
});
