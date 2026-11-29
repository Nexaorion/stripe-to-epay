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

export interface EncryptionKeyEntry {
  id: string;
  keyHex: string;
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
  encryptionKeyring: EncryptionKeyEntry[];
  usingFallbackEncryptionKey: boolean;
  rpId: string;
  rpOrigin: string;
  rpName: string;
  stripeMode?: 'test' | 'live';
  stripePublishableKey?: string;
  stripeSecretKey?: string;
  stripeWebhookSecret?: string;
}

const KNOWN_WEAK_OTP_SECRETS = new Set([
  'JBSWY3DPEHPK3PXP',
  'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ',
  'ORSXG5A',
  'MFRGGZDFMZTWQ2LK',
]);

function keyIdForHex(keyHex: string): string {
  return crypto.createHash('sha256').update(Buffer.from(keyHex, 'hex')).digest('hex').slice(0, 8);
}

function deriveKeyEntries(rawKey: string, salt: string): EncryptionKeyEntry[] {
  const trimmed = rawKey.trim();
  if (/^[0-9a-fA-F]{64}$/.test(trimmed)) {
    const keyHex = trimmed.toLowerCase();
    return [{ id: keyIdForHex(keyHex), keyHex }];
  }
  const scryptKeyHex = crypto.scryptSync(trimmed, salt, 32).toString('hex');
  const legacySha256Hex = crypto.createHash('sha256').update(trimmed).digest('hex');
  const entries: EncryptionKeyEntry[] = [{ id: keyIdForHex(scryptKeyHex), keyHex: scryptKeyHex }];
  if (legacySha256Hex !== scryptKeyHex) {
    entries.push({ id: keyIdForHex(legacySha256Hex), keyHex: legacySha256Hex });
  }
  return entries;
}

function validateAndNormalizeOtpSecret(rawSecret: string | undefined): string {
  const trimmed = rawSecret?.trim() || '';
  if (!trimmed) {
    throw new Error('ADMIN_OTP_SECRET is required (Base32 TOTP secret).');
  }
  const normalized = trimmed.replace(/\s+/g, '').toUpperCase();
  if (!/^[A-Z2-7]+=*$/.test(normalized)) {
    throw new Error('ADMIN_OTP_SECRET must be a valid Base32 string (characters A-Z, 2-7).');
  }
  const unpadded = normalized.replace(/=+$/, '');
  if (KNOWN_WEAK_OTP_SECRETS.has(unpadded)) {
    throw new Error(
      'ADMIN_OTP_SECRET cannot use a public/example secret (e.g. JBSWY3DPEHPK3PXP). Generate a unique random secret.',
    );
  }
  if (unpadded.length < 16 || new Set(unpadded).size < 4) {
    throw new Error(
      'ADMIN_OTP_SECRET is too weak: must be at least 16 Base32 characters with sufficient entropy.',
    );
  }
  return normalized;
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

  const rawAdminOtpSecret = raw.ADMIN_OTP_SECRET?.trim() || '';
  const adminOtpSecret = validateAndNormalizeOtpSecret(rawAdminOtpSecret);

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

  const keyring: EncryptionKeyEntry[] = [];
  const seenKeys = new Set<string>();
  const pushEntries = (entries: EncryptionKeyEntry[]) => {
    for (const entry of entries) {
      if (!seenKeys.has(entry.keyHex)) {
        seenKeys.add(entry.keyHex);
        keyring.push(entry);
      }
    }
  };

  const explicitAppKey = raw.APP_ENCRYPTION_KEY?.trim() || '';
  const usingFallbackEncryptionKey = !explicitAppKey;

  if (explicitAppKey) {
    pushEntries(deriveKeyEntries(explicitAppKey, 'stripe-to-epay:app-enc:v2'));
  } else {
    const scryptFallbackHex = crypto
      .scryptSync(adminOtpSecret, 'stripe-to-epay:fallback-enc:v2', 32)
      .toString('hex');
    pushEntries([{ id: keyIdForHex(scryptFallbackHex), keyHex: scryptFallbackHex }]);

    const legacyRawHex = crypto.createHash('sha256').update(`fallback:${rawAdminOtpSecret}`).digest('hex');
    pushEntries([{ id: keyIdForHex(legacyRawHex), keyHex: legacyRawHex }]);
    const legacyNormHex = crypto.createHash('sha256').update(`fallback:${adminOtpSecret}`).digest('hex');
    pushEntries([{ id: keyIdForHex(legacyNormHex), keyHex: legacyNormHex }]);
  }

  const prevKeysRaw = (raw.APP_ENCRYPTION_KEY_PREVIOUS ?? '')
    .split(',')
    .map((entry) => entry.trim())
    .filter(Boolean);
  for (const prev of prevKeysRaw) {
    if (prev.startsWith('fallback:')) {
      const prevOtpRaw = prev.slice('fallback:'.length);
      const prevOtpNorm = prevOtpRaw.replace(/\s+/g, '').toUpperCase();
      const prevScryptHex = crypto
        .scryptSync(prevOtpNorm, 'stripe-to-epay:fallback-enc:v2', 32)
        .toString('hex');
      const prevLegacyHex = crypto.createHash('sha256').update(prev).digest('hex');
      pushEntries([
        { id: keyIdForHex(prevScryptHex), keyHex: prevScryptHex },
        { id: keyIdForHex(prevLegacyHex), keyHex: prevLegacyHex },
      ]);
    } else {
      pushEntries(deriveKeyEntries(prev, 'stripe-to-epay:app-enc:v2'));
    }
  }

  const appEncryptionKey = keyring[0]!.keyHex;

  return {
    nodeEnv: raw.NODE_ENV || 'development',
    port,
    publicUrl,
    adminPath: adminPathParsed.data,
    rootPageMode: rootPageModeParsed.data,
    rootRedirectUrl: rootRedirectUrlParsed.data,
    trustedProxies,
    database: resolveDatabaseConfig(raw),
    adminOtpSecret,
    appEncryptionKey,
    encryptionKeyring: keyring,
    usingFallbackEncryptionKey,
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
