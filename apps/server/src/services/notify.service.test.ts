import { beforeEach, describe, expect, it, vi } from 'vitest';
import { merchants, notifyLogs, orders } from '../db/schema.js';

const state = vi.hoisted(() => ({
  orderRow: null as any,
  claimReturnsRow: true,
  safeOutboundMock: vi.fn<(...args: any[]) => Promise<{ status: number; bodyText: string }>>(),
}));

vi.mock('../lib/crypto.js', () => ({
  decryptSecret: (val: string) => val,
}));

vi.mock('../lib/url-security.js', () => ({
  safeOutboundRequest: (...args: any[]) => state.safeOutboundMock(...args),
}));

vi.mock('./settings.service.js', () => ({
  getSiteSettings: async () => ({
    publicUrl: 'https://pay.example.com',
  }),
}));

vi.mock('../db/index.js', () => ({
  getDb: () => ({
    select: () => ({
      from: (table: unknown) => ({
        where: async () => {
          if (table === orders) return state.orderRow ? [state.orderRow] : [];
          if (table === merchants) {
            return [
              {
                id: '00000000-0000-0000-0000-000000000001',
                pid: '1001',
                md5Key: '0123456789abcdef0123456789abcdef',
                platformPrivateKeyEnc: 'priv',
                allowedDomains: null,
              },
            ];
          }
          return [];
        },
      }),
    }),
    update: (table: unknown) => ({
      set: (patch: Record<string, unknown>) => ({
        where: () => {
          const updated =
            table === orders && state.claimReturnsRow && state.orderRow
              ? (state.orderRow = { ...state.orderRow, ...patch })
              : null;
          return {
            returning: async () => (updated ? [updated] : []),
            then: (resolve: (rows: unknown[]) => void) => resolve(updated ? [updated] : []),
          };
        },
      }),
    }),
    insert: (table: unknown) => ({
      values: async () => (table === notifyLogs ? [] : []),
    }),
  }),
}));

import { buildMerchantReturnUrl, dispatchMerchantNotify } from './notify.service.js';

function makeOrder(overrides: Partial<typeof orders.$inferSelect> = {}) {
  return {
    id: '00000000-0000-0000-0000-000000000300',
    tradeNo: 'SE202611290300',
    outTradeNo: 'OUT300',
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
    originalAmountMinor: 1000,
    originalCurrency: 'cny',
    settlementCurrency: 'usd',
    exchangeRate: '0.14',
    convertedAmountMinor: 140,
    buyerFeeMinor: 0,
    merchantFeeMinor: 0,
    feeRuleSnapshot: {},
    payableAmountMinor: 140,
    stripeSessionId: 'cs_300',
    stripeClientSecretEnc: 'enc',
    stripePaymentIntentId: 'pi_300',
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
  } as typeof orders.$inferSelect;
}

describe('notify.service XSS and atomic claim protection', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    state.claimReturnsRow = true;
    state.orderRow = makeOrder();
    state.safeOutboundMock.mockResolvedValue({ status: 200, bodyText: 'success' });
  });

  it('returns null from buildMerchantReturnUrl if returnUrl uses javascript: or non-http scheme', () => {
    const merchant = {
      pid: '1001',
      md5Key: '0123456789abcdef0123456789abcdef',
      platformPrivateKeyEnc: 'priv',
    } as typeof merchants.$inferSelect;

    expect(
      buildMerchantReturnUrl(makeOrder({ returnUrl: "javascript:document.title='pwned'//" }), merchant),
    ).toBeNull();
    expect(buildMerchantReturnUrl(makeOrder({ returnUrl: 'data:text/html,hi' }), merchant)).toBeNull();

    const safe = buildMerchantReturnUrl(makeOrder({ returnUrl: 'https://shop.example.com/return' }), merchant);
    expect(safe).toMatch(/^https:\/\/shop\.example\.com\/return\?/);
    expect(safe).toContain('trade_status=TRADE_SUCCESS');
  });

  it('skips duplicate dispatch when order notify lease is already claimed', async () => {
    state.claimReturnsRow = false;

    const res = await dispatchMerchantNotify(state.orderRow.id);
    expect(res.skipped).toBe(true);
    expect(res.succeeded).toBe(false);
    expect(state.safeOutboundMock).not.toHaveBeenCalled();
  });

  it('marks notifyStatus as success on valid outbound response', async () => {
    const res = await dispatchMerchantNotify(state.orderRow.id);
    expect(res.succeeded).toBe(true);
    expect(state.orderRow.notifyStatus).toBe('success');
    expect(state.orderRow.notifyAttempts).toBe(1);
    expect(state.safeOutboundMock).toHaveBeenCalledTimes(1);
  });
});
