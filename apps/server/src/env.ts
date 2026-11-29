import crypto from 'node:crypto';
import {
  adminPathSchema,
  isSelfRootRedirect,
  rootPageModeSchema,
  rootRedirectUrlSchema,
  type RootPageMode,
} from '@stripe-to-epay/shared';

export interface DatabaseConfig {
  connectionString: string;
  ssl: boolean | { rejectUnauthorized: boolean };
}

export interface AppEnv {
  nodeEnv: string;
  port: number;
  publicUrl: string;
  adminPath: string;
  rootPageMode: RootPageMode;
  rootRedirectUrl: string;
  trustedProxies: string[];
  database: DatabaseConfig;
  adminOtpSecret: string;
  appEncryptionKey: string;
  rpId: string;
  rpOrigin: string;
  rpName: string;
  stripeMode?: 'test' | 'live';
  stripePublishableKey?: string;
  stripeSecretKey?: string;
  stripeWebhookSecret?: string;
}

export function resolveDatabaseConfig(raw: Record<string, string | undefined>): DatabaseConfig {
  const sslMode = (raw.DB_SSL ?? '').toLowerCase();
  const ssl: DatabaseConfig['ssl'] =
    sslMode === 'true' || sslMode === 'require'
      ? { rejectUnauthorized: false }
      : sslMode === 'verify-full'
        ? true
        : false;

  if (raw.DATABASE_URL?.trim()) {
    const url = raw.DATABASE_URL.trim();
    const urlRequiresSsl = /sslmode=(require|verify-ca|verify-full)/i.test(url);
    return {
      connectionString: url,
      ssl: urlRequiresSsl && !ssl ? { rejectUnauthorized: false } : ssl,
    };
  }

  const host = raw.DB_HOST?.trim();
  const name = raw.DB_NAME?.trim();
  const user = raw.DB_USER?.trim();
  const password = raw.DB_PASSWORD ?? '';
  const port = Number(raw.DB_PORT || 5432);

  if (!host || !name || !user) {
    throw new Error(
      'Database config missing: set DATABASE_URL or DB_HOST + DB_NAME + DB_USER (+ DB_PASSWORD).',
    );
  }

  const encodedUser = encodeURIComponent(user);
  const encodedPass = encodeURIComponent(password);
  const encodedName = encodeURIComponent(name);
  const auth = password ? `${encodedUser}:${encodedPass}` : encodedUser;

  return {
    connectionString: `postgresql://${auth}@${host}:${port}/${encodedName}`,
    ssl,
  };
}

export function loadEnv(raw: Record<string, string | undefined> = process.env): AppEnv {
  const port = Number(raw.PORT || 3000);
  const publicUrl = (raw.PUBLIC_URL?.trim() || `http://localhost:${port}`).replace(/\/+$/, '');
  const parsedOrigin = new URL(publicUrl);

  const adminOtpSecret = raw.ADMIN_OTP_SECRET?.trim() || '';
  if (!adminOtpSecret) {
    throw new Error('ADMIN_OTP_SECRET is required (Base32 TOTP secret).');
  }

  const adminPathRaw = raw.ADMIN_PATH?.trim() || '/admin';
  const adminPathParsed = adminPathSchema.safeParse(adminPathRaw);
  if (!adminPathParsed.success) {
    throw new Error(`Invalid ADMIN_PATH: ${adminPathParsed.error.issues[0]?.message || adminPathRaw}`);
  }

  const rootPageModeRaw = raw.ROOT_PAGE_MODE?.trim() || 'landing';
  const rootPageModeParsed = rootPageModeSchema.safeParse(rootPageModeRaw);
  if (!rootPageModeParsed.success) {
    throw new Error(
      `Invalid ROOT_PAGE_MODE: "${rootPageModeRaw}" (expected "landing", "redirect", or "not_found").`,
    );
  }

  const rootRedirectUrlRaw = raw.ROOT_REDIRECT_URL?.trim() || '';
  const rootRedirectUrlParsed = rootRedirectUrlSchema.safeParse(rootRedirectUrlRaw);
  if (!rootRedirectUrlParsed.success) {
    throw new Error(
      `Invalid ROOT_REDIRECT_URL: ${rootRedirectUrlParsed.error.issues[0]?.message || rootRedirectUrlRaw}`,
    );
  }
  if (rootPageModeParsed.data === 'redirect' && !rootRedirectUrlParsed.data) {
    throw new Error('ROOT_REDIRECT_URL is required when ROOT_PAGE_MODE is "redirect".');
  }
  if (
    rootPageModeParsed.data === 'redirect' &&
    isSelfRootRedirect(rootRedirectUrlParsed.data, publicUrl)
  ) {
    throw new Error('ROOT_REDIRECT_URL must not resolve to PUBLIC_URL (would cause a redirect loop).');
  }

  const trustedProxies = (raw.TRUSTED_PROXY_IPS ?? '')
    .split(',')
    .map((entry) => entry.trim())
    .filter(Boolean);

  // Derive a stable 32-byte key from APP_ENCRYPTION_KEY or fallback deterministically from ADMIN_OTP_SECRET.
  const keySeed = raw.APP_ENCRYPTION_KEY?.trim() || `fallback:${adminOtpSecret}`;
  const appEncryptionKey = crypto.createHash('sha256').update(keySeed).digest('hex');

  return {
    nodeEnv: raw.NODE_ENV || 'development',
    port,
    publicUrl,
    adminPath: adminPathParsed.data,
    rootPageMode: rootPageModeParsed.data,
    rootRedirectUrl: rootRedirectUrlParsed.data,
    trustedProxies,
    database: resolveDatabaseConfig(raw),
    adminOtpSecret: adminOtpSecret.replace(/\s+/g, '').toUpperCase(),
    appEncryptionKey,
    rpId: raw.RP_ID?.trim() || parsedOrigin.hostname,
    rpOrigin: (raw.RP_ORIGIN?.trim() || parsedOrigin.origin).replace(/\/+$/, ''),
    rpName: raw.RP_NAME?.trim() || 'Stripe Epay Gateway',
    stripeMode: raw.STRIPE_MODE === 'live' ? 'live' : raw.STRIPE_MODE === 'test' ? 'test' : undefined,
    stripePublishableKey: raw.STRIPE_PUBLISHABLE_KEY?.trim() || undefined,
    stripeSecretKey: raw.STRIPE_SECRET_KEY?.trim() || undefined,
    stripeWebhookSecret: raw.STRIPE_WEBHOOK_SECRET?.trim() || undefined,
  };
}

let cachedEnv: AppEnv | null = null;

export function getEnv(): AppEnv {
  if (!cachedEnv) {
    cachedEnv = loadEnv();
  }
  return cachedEnv;
}
