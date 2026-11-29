import { beforeEach, describe, expect, it, vi } from 'vitest';
import { feeRules, merchants, orders, paymentChannelMappings } from '../db/schema.js';

const state = vi.hoisted(() => ({
  orderRow: null as any,
  merchantRow: { pid: '1001', name: 'Test Merchant' } as any,
  channelRows: [
    {
      id: 'ch-card',
      epayType: 'card',
      displayName: '银行卡',
      icon: 'i-lucide-credit-card',
      enabled: true,
      sortOrder: 10,
      stripePaymentMethodKey: 'card',
      stripePmcId: null,
      excludedMethods: [],
    },
    {
      id: 'ch-alipay',
      epayType: 'alipay',
      displayName: '支付宝',
      icon: 'i-lucide-wallet',
      enabled: true,
      sortOrder: 20,
      stripePaymentMethodKey: 'alipay',
      stripePmcId: null,
      excludedMethods: [],
    },
  ] as any[],
  feeRuleRows: [] as any[],
  updateHistory: [] as Array<Record<string, unknown>>,
  expireMock: vi.fn<(id: string) => Promise<unknown>>(),
  retrieveMock: vi.fn<(id: string) => Promise<unknown>>(),
  createSessionMock: vi.fn<(params: Record<string, unknown>) => Promise<unknown>>(),
  paymentIntentsRetrieveMock: vi.fn<(id: string, opts?: unknown) => Promise<unknown>>(),
  dispatchNotifyMock: vi.fn<(orderId: string) => Promise<unknown>>(),
  stripeSettingsOverride: {} as Record<string, unknown>,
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
            orderBy: async () => state.feeRuleRows,
          };
        }
        if (table === paymentChannelMappings) {
          return {
            orderBy: async () => state.channelRows,
            then: (resolve: (rows: unknown[]) => void) => resolve(state.channelRows),
          };
        }
        if (table === merchants) {
          return {
            where: async () => (state.merchantRow ? [state.merchantRow] : []),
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
      customerCreation: 'if_required',
      nameCollectionEnabled: false,
      phoneNumberCollectionEnabled: false,
      cardRequestThreeDSecure: 'automatic',
      cardFundingTypesBlocked: [],
      cardBrandsBlocked: [],
      holdNotifyOnRadarReview: false,
      autoRefundOnEarlyFraudWarning: false,
      ...state.stripeSettingsOverride,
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
  dispatchMerchantNotify: (orderId: string) => state.dispatchNotifyMock(orderId),
}));

import {
  createOrReuseOrder,
  ensureStripeCheckoutSession,
  markOrderPaidFromStripeSession,
} from './order.service.js';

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
    radarRiskLevel: null,
    radarRiskScore: null,
    radarReviewStatus: null,
    radarEarlyFraudWarning: false,
    disputeStatus: null,
    radarSnapshot: {},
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
    state.feeRuleRows = [];
    state.stripeSettingsOverride = {};
    state.dispatchNotifyMock.mockResolvedValue({ succeeded: true, responseBody: 'success' });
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

