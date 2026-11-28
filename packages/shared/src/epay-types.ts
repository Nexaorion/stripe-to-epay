export type OrderStatus =
  | 'pending'
  | 'paid'
  | 'failed'
  | 'expired'
  | 'refunded'
  | 'partial_refunded';

export type NotifyStatus = 'pending' | 'success' | 'failed';
export type EpayProtocol = 'v1' | 'v2';
export type ExchangeRateMode = 'passthrough' | 'fixed' | 'auto';
export type StripeMode = 'test' | 'live';
export type StripeAppearanceTheme = 'stripe' | 'night' | 'flat';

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
};
