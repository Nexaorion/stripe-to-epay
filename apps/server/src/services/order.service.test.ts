import { beforeEach, describe, expect, it, vi } from 'vitest';
import { feeRules, merchants, orders, paymentChannelMappings } from '../db/schema.js';

const state = vi.hoisted(() => ({
  orderRow: null as any,
  updateHistory: [] as Array<Record<string, unknown>>,
  expireMock: vi.fn<(id: string) => Promise<unknown>>(),
  retrieveMock: vi.fn<(id: string) => Promise<unknown>>(),
  createSessionMock: vi.fn<(params: Record<string, unknown>) => Promise<unknown>>(),
  paymentIntentsRetrieveMock: vi.fn<(id: string, opts?: unknown) => Promise<unknown>>(),
}));

vi.mock('../lib/crypto.js', () => ({
  encryptSecret: (plain: string) => `enc:${plain}`,
  decryptSecret: (cipher: string) => cipher.replace(/^enc:/, ''),
  generateTradeNo: (prefix: string) => `${prefix}202611290099`,
  randomLetters: () => 'abcdefgh',
}));

vi.mock('../db/index.js', () => ({
  getDb: () => ({
    select: () => ({
      from: (table: unknown) => {
        if (table === orders) {
          return {
            where: async () => (state.orderRow ? [state.orderRow] : []),
          };
        }
        if (table === feeRules) {
          return {
            orderBy: async () => [],
          };
        }
        if (table === paymentChannelMappings) {
          return {
            orderBy: async () => [],
            then: (resolve: (rows: unknown[]) => void) => resolve([]),
          };
        }
        return {
          where: async () => [],
        };
      },
    }),
    update: (table: unknown) => {
      if (table !== orders) {
        return { set: () => ({ where: async () => [] }) };
      }
      return {
        set: (patch: Record<string, unknown>) => {
          state.updateHistory.push(patch);
          state.orderRow = { ...state.orderRow, ...patch };
          return {
            where: () => ({
              returning: async () => [state.orderRow],
              then: (resolve: (rows: unknown[]) => void) => resolve([state.orderRow]),
            }),
          };
        },
      };
    },
  }),
}));

vi.mock('../lib/stripe-client.js', () => ({
  getActiveStripeContext: async () => ({
    stripe: {
      checkout: {
        sessions: {
          expire: state.expireMock,
          retrieve: state.retrieveMock,
          create: state.createSessionMock,
        },
      },
      paymentIntents: {
        retrieve: state.paymentIntentsRetrieveMock,
      },
    },
    settings: {
      defaultPmcId: null,
      excludedPaymentMethodTypes: [],
      adaptivePricingEnabled: false,
      billingAddressCollection: 'auto',
      automaticTaxEnabled: false,
      statementDescriptorSuffix: null,
    },
    creds: {
      publishableKey: 'pk_test_123',
      secretKey: 'sk_test_123',
      webhookSecret: 'whsec_test_123',
      mode: 'test',
    },
  }),
}));

vi.mock('./settings.service.js', () => ({
  getSiteSettings: async () => ({
    siteName: 'Test Gateway',
    publicUrl: 'https://pay.example.com',
    orderExpireMinutes: 30,
    feeLineItemDefaultLabel: '手续费',
  }),
  getStripeSettings: async () => ({
    inputCurrency: 'cny',
    settlementCurrency: 'usd',
    exchangeRateMode: 'fixed',
    fixedExchangeRate: 0.14,
    rateMarkupPercent: 0,
  }),
}));

vi.mock('./notify.service.js', () => ({
  dispatchMerchantNotify: async () => ({ succeeded: true, responseBody: 'success' }),
}));

import { createOrReuseOrder, ensureStripeCheckoutSession } from './order.service.js';

const testMerchant = {
  id: '00000000-0000-0000-0000-000000000001',
  pid: '1001',
  name: 'Test Merchant',
  md5Key: 'secret_key_123',
  rsaPublicKey: null,
  platformPrivateKeyEnc: 'enc',
  platformPublicKey: 'pub',
  status: 'active',
  epayVersion: 'both',
  allowedDomains: null,
  remark: null,
  createdAt: new Date(),
  updatedAt: new Date(),
} satisfies typeof merchants.$inferSelect;

function makePendingOrder(overrides: Partial<typeof orders.$inferSelect> = {}) {
  return {
    id: '00000000-0000-0000-0000-000000000010',
    tradeNo: 'SE202611290001',
    outTradeNo: 'XB202611290001',
    merchantId: testMerchant.id,
    protocol: 'v1',
    epayType: 'stripe',
    selectedMethodKey: null,
    name: 'Pro Plan (年付)',
    customerEmail: '',
    param: '',
    notifyUrl: 'https://shop.example.com/notify',
    returnUrl: 'https://shop.example.com/return',
    clientIp: '127.0.0.1',
    originalAmountMinor: 10000,
    originalCurrency: 'cny',
    settlementCurrency: 'usd',
    exchangeRate: '0.14',
    convertedAmountMinor: 1400,
    buyerFeeMinor: 0,
    merchantFeeMinor: 0,
    feeRuleSnapshot: {},
    payableAmountMinor: 1400,
    stripeSessionId: 'cs_test_old',
    stripeClientSecretEnc: 'enc_old_secret',
    stripePaymentIntentId: null,
    stripePaymentMethodType: null,
    adaptiveCurrency: null,
    adaptiveAmountMinor: null,
    status: 'pending',
    refundedAmountMinor: 0,
    paidAt: null,
    expiresAt: new Date(Date.now() + 20 * 60_000),
    notifyStatus: 'pending',
    notifyAttempts: 0,
    nextNotifyAt: null,
    createdAt: new Date(),
    updatedAt: new Date(),
    ...overrides,
  };
}