describe('Radar risk-factor collection and charge outcome extraction', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    state.updateHistory = [];
    state.feeRuleRows = [];
    state.stripeSettingsOverride = {};
    state.dispatchNotifyMock.mockResolvedValue({ succeeded: true, responseBody: 'success' });
    state.orderRow = makePendingOrder({
      stripeSessionId: null,
      stripeClientSecretEnc: null,
      clientIp: '203.0.113.42',
      customerEmail: 'buyer@example.com',
    });
    state.createSessionMock.mockResolvedValue({
      id: 'cs_test_radar',
      client_secret: 'cs_test_radar_secret',
    });
  });

  it('passes customer_creation, name/phone collection, 3DS, card restrictions, and Radar metadata', async () => {
    state.stripeSettingsOverride = {
      customerCreation: 'always',
      nameCollectionEnabled: true,
      phoneNumberCollectionEnabled: true,
      cardRequestThreeDSecure: 'challenge',
      cardFundingTypesBlocked: ['prepaid'],
      cardBrandsBlocked: ['american_express'],
    };

    await ensureStripeCheckoutSession(state.orderRow.id);

    expect(state.createSessionMock).toHaveBeenCalledWith(
      expect.objectContaining({
        customer_creation: 'always',
        name_collection: { individual: { enabled: true } },
        phone_number_collection: { enabled: true },
        payment_method_options: {
          card: {
            request_three_d_secure: 'challenge',
            restrictions: {
              brands_blocked: ['american_express'],
              funding_types_blocked: ['prepaid'],
            },
          },
        },
        payment_intent_data: expect.objectContaining({
          metadata: expect.objectContaining({
            merchant_pid: '1001',
            merchant_name: 'Test Merchant',
            client_ip: '203.0.113.42',
          }),
        }),
      }),
    );
  });

  it('omits payment_method_options.card when card payment method is excluded', async () => {
    state.stripeSettingsOverride = {
      excludedPaymentMethodTypes: ['card'],
      cardRequestThreeDSecure: 'challenge',
      cardFundingTypesBlocked: ['prepaid'],
    };

    await ensureStripeCheckoutSession(state.orderRow.id);

    const payload = state.createSessionMock.mock.calls[0]?.[0] as Record<string, unknown>;
    expect(payload.payment_method_options).toBeUndefined();
  });

  it('extracts Radar risk score, 3DS, card checks, and holds notify on open review when enabled', async () => {
    state.stripeSettingsOverride = {
      holdNotifyOnRadarReview: true,
    };
    state.paymentIntentsRetrieveMock.mockResolvedValue({
      id: 'pi_test_123',
      payment_method: { type: 'card' },
      latest_charge: {
        id: 'ch_test_123',
        outcome: {
          type: 'manual_review',
          reason: 'elevated_risk_level',
          risk_level: 'elevated',
          risk_score: 72,
          network_status: 'approved_by_network',
          seller_message: 'Stripe Radar placed this payment in review.',
        },
        review: {
          id: 'prv_test_123',
          open: true,
          opened_reason: 'rule',
          closed_reason: null,
          created: 1_764_400_000,
          reason: 'rule',
        },
        payment_method_details: {
          card: {
            brand: 'visa',
            last4: '4242',
            funding: 'credit',
            country: 'US',
            checks: {
              cvc_check: 'pass',
              address_line1_check: 'pass',
              address_postal_code_check: 'pass',
            },
            three_d_secure: {
              result: 'authenticated',
              authentication_flow: 'challenge',
              version: '2.2.0',
              electronic_commerce_indicator: '05',
            },
          },
        },
      },
    });

    const paid = await markOrderPaidFromStripeSession({
      id: 'cs_test_123',
      payment_status: 'paid',
      payment_intent: 'pi_test_123',
      currency: 'usd',
      amount_total: 1400,
      metadata: { order_id: state.orderRow.id },
    } as any);

    expect(paid).toBe(true);
    expect(state.orderRow.status).toBe('paid');
    expect(state.orderRow.notifyStatus).toBe('held');
    expect(state.orderRow.nextNotifyAt).toBeNull();
    expect(state.orderRow.radarRiskLevel).toBe('elevated');
    expect(state.orderRow.radarRiskScore).toBe(72);
    expect(state.orderRow.radarReviewStatus).toBe('open');
    expect(state.orderRow.radarSnapshot?.card?.threeDSecure?.eci).toBe('05');
    expect(state.dispatchNotifyMock).not.toHaveBeenCalled();
  });

  it('gracefully falls back when restricted key cannot expand latest_charge', async () => {
    state.paymentIntentsRetrieveMock
      .mockRejectedValueOnce(new Error('Permission denied on charges'))
      .mockResolvedValueOnce({
        id: 'pi_test_fallback',
        payment_method: { type: 'card' },
      });

    const paid = await markOrderPaidFromStripeSession({
      id: 'cs_test_123',
      payment_status: 'paid',
      payment_intent: 'pi_test_fallback',
      currency: 'usd',
      amount_total: 1400,
      metadata: { order_id: state.orderRow.id },
    } as any);

    expect(paid).toBe(true);
    expect(state.orderRow.status).toBe('paid');
    expect(state.orderRow.notifyStatus).toBe('pending');
    expect(state.dispatchNotifyMock).toHaveBeenCalledWith(state.orderRow.id);
  });

  it('rejects javascript: return_url and private notify_url when creating an order', async () => {
    state.orderRow = null;
    await expect(
      createOrReuseOrder({
        merchant: testMerchant,
        protocol: 'v1',
        outTradeNo: 'XSS1',
        name: 'Test',
        money: 10,
        epayType: 'card',
        notifyUrl: 'https://shop.example.com/notify',
        returnUrl: "javascript:document.title='pwned'//",
      }),
    ).rejects.toThrow(/return_url/);

    await expect(
      createOrReuseOrder({
        merchant: testMerchant,
        protocol: 'v1',
        outTradeNo: 'SSRF1',
        name: 'Test',
        money: 10,
        epayType: 'card',
        notifyUrl: 'http://169.254.169.254/latest/meta-data',
        returnUrl: 'https://shop.example.com/return',
      }),
    ).rejects.toThrow(/notify_url/);
  });

  it('rejects unknown/disabled selectedMethodKey and enforces locked channel', async () => {
    await expect(
      ensureStripeCheckoutSession(state.orderRow.id, { selectedMethodKey: 'non_existent_method' }),
    ).rejects.toThrow(/不支持或已禁用/);

    state.orderRow = makePendingOrder({ epayType: 'alipay', selectedMethodKey: 'alipay' });
    await expect(
      ensureStripeCheckoutSession(state.orderRow.id, { selectedMethodKey: 'card' }),
    ).rejects.toThrow(/已指定支付方式/);
  });

  it('rejects livemode mismatch and underpayment during settlement', async () => {
    const wrongMode = await markOrderPaidFromStripeSession({
      id: 'cs_test_123',
      livemode: true,
      payment_status: 'paid',
      payment_intent: 'pi_test_1',
      currency: 'usd',
      amount_total: 1400,
      metadata: { order_id: state.orderRow.id },
    } as any);
    expect(wrongMode).toBe(false);
    expect(state.orderRow.status).toBe('pending');

    const underpaid = await markOrderPaidFromStripeSession({
      id: 'cs_test_123',
      livemode: false,
      payment_status: 'paid',
      payment_intent: 'pi_test_2',
      currency: 'usd',
      amount_total: 100,
      metadata: { order_id: state.orderRow.id },
    } as any);
    expect(underpaid).toBe(false);
    expect(state.orderRow.status).toBe('pending');
  });
});
