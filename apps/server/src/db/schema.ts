import type { OrderRadarSnapshot } from '@stripe-to-epay/shared';
import { sql } from 'drizzle-orm';
import {
  boolean,
  index,
  integer,
  jsonb,
  numeric,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';

export const merchants = pgTable(
  'merchants',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    pid: text('pid').notNull(),
    name: text('name').notNull(),
    md5Key: text('md5_key').notNull(),
    rsaPublicKey: text('rsa_public_key'),
    platformPrivateKeyEnc: text('platform_private_key_enc').notNull(),
    platformPublicKey: text('platform_public_key').notNull(),
    status: text('status').notNull().default('active'),
    epayVersion: text('epay_version').notNull().default('both'),
    allowedDomains: text('allowed_domains'),
    remark: text('remark'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [uniqueIndex('merchants_pid_uidx').on(table.pid)],
);

export const orders = pgTable(
  'orders',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    tradeNo: text('trade_no').notNull(),
    outTradeNo: text('out_trade_no').notNull(),
    merchantId: uuid('merchant_id')
      .notNull()
      .references(() => merchants.id, { onDelete: 'restrict' }),
    protocol: text('protocol').notNull().default('v1'),
    epayType: text('epay_type').notNull().default(''),
    selectedMethodKey: text('selected_method_key'),
    name: text('name').notNull(),
    customerEmail: text('customer_email').notNull().default(''),
    param: text('param').notNull().default(''),
    notifyUrl: text('notify_url').notNull(),
    returnUrl: text('return_url').notNull().default(''),
    clientIp: text('client_ip').notNull().default(''),
    originalAmountMinor: integer('original_amount_minor').notNull(),
    originalCurrency: text('original_currency').notNull().default('cny'),
    settlementCurrency: text('settlement_currency').notNull().default('usd'),
    exchangeRate: text('exchange_rate').notNull().default('1'),
    convertedAmountMinor: integer('converted_amount_minor').notNull(),
    buyerFeeMinor: integer('buyer_fee_minor').notNull().default(0),
    merchantFeeMinor: integer('merchant_fee_minor').notNull().default(0),
    feeRuleSnapshot: jsonb('fee_rule_snapshot').$type<Record<string, unknown>>().default({}),
    payableAmountMinor: integer('payable_amount_minor').notNull(),
    stripeSessionId: text('stripe_session_id'),
    stripeClientSecretEnc: text('stripe_client_secret_enc'),
    stripePaymentIntentId: text('stripe_payment_intent_id'),
    stripePaymentMethodType: text('stripe_payment_method_type'),
    adaptiveCurrency: text('adaptive_currency'),
    adaptiveAmountMinor: integer('adaptive_amount_minor'),
    radarRiskLevel: text('radar_risk_level'),
    radarRiskScore: integer('radar_risk_score'),
    radarReviewStatus: text('radar_review_status'),
    radarEarlyFraudWarning: boolean('radar_early_fraud_warning').notNull().default(false),
    disputeStatus: text('dispute_status'),
    radarSnapshot: jsonb('radar_snapshot').$type<OrderRadarSnapshot>().notNull().default({}),
    status: text('status').notNull().default('pending'),
    refundedAmountMinor: integer('refunded_amount_minor').notNull().default(0),
    paidAt: timestamp('paid_at', { withTimezone: true }),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    notifyStatus: text('notify_status').notNull().default('pending'),
    notifyAttempts: integer('notify_attempts').notNull().default(0),
    nextNotifyAt: timestamp('next_notify_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('orders_trade_no_uidx').on(table.tradeNo),
    uniqueIndex('orders_merchant_out_trade_no_uidx').on(table.merchantId, table.outTradeNo),
    index('orders_status_created_idx').on(table.status, table.createdAt),
    index('orders_stripe_session_idx').on(table.stripeSessionId),
    index('orders_next_notify_idx').on(table.notifyStatus, table.nextNotifyAt),
    index('orders_radar_review_idx').on(
      table.radarReviewStatus,
      table.radarEarlyFraudWarning,
      table.disputeStatus,
    ),
  ],
);

export const refunds = pgTable(
  'refunds',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    orderId: uuid('order_id')
      .notNull()
      .references(() => orders.id, { onDelete: 'cascade' }),
    refundNo: text('refund_no').notNull(),
    outRefundNo: text('out_refund_no'),
    stripeRefundId: text('stripe_refund_id'),
    amountMinor: integer('amount_minor').notNull(),
    currency: text('currency').notNull(),
    includeFee: boolean('include_fee').notNull().default(false),
    reason: text('reason').notNull().default('requested_by_customer'),
    status: text('status').notNull().default('pending'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('refunds_refund_no_uidx').on(table.refundNo),
    uniqueIndex('refunds_order_out_refund_no_uidx')
      .on(table.orderId, table.outRefundNo)
      .where(sql`${table.outRefundNo} IS NOT NULL`),
    index('refunds_order_idx').on(table.orderId),
  ],
);

export const feeRules = pgTable(
  'fee_rules',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    name: text('name').notNull(),
    enabled: boolean('enabled').notNull().default(true),
    priority: integer('priority').notNull().default(100),
    scopeMerchantId: uuid('scope_merchant_id').references(() => merchants.id, {
      onDelete: 'set null',
    }),
    scopePaymentMethod: text('scope_payment_method'),
    conditionOperator: text('condition_operator').notNull().default('all'),
    conditionAmount: numeric('condition_amount', { precision: 18, scale: 4 }),
    conditionAmountMax: numeric('condition_amount_max', { precision: 18, scale: 4 }),
    percentRate: numeric('percent_rate', { precision: 10, scale: 4 }),
    fixedAmount: numeric('fixed_amount', { precision: 18, scale: 4 }),
    minFee: numeric('min_fee', { precision: 18, scale: 4 }),
    maxFee: numeric('max_fee', { precision: 18, scale: 4 }),
    bearer: text('bearer').notNull().default('buyer'),
    lineItemLabel: text('line_item_label').notNull().default('交易手续费'),
    stackable: boolean('stackable').notNull().default(false),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index('fee_rules_priority_idx').on(table.enabled, table.priority)],
);

export const paymentChannelMappings = pgTable(
  'payment_channel_mappings',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    epayType: text('epay_type').notNull(),
    displayName: text('display_name').notNull(),
    icon: text('icon').notNull().default('i-lucide-credit-card'),
    enabled: boolean('enabled').notNull().default(true),
    sortOrder: integer('sort_order').notNull().default(100),
    stripePaymentMethodKey: text('stripe_payment_method_key').notNull(),
    stripePmcId: text('stripe_pmc_id'),
    excludedMethods: jsonb('excluded_methods').$type<string[]>().notNull().default([]),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [uniqueIndex('channel_mappings_epay_type_uidx').on(table.epayType)],
);

export const systemSettings = pgTable('system_settings', {
  key: text('key').primaryKey(),
  valueJson: jsonb('value_json').$type<unknown>().notNull(),
  encrypted: boolean('encrypted').notNull().default(false),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
});

export const notifyLogs = pgTable(
  'notify_logs',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    orderId: uuid('order_id')
      .notNull()
      .references(() => orders.id, { onDelete: 'cascade' }),
    attempt: integer('attempt').notNull(),
    requestUrl: text('request_url').notNull(),
    requestMethod: text('request_method').notNull().default('GET'),
    requestBody: text('request_body').notNull().default(''),
    httpStatus: integer('http_status'),
    responseBody: text('response_body').notNull().default(''),
    durationMs: integer('duration_ms').notNull().default(0),
    succeeded: boolean('succeeded').notNull().default(false),
    errorMessage: text('error_message'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index('notify_logs_order_idx').on(table.orderId, table.createdAt)],
);

export const stripeWebhookEvents = pgTable(
  'stripe_webhook_events',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    stripeEventId: text('stripe_event_id').notNull(),
    eventType: text('event_type').notNull(),
    orderId: uuid('order_id').references(() => orders.id, { onDelete: 'set null' }),
    verified: boolean('verified').notNull().default(true),
    processed: boolean('processed').notNull().default(false),
    payload: jsonb('payload').$type<Record<string, unknown>>().notNull(),
    error: text('error'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [uniqueIndex('stripe_webhook_events_eid_uidx').on(table.stripeEventId)],
);

export const adminPasskeys = pgTable(
  'admin_passkeys',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    credentialId: text('credential_id').notNull(),
    publicKey: text('public_key').notNull(),
    counter: integer('counter').notNull().default(0),
    transports: jsonb('transports').$type<string[]>().notNull().default([]),
    deviceName: text('device_name').notNull().default('Passkey 设备'),
    lastUsedAt: timestamp('last_used_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [uniqueIndex('admin_passkeys_cred_uidx').on(table.credentialId)],
);

export const adminSessions = pgTable(
  'admin_sessions',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    tokenHash: text('token_hash').notNull(),
    authMethod: text('auth_method').notNull(),
    passkeyId: uuid('passkey_id').references(() => adminPasskeys.id, { onDelete: 'set null' }),
    ipAddress: text('ip_address').notNull().default(''),
    userAgent: text('user_agent').notNull().default(''),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [uniqueIndex('admin_sessions_token_uidx').on(table.tokenHash)],
);

export const adminAuditLogs = pgTable(
  'admin_audit_logs',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    action: text('action').notNull(),
    targetType: text('target_type').notNull().default('system'),
    targetId: text('target_id'),
    detail: jsonb('detail').$type<Record<string, unknown>>().default({}),
    ipAddress: text('ip_address').notNull().default(''),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index('admin_audit_created_idx').on(table.createdAt)],
);
