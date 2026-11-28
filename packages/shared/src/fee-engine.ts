import { formatMoneyFixed, fromMinorUnits, getCurrencyDecimals, toMinorUnits } from './currency.js';

export type FeeComparisonOp = 'all' | 'lt' | 'lte' | 'gt' | 'gte' | 'eq' | 'between';
export type FeeBearer = 'buyer' | 'merchant';

export interface FeeRuleInput {
  id: string;
  name: string;
  enabled: boolean;
  priority: number;
  scopeMerchantId?: string | null;
  scopePaymentMethod?: string | null;
  conditionOperator: FeeComparisonOp;
  conditionAmount?: number | null;
  conditionAmountMax?: number | null;
  percentRate?: number | null;
  fixedAmount?: number | null;
  minFee?: number | null;
  maxFee?: number | null;
  bearer: FeeBearer;
  lineItemLabel?: string | null;
  stackable: boolean;
}

export interface MatchedFeeRule {
  ruleId: string;
  ruleName: string;
  bearer: FeeBearer;
  feeMinor: number;
  feeAmount: number;
  formulaText: string;
  lineItemLabel: string;
}

export interface FeeCalculationInput {
  amount: number;
  currency: string;
  merchantId?: string | null;
  paymentMethod?: string | null;
  rules: FeeRuleInput[];
}

export interface FeeCalculationResult {
  currency: string;
  originalMinor: number;
  originalAmount: number;
  buyerFeeMinor: number;
  buyerFeeAmount: number;
  merchantFeeMinor: number;
  merchantFeeAmount: number;
  totalPayableMinor: number;
  totalPayableAmount: number;
  matchedRules: MatchedFeeRule[];
}

export function matchesFeeCondition(amount: number, rule: FeeRuleInput, currency: string): boolean {
  if (rule.conditionOperator === 'all') return true;
  if (rule.conditionAmount == null) return false;

  // Compare in minor integer units to eliminate floating-point drift at boundary thresholds.
  const amt = toMinorUnits(amount, currency);
  const threshold = toMinorUnits(rule.conditionAmount, currency);

  switch (rule.conditionOperator) {
    case 'lt':
      return amt < threshold;
    case 'lte':
      return amt <= threshold;
    case 'gt':
      return amt > threshold;
    case 'gte':
      return amt >= threshold;
    case 'eq':
      return amt === threshold;
    case 'between': {
      if (rule.conditionAmountMax == null) return false;
      const maxThreshold = toMinorUnits(rule.conditionAmountMax, currency);
      return amt >= threshold && amt <= maxThreshold;
    }
    default:
      return false;
  }
}

export function formatRuleCondition(rule: Pick<FeeRuleInput, 'conditionOperator' | 'conditionAmount' | 'conditionAmountMax'>): string {
  switch (rule.conditionOperator) {
    case 'all':
      return '所有订单';
    case 'lt':
      return `金额 < ${rule.conditionAmount ?? 0}`;
    case 'lte':
      return `金额 ≤ ${rule.conditionAmount ?? 0}`;
    case 'gt':
      return `金额 > ${rule.conditionAmount ?? 0}`;
    case 'gte':
      return `金额 ≥ ${rule.conditionAmount ?? 0}`;
    case 'eq':
      return `金额 = ${rule.conditionAmount ?? 0}`;
    case 'between':
      return `金额 ${rule.conditionAmount ?? 0} ~ ${rule.conditionAmountMax ?? 0}`;
  }
}

export function formatRuleFormula(
  rule: Pick<FeeRuleInput, 'percentRate' | 'fixedAmount'>,
  currency = 'cny',
): string {
  const parts: string[] = [];
  if (rule.percentRate != null && rule.percentRate > 0) {
    parts.push(`${Number(rule.percentRate)}%`);
  }
  if (rule.fixedAmount != null && rule.fixedAmount > 0) {
    parts.push(`${formatMoneyFixed(rule.fixedAmount, currency)} ${currency.toUpperCase()}`);
  }
  return parts.length > 0 ? parts.join(' + ') : '0';
}

function computeSingleRuleFeeMinor(amountMinor: number, rule: FeeRuleInput, currency: string): number {
  let feeMinor = 0;

  if (rule.percentRate != null && rule.percentRate > 0) {
    feeMinor += Math.round((amountMinor * rule.percentRate) / 100);
  }
  if (rule.fixedAmount != null && rule.fixedAmount > 0) {
    feeMinor += toMinorUnits(rule.fixedAmount, currency);
  }

  if (rule.minFee != null && rule.minFee > 0) {
    const minMinor = toMinorUnits(rule.minFee, currency);
    if (feeMinor < minMinor) feeMinor = minMinor;
  }
  if (rule.maxFee != null && rule.maxFee > 0) {
    const maxMinor = toMinorUnits(rule.maxFee, currency);
    if (feeMinor > maxMinor) feeMinor = maxMinor;
  }

  return Math.max(0, feeMinor);
}

export function calculateFees(input: FeeCalculationInput): FeeCalculationResult {
  const currency = input.currency.toLowerCase();
  const originalMinor = Math.max(0, toMinorUnits(input.amount, currency));

  const sortedRules = [...input.rules]
    .filter((r) => r.enabled)
    .filter((r) => !r.scopeMerchantId || r.scopeMerchantId === input.merchantId)
    .filter((r) => !r.scopePaymentMethod || r.scopePaymentMethod === input.paymentMethod)
    .sort((a, b) => a.priority - b.priority);

  let buyerFeeMinor = 0;
  let merchantFeeMinor = 0;
  const matchedRules: MatchedFeeRule[] = [];

  for (const rule of sortedRules) {
    if (!matchesFeeCondition(input.amount, rule, currency)) continue;

    const feeMinor = computeSingleRuleFeeMinor(originalMinor, rule, currency);
    if (feeMinor > 0) {
      if (rule.bearer === 'buyer') {
        buyerFeeMinor += feeMinor;
      } else {
        merchantFeeMinor += feeMinor;
      }
      matchedRules.push({
        ruleId: rule.id,
        ruleName: rule.name,
        bearer: rule.bearer,
        feeMinor,
        feeAmount: fromMinorUnits(feeMinor, currency),
        formulaText: formatRuleFormula(rule, currency),
        lineItemLabel: rule.lineItemLabel?.trim() || '交易手续费',
      });
    }

    if (!rule.stackable) break;
  }

  const totalPayableMinor = originalMinor + buyerFeeMinor;
  const decimals = getCurrencyDecimals(currency);
  const round = (v: number) => Number(v.toFixed(decimals));

  return {
    currency,
    originalMinor,
    originalAmount: round(fromMinorUnits(originalMinor, currency)),
    buyerFeeMinor,
    buyerFeeAmount: round(fromMinorUnits(buyerFeeMinor, currency)),
    merchantFeeMinor,
    merchantFeeAmount: round(fromMinorUnits(merchantFeeMinor, currency)),
    totalPayableMinor,
    totalPayableAmount: round(fromMinorUnits(totalPayableMinor, currency)),
    matchedRules,
  };
}
