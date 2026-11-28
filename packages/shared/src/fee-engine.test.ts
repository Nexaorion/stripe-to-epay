import { describe, expect, it } from 'vitest';
import { calculateFees, type FeeRuleInput } from './fee-engine.js';

function makeRule(overrides: Partial<FeeRuleInput>): FeeRuleInput {
  return {
    id: 'r1',
    name: 'Test Rule',
    enabled: true,
    priority: 10,
    conditionOperator: 'all',
    bearer: 'buyer',
    stackable: false,
    ...overrides,
  };
}

describe('fee-engine', () => {
  it('calculates percent + fixed fee on all orders', () => {
    const res = calculateFees({
      amount: 100,
      currency: 'usd',
      rules: [makeRule({ percentRate: 2.9, fixedAmount: 0.3 })],
    });
    expect(res.buyerFeeAmount).toBe(3.2);
    expect(res.totalPayableAmount).toBe(103.2);
    expect(res.matchedRules).toHaveLength(1);
  });

  it('supports percent-only and fixed-only rules', () => {
    const percentOnly = calculateFees({
      amount: 200,
      currency: 'cny',
      rules: [makeRule({ percentRate: 3, fixedAmount: null })],
    });
    expect(percentOnly.buyerFeeAmount).toBe(6);

    const fixedOnly = calculateFees({
      amount: 20,
      currency: 'cny',
      rules: [makeRule({ percentRate: null, fixedAmount: 1.5 })],
    });
    expect(fixedOnly.buyerFeeAmount).toBe(1.5);
    expect(fixedOnly.totalPayableAmount).toBe(21.5);
  });

  it('evaluates lte/lt/gt/gte/eq/between threshold operators accurately', () => {
    const lteRule = makeRule({ conditionOperator: 'lte', conditionAmount: 50, fixedAmount: 2 });
    expect(calculateFees({ amount: 50, currency: 'cny', rules: [lteRule] }).buyerFeeAmount).toBe(2);
    expect(calculateFees({ amount: 50.01, currency: 'cny', rules: [lteRule] }).buyerFeeAmount).toBe(0);

    const betweenRule = makeRule({
      conditionOperator: 'between',
      conditionAmount: 10,
      conditionAmountMax: 30,
      fixedAmount: 1,
    });
    expect(calculateFees({ amount: 10, currency: 'usd', rules: [betweenRule] }).buyerFeeAmount).toBe(1);
    expect(calculateFees({ amount: 30, currency: 'usd', rules: [betweenRule] }).buyerFeeAmount).toBe(1);
    expect(calculateFees({ amount: 30.01, currency: 'usd', rules: [betweenRule] }).buyerFeeAmount).toBe(0);
  });

  it('supports stackable rules, priority ordering, min/max clamping, and merchant bearer', () => {
    const rules: FeeRuleInput[] = [
      makeRule({ id: 'base', priority: 1, percentRate: 2.5, stackable: true, bearer: 'buyer' }),
      makeRule({
        id: 'small',
        priority: 2,
        conditionOperator: 'lte',
        conditionAmount: 50,
        fixedAmount: 2,
        stackable: true,
        bearer: 'buyer',
      }),
      makeRule({
        id: 'platform',
        priority: 3,
        percentRate: 1,
        minFee: 0.5,
        maxFee: 5,
        bearer: 'merchant',
        stackable: false,
      }),
    ];

    const res = calculateFees({ amount: 40, currency: 'usd', rules });
    expect(res.buyerFeeAmount).toBe(3); // 40 * 2.5% = 1.00 + 2.00
    expect(res.merchantFeeAmount).toBe(0.5); // 40 * 1% = 0.40 -> clamped to minFee 0.50
    expect(res.totalPayableAmount).toBe(43);
    expect(res.matchedRules).toHaveLength(3);
  });

  it('handles zero-decimal currencies like JPY', () => {
    const res = calculateFees({
      amount: 1000,
      currency: 'jpy',
      rules: [makeRule({ percentRate: 3.6, fixedAmount: 40 })],
    });
    expect(res.buyerFeeMinor).toBe(76);
    expect(res.totalPayableAmount).toBe(1076);
  });
});
