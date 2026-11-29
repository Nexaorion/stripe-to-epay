import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import { getEnv } from '../env.js';
import * as schema from './schema.js';

export type AppDb = NodePgDatabase<typeof schema>;

let poolInstance: Pool | null = null;
let dbInstance: AppDb | null = null;

export function getPool(): Pool {
  if (!poolInstance) {
    const env = getEnv();
    poolInstance = new Pool({
      connectionString: env.database.connectionString,
      ssl: env.database.ssl,
      max: 15,
      idleTimeoutMillis: 30_000,
    });
  }
  return poolInstance;
}

export function getDb(): AppDb {
  if (!dbInstance) {
    dbInstance = drizzle(getPool(), { schema });
  }
  return dbInstance;
}

const INIT_DDL = `
CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE TABLE IF NOT EXISTS merchants (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  pid TEXT NOT NULL,
  name TEXT NOT NULL,
  md5_key TEXT NOT NULL,
  rsa_public_key TEXT,
  platform_private_key_enc TEXT NOT NULL,
  platform_public_key TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active',
  epay_version TEXT NOT NULL DEFAULT 'both',
  allowed_domains TEXT,
  remark TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE UNIQUE INDEX IF NOT EXISTS merchants_pid_uidx ON merchants (pid);

CREATE TABLE IF NOT EXISTS orders (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  trade_no TEXT NOT NULL,
  out_trade_no TEXT NOT NULL,
  merchant_id UUID NOT NULL REFERENCES merchants(id) ON DELETE RESTRICT,
  protocol TEXT NOT NULL DEFAULT 'v1',
  epay_type TEXT NOT NULL DEFAULT '',
  selected_method_key TEXT,
  name TEXT NOT NULL,
  customer_email TEXT NOT NULL DEFAULT '',
  param TEXT NOT NULL DEFAULT '',
  notify_url TEXT NOT NULL,
  return_url TEXT NOT NULL DEFAULT '',
  client_ip TEXT NOT NULL DEFAULT '',
  original_amount_minor INTEGER NOT NULL,
  original_currency TEXT NOT NULL DEFAULT 'cny',
  settlement_currency TEXT NOT NULL DEFAULT 'usd',
  exchange_rate TEXT NOT NULL DEFAULT '1',
  converted_amount_minor INTEGER NOT NULL,
  buyer_fee_minor INTEGER NOT NULL DEFAULT 0,
  merchant_fee_minor INTEGER NOT NULL DEFAULT 0,
  fee_rule_snapshot JSONB DEFAULT '{}'::jsonb,
  payable_amount_minor INTEGER NOT NULL,
  stripe_session_id TEXT,
  stripe_client_secret_enc TEXT,
  stripe_payment_intent_id TEXT,
  stripe_payment_method_type TEXT,
  adaptive_currency TEXT,
  adaptive_amount_minor INTEGER,
  radar_risk_level TEXT,
  radar_risk_score INTEGER,
  radar_review_status TEXT,
  radar_early_fraud_warning BOOLEAN NOT NULL DEFAULT FALSE,
  dispute_status TEXT,
  radar_snapshot JSONB NOT NULL DEFAULT '{}'::jsonb,
  status TEXT NOT NULL DEFAULT 'pending',
  refunded_amount_minor INTEGER NOT NULL DEFAULT 0,
  paid_at TIMESTAMPTZ,
  expires_at TIMESTAMPTZ NOT NULL,
  notify_status TEXT NOT NULL DEFAULT 'pending',
  notify_attempts INTEGER NOT NULL DEFAULT 0,
  next_notify_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE UNIQUE INDEX IF NOT EXISTS orders_trade_no_uidx ON orders (trade_no);
CREATE UNIQUE INDEX IF NOT EXISTS orders_merchant_out_trade_no_uidx ON orders (merchant_id, out_trade_no);
CREATE INDEX IF NOT EXISTS orders_status_created_idx ON orders (status, created_at);
CREATE INDEX IF NOT EXISTS orders_stripe_session_idx ON orders (stripe_session_id);
CREATE INDEX IF NOT EXISTS orders_next_notify_idx ON orders (notify_status, next_notify_at);

CREATE TABLE IF NOT EXISTS refunds (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id UUID NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  refund_no TEXT NOT NULL,
  out_refund_no TEXT,
  stripe_refund_id TEXT,
  amount_minor INTEGER NOT NULL,
  currency TEXT NOT NULL,
  include_fee BOOLEAN NOT NULL DEFAULT FALSE,
  reason TEXT NOT NULL DEFAULT 'requested_by_customer',
  status TEXT NOT NULL DEFAULT 'pending',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE UNIQUE INDEX IF NOT EXISTS refunds_refund_no_uidx ON refunds (refund_no);
CREATE UNIQUE INDEX IF NOT EXISTS refunds_order_out_refund_no_uidx ON refunds (order_id, out_refund_no) WHERE out_refund_no IS NOT NULL;
CREATE INDEX IF NOT EXISTS refunds_order_idx ON refunds (order_id);

CREATE TABLE IF NOT EXISTS fee_rules (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL,
  enabled BOOLEAN NOT NULL DEFAULT TRUE,
  priority INTEGER NOT NULL DEFAULT 100,
  scope_merchant_id UUID REFERENCES merchants(id) ON DELETE SET NULL,
  scope_payment_method TEXT,
  condition_operator TEXT NOT NULL DEFAULT 'all',
  condition_amount NUMERIC(18, 4),
  condition_amount_max NUMERIC(18, 4),
  percent_rate NUMERIC(10, 4),
  fixed_amount NUMERIC(18, 4),
  min_fee NUMERIC(18, 4),
  max_fee NUMERIC(18, 4),
  bearer TEXT NOT NULL DEFAULT 'buyer',
  line_item_label TEXT NOT NULL DEFAULT '交易手续费',
  stackable BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS fee_rules_priority_idx ON fee_rules (enabled, priority);

CREATE TABLE IF NOT EXISTS payment_channel_mappings (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  epay_type TEXT NOT NULL,
  display_name TEXT NOT NULL,
  icon TEXT NOT NULL DEFAULT 'i-lucide-credit-card',
  enabled BOOLEAN NOT NULL DEFAULT TRUE,
  sort_order INTEGER NOT NULL DEFAULT 100,
  stripe_payment_method_key TEXT NOT NULL,
  stripe_pmc_id TEXT,
  excluded_methods JSONB NOT NULL DEFAULT '[]'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE UNIQUE INDEX IF NOT EXISTS channel_mappings_epay_type_uidx ON payment_channel_mappings (epay_type);

CREATE TABLE IF NOT EXISTS system_settings (
  key TEXT PRIMARY KEY,
  value_json JSONB NOT NULL,
  encrypted BOOLEAN NOT NULL DEFAULT FALSE,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS notify_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id UUID NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  attempt INTEGER NOT NULL,
  request_url TEXT NOT NULL,
  request_method TEXT NOT NULL DEFAULT 'GET',
  request_body TEXT NOT NULL DEFAULT '',
  http_status INTEGER,
  response_body TEXT NOT NULL DEFAULT '',
  duration_ms INTEGER NOT NULL DEFAULT 0,
  succeeded BOOLEAN NOT NULL DEFAULT FALSE,
  error_message TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS notify_logs_order_idx ON notify_logs (order_id, created_at);

CREATE TABLE IF NOT EXISTS stripe_webhook_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  stripe_event_id TEXT NOT NULL,
  event_type TEXT NOT NULL,
  order_id UUID REFERENCES orders(id) ON DELETE SET NULL,
  verified BOOLEAN NOT NULL DEFAULT TRUE,
  processed BOOLEAN NOT NULL DEFAULT FALSE,
  payload JSONB NOT NULL,
  error TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE UNIQUE INDEX IF NOT EXISTS stripe_webhook_events_eid_uidx ON stripe_webhook_events (stripe_event_id);

CREATE TABLE IF NOT EXISTS admin_passkeys (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  credential_id TEXT NOT NULL,
  public_key TEXT NOT NULL,
  counter INTEGER NOT NULL DEFAULT 0,
  transports JSONB NOT NULL DEFAULT '[]'::jsonb,
  device_name TEXT NOT NULL DEFAULT 'Passkey 设备',
  last_used_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE UNIQUE INDEX IF NOT EXISTS admin_passkeys_cred_uidx ON admin_passkeys (credential_id);

CREATE TABLE IF NOT EXISTS admin_sessions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  token_hash TEXT NOT NULL,
  auth_method TEXT NOT NULL,
  passkey_id UUID REFERENCES admin_passkeys(id) ON DELETE SET NULL,
  ip_address TEXT NOT NULL DEFAULT '',
  user_agent TEXT NOT NULL DEFAULT '',
  expires_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE UNIQUE INDEX IF NOT EXISTS admin_sessions_token_uidx ON admin_sessions (token_hash);

CREATE TABLE IF NOT EXISTS admin_audit_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  action TEXT NOT NULL,
  target_type TEXT NOT NULL DEFAULT 'system',
  target_id TEXT,
  detail JSONB DEFAULT '{}'::jsonb,
  ip_address TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS admin_audit_created_idx ON admin_audit_logs (created_at);

ALTER TABLE orders ADD COLUMN IF NOT EXISTS customer_email TEXT NOT NULL DEFAULT '';
ALTER TABLE orders ADD COLUMN IF NOT EXISTS radar_risk_level TEXT;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS radar_risk_score INTEGER;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS radar_review_status TEXT;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS radar_early_fraud_warning BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS dispute_status TEXT;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS radar_snapshot JSONB NOT NULL DEFAULT '{}'::jsonb;
CREATE INDEX IF NOT EXISTS orders_radar_review_idx ON orders (radar_review_status, radar_early_fraud_warning, dispute_status);
`;

export async function ensureDatabaseReady(): Promise<void> {
  const pool = getPool();
  await pool.query(INIT_DDL);
}
