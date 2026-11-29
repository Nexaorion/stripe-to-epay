export type OrderStatus =
  | 'pending'
  | 'paid'
  | 'failed'
  | 'expired'
  | 'refunded'
  | 'partial_refunded';

export type NotifyStatus = 'pending' | 'success' | 'failed' | 'held';
export type EpayProtocol = 'v1' | 'v2';
export type ExchangeRateMode = 'passthrough' | 'fixed' | 'auto';
export type StripeMode = 'test' | 'live';
export type StripeAppearanceTheme = 'stripe' | 'night' | 'flat';
export type RadarRiskLevel = 'normal' | 'elevated' | 'highest' | 'not_assessed' | 'unknown';
export type StripeCustomerCreation = 'if_required' | 'always';
export type StripeCardThreeDSecure = 'automatic' | 'any' | 'challenge';
export type StripeCardFundingType = 'credit' | 'debit' | 'prepaid';
export type StripeCardBrandBlock =
  | 'visa'
  | 'mastercard'
  | 'american_express'
  | 'discover_global_network';

export interface OrderRadarSnapshot {
  outcome?: {
    type?: string | null;
    reason?: string | null;
    riskLevel?: string | null;
    riskScore?: number | null;
    networkStatus?: string | null;
    sellerMessage?: string | null;
    rule?: string | null;
  };
  card?: {
    brand?: string | null;
    last4?: string | null;
    funding?: string | null;
    country?: string | null;
    cvcCheck?: string | null;
    addressLine1Check?: string | null;
    addressPostalCodeCheck?: string | null;
    threeDSecure?: {
      result?: string | null;
      authenticationFlow?: string | null;
      version?: string | null;
      eci?: string | null;
    } | null;
  };
  review?: {
    id: string;
    open: boolean;
    reason?: string | null;
    closedReason?: string | null;
    openedAt?: string | null;
    closedAt?: string | null;
  };
  earlyFraudWarning?: {
    id: string;
    fraudType: string;
    actionable: boolean;
    createdAt: string;
    autoRefunded?: boolean;
  };
  dispute?: {
    id: string;
    reason: string;
    status: string;
    amountMinor: number;
    currency: string;
    evidenceDueBy?: string | null;
    createdAt: string;
  };
  lastFailure?: {
    declineCode?: string | null;
    networkDeclineCode?: string | null;
    message?: string | null;
    riskLevel?: string | null;
    riskScore?: number | null;
    at: string;
  };
}

export interface StripeMethodCatalogItem {
  key: string;
  label: string;
  icon: string;
  excludable: boolean;
}

// Wallet methods (apple_pay, google_pay, link) are controlled by PMC/wallets, not excluded_payment_method_types.
export const STRIPE_PAYMENT_METHOD_CATALOG: StripeMethodCatalogItem[] = [
  { key: 'card', label: '银行卡 (Visa / Mastercard / 银联)', icon: 'i-lucide-credit-card', excludable: true },
  { key: 'alipay', label: '支付宝 (Alipay)', icon: 'i-lucide-wallet', excludable: true },
  { key: 'wechat_pay', label: '微信支付 (WeChat Pay)', icon: 'i-lucide-message-circle', excludable: true },
  { key: 'link', label: 'Stripe Link', icon: 'i-lucide-link-2', excludable: false },
  { key: 'klarna', label: 'Klarna 先享后付', icon: 'i-lucide-calendar-clock', excludable: true },
  { key: 'affirm', label: 'Affirm 分期', icon: 'i-lucide-percent', excludable: true },
  { key: 'afterpay_clearpay', label: 'Afterpay / Clearpay', icon: 'i-lucide-clock', excludable: true },
  { key: 'sepa_debit', label: 'SEPA 银行借记', icon: 'i-lucide-landmark', excludable: true },
  { key: 'ideal', label: 'iDEAL', icon: 'i-lucide-building-2', excludable: true },
  { key: 'bancontact', label: 'Bancontact', icon: 'i-lucide-credit-card', excludable: true },
  { key: 'eps', label: 'EPS', icon: 'i-lucide-landmark', excludable: true },
  { key: 'grabpay', label: 'GrabPay', icon: 'i-lucide-smartphone', excludable: true },
  { key: 'paynow', label: 'PayNow', icon: 'i-lucide-qr-code', excludable: true },
  { key: 'cashapp', label: 'Cash App Pay', icon: 'i-lucide-dollar-sign', excludable: true },
  { key: 'amazon_pay', label: 'Amazon Pay', icon: 'i-lucide-shopping-bag', excludable: true },
  { key: 'us_bank_account', label: '美国银行账户 (ACH)', icon: 'i-lucide-landmark', excludable: true },
];

export const ORDER_STATUS_LABELS: Record<OrderStatus, string> = {
  pending: '待支付',
  paid: '已支付',
  failed: '支付失败',
  expired: '已过期',
  refunded: '已全额退款',
  partial_refunded: '部分退款',
};

export const NOTIFY_STATUS_LABELS: Record<NotifyStatus, string> = {
  pending: '待通知',
  success: '已通知',
  failed: '通知失败',
  held: '风控暂缓',
};

export const RADAR_RISK_LEVEL_LABELS: Record<RadarRiskLevel, string> = {
  normal: '正常',
  elevated: '中风险',
  highest: '高风险',
  not_assessed: '未评估',
  unknown: '未知',
};