describe('order session retirement on retry', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    state.updateHistory = [];
    state.orderRow = makePendingOrder();
    state.createSessionMock.mockResolvedValue({
      id: 'cs_test_new',
      client_secret: 'cs_test_new_secret_123',
    });
  });

  it('expires existing Checkout Session before clearing stripeSessionId when patching customerEmail', async () => {
    state.expireMock.mockResolvedValue({ id: 'cs_test_old', status: 'expired' });

    const result = await createOrReuseOrder({
      merchant: testMerchant,
      protocol: 'v1',
      outTradeNo: 'XB202611290001',
      name: 'Pro Plan (年付)',
      money: 100,
      epayType: 'stripe',
      notifyUrl: 'https://shop.example.com/notify',
      returnUrl: 'https://shop.example.com/return',
      customerEmail: 'alice@example.com',
    });

    expect(state.expireMock).toHaveBeenCalledTimes(1);
    expect(state.expireMock).toHaveBeenCalledWith('cs_test_old');
    expect(state.updateHistory[0]).toMatchObject({
      customerEmail: 'alice@example.com',
      stripeClientSecretEnc: null,
    });
    expect(state.updateHistory[0]).not.toHaveProperty('stripeSessionId');
    expect(state.updateHistory[1]).toMatchObject({
      stripeSessionId: null,
      stripeClientSecretEnc: null,
    });
    expect(result.customerEmail).toBe('alice@example.com');
    expect(result.stripeSessionId).toBeNull();
  });

  it('preserves stripeSessionId and blocks replacement session creation while expiration fails transiently', async () => {
    state.expireMock.mockRejectedValue(new Error('Stripe API unavailable'));
    state.retrieveMock.mockRejectedValue(new Error('Stripe API unavailable'));

    await expect(
      createOrReuseOrder({
        merchant: testMerchant,
        protocol: 'v1',
        outTradeNo: 'XB202611290001',
        name: 'Pro Plan (年付)',
        money: 100,
        epayType: 'stripe',
        notifyUrl: 'https://shop.example.com/notify',
        returnUrl: 'https://shop.example.com/return',
        customerEmail: 'alice@example.com',
      }),
    ).rejects.toThrow('Stripe API unavailable');

    expect(state.orderRow.customerEmail).toBe('alice@example.com');
    expect(state.orderRow.stripeSessionId).toBe('cs_test_old');
    expect(state.orderRow.stripeClientSecretEnc).toBeNull();

    // Cashier cannot create a replacement session until retirement succeeds.
    await expect(ensureStripeCheckoutSession(state.orderRow.id)).rejects.toThrow(
      'Stripe API unavailable',
    );
    expect(state.createSessionMock).not.toHaveBeenCalled();

    // Once Stripe recovers, retrying retirement clears the old session and allows creating the locked one.
    state.expireMock.mockResolvedValue({ id: 'cs_test_old', status: 'expired' });
    const sessionRes = await ensureStripeCheckoutSession(state.orderRow.id);

    expect(state.expireMock).toHaveBeenCalledTimes(3);
    expect(state.createSessionMock).toHaveBeenCalledTimes(1);
    expect(state.createSessionMock).toHaveBeenCalledWith(
      expect.objectContaining({
        customer_email: 'alice@example.com',
      }),
    );
    expect(sessionRes.order.stripeSessionId).toBe('cs_test_new');
    expect(sessionRes.recreated).toBe(true);
  });

  it('treats an already-expired Checkout Session as retired on retry', async () => {
    state.expireMock.mockRejectedValue(new Error('This Checkout Session is expired'));
    state.retrieveMock.mockResolvedValue({ id: 'cs_test_old', status: 'expired' });

    const result = await createOrReuseOrder({
      merchant: testMerchant,
      protocol: 'v1',
      outTradeNo: 'XB202611290001',
      name: 'Pro Plan (年付)',
      money: 100,
      epayType: 'stripe',
      notifyUrl: 'https://shop.example.com/notify',
      returnUrl: 'https://shop.example.com/return',
      customerEmail: 'alice@example.com',
    });

    expect(state.retrieveMock).toHaveBeenCalledWith('cs_test_old');
    expect(result.stripeSessionId).toBeNull();
  });

  it('marks order paid and rejects replacement if existing Checkout Session was already completed', async () => {
    state.expireMock.mockRejectedValue(new Error('Session already completed'));
    state.retrieveMock.mockResolvedValue({
      id: 'cs_test_old',
      status: 'complete',
      payment_status: 'paid',
      payment_intent: null,
      currency: 'usd',
      amount_total: 1400,
      metadata: { order_id: state.orderRow.id },
    });

    await expect(
      createOrReuseOrder({
        merchant: testMerchant,
        protocol: 'v1',
        outTradeNo: 'XB202611290001',
        name: 'Pro Plan (年付)',
        money: 100,
        epayType: 'stripe',
        notifyUrl: 'https://shop.example.com/notify',
        returnUrl: 'https://shop.example.com/return',
        customerEmail: 'alice@example.com',
      }),
    ).rejects.toThrow('该订单已在 Stripe 完成支付，请勿重复创建会话');

    expect(state.orderRow.status).toBe('paid');
    expect(state.createSessionMock).not.toHaveBeenCalled();
  });
});
