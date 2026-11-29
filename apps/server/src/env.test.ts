import crypto from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { loadEnv, resolveDatabaseConfig } from './env.js';
import { decryptSecret, encryptSecret, needsReEncryption } from './lib/crypto.js';

describe('resolveDatabaseConfig', () => {
  it('prefers DATABASE_URL when provided', () => {
    const cfg = resolveDatabaseConfig({
      DATABASE_URL: 'postgresql://u:p@db.internal:5432/epay',
      DB_HOST: 'ignored-host',
    });
    expect(cfg.connectionString).toBe('postgresql://u:p@db.internal:5432/epay');
    expect(cfg.ssl).toBe(false);
  });

  it('builds connection string from split DB_* variables', () => {
    const cfg = resolveDatabaseConfig({
      DB_HOST: '10.0.0.5',
      DB_PORT: '5433',
      DB_NAME: 'stripe_epay',
      DB_USER: 'pguser',
      DB_PASSWORD: 'p@ss/word',
      DB_SSL: 'require',
    });
    expect(cfg.connectionString).toBe('postgresql://pguser:p%40ss%2Fword@10.0.0.5:5433/stripe_epay');
    expect(cfg.ssl).toEqual({ rejectUnauthorized: false });
  });

  it('throws when neither DATABASE_URL nor required split params exist', () => {
    expect(() => resolveDatabaseConfig({})).toThrow(/Database config missing/);
  });
});

describe('loadEnv admin path and root page settings', () => {
  const validOtpSecret = 'KZXW6YTBOI6W23TPNVSXG43PNU2DKZ3J';
  const baseEnv = {
    DATABASE_URL: 'postgresql://u:p@localhost:5432/epay',
    ADMIN_OTP_SECRET: validOtpSecret,
  };

  it('uses safe defaults when ADMIN_PATH and ROOT_PAGE_MODE are omitted', () => {
    const env = loadEnv(baseEnv);
    expect(env.adminPath).toBe('/admin');
    expect(env.rootPageMode).toBe('landing');
    expect(env.rootRedirectUrl).toBe('');
  });

  it('normalizes valid custom ADMIN_PATH and root redirect settings', () => {
    const env = loadEnv({
      ...baseEnv,
      ADMIN_PATH: 'ops/console-9x/',
      ROOT_PAGE_MODE: 'redirect',
      ROOT_REDIRECT_URL: 'https://example.com',
    });
    expect(env.adminPath).toBe('/ops/console-9x');
    expect(env.rootPageMode).toBe('redirect');
    expect(env.rootRedirectUrl).toBe('https://example.com');
  });

  it('rejects reserved or malformed ADMIN_PATH values', () => {
    expect(() => loadEnv({ ...baseEnv, ADMIN_PATH: '/' })).toThrow(/Invalid ADMIN_PATH/);
    expect(() => loadEnv({ ...baseEnv, ADMIN_PATH: '/api/secret' })).toThrow(/Invalid ADMIN_PATH/);
    expect(() => loadEnv({ ...baseEnv, ADMIN_PATH: '/pay' })).toThrow(/Invalid ADMIN_PATH/);
    expect(() => loadEnv({ ...baseEnv, ADMIN_PATH: '/ops/login' })).toThrow(/Invalid ADMIN_PATH/);
  });

  it('rejects invalid ROOT_PAGE_MODE or missing ROOT_REDIRECT_URL when redirect is chosen', () => {
    expect(() => loadEnv({ ...baseEnv, ROOT_PAGE_MODE: 'invalid' })).toThrow(/Invalid ROOT_PAGE_MODE/);
    expect(() => loadEnv({ ...baseEnv, ROOT_PAGE_MODE: 'redirect' })).toThrow(/ROOT_REDIRECT_URL is required/);
    expect(() =>
      loadEnv({ ...baseEnv, ROOT_PAGE_MODE: 'redirect', ROOT_REDIRECT_URL: 'javascript:alert(1)' }),
    ).toThrow(/Invalid ROOT_REDIRECT_URL/);
  });

  it('rejects ROOT_REDIRECT_URL that resolves to PUBLIC_URL to avoid redirect loops', () => {
    expect(() =>
      loadEnv({
        ...baseEnv,
        PUBLIC_URL: 'https://pay.example.com',
        ROOT_PAGE_MODE: 'redirect',
        ROOT_REDIRECT_URL: 'https://pay.example.com/',
      }),
    ).toThrow(/must not resolve to PUBLIC_URL/);

    expect(() =>
      loadEnv({
        ...baseEnv,
        PUBLIC_URL: 'https://pay.example.com/',
        ROOT_PAGE_MODE: 'redirect',
        ROOT_REDIRECT_URL: '  https://PAY.example.com  ',
      }),
    ).toThrow(/must not resolve to PUBLIC_URL/);

    const external = loadEnv({
      ...baseEnv,
      PUBLIC_URL: 'https://pay.example.com',
      ROOT_PAGE_MODE: 'redirect',
      ROOT_REDIRECT_URL: 'https://shop.example.com/',
    });
    expect(external.rootRedirectUrl).toBe('https://shop.example.com/');
  });

  it('parses TRUSTED_PROXY_IPS list', () => {
    const env = loadEnv({
      ...baseEnv,
      TRUSTED_PROXY_IPS: 'loopback, 172.16.0.0/12 , ::1',
    });
    expect(env.trustedProxies).toEqual(['loopback', '172.16.0.0/12', '::1']);
  });

  it('rejects public example and weak ADMIN_OTP_SECRET values', () => {
    expect(() =>
      loadEnv({ ...baseEnv, ADMIN_OTP_SECRET: 'JBSWY3DPEHPK3PXP' }),
    ).toThrow(/public\/example secret/);
    expect(() =>
      loadEnv({ ...baseEnv, ADMIN_OTP_SECRET: 'ABCDEFGH' }),
    ).toThrow(/too weak/);
    expect(() =>
      loadEnv({ ...baseEnv, ADMIN_OTP_SECRET: 'AAAAAAAAAAAAAAAA' }),
    ).toThrow(/too weak/);
    expect(() =>
      loadEnv({ ...baseEnv, ADMIN_OTP_SECRET: 'not-base32-!@#$' }),
    ).toThrow(/Base32/);
  });

  it('builds a versioned encryption keyring supporting legacy and previous-key decryption', () => {
    const legacyOtp = validOtpSecret;
    const legacyKeyHex = crypto.createHash('sha256').update(`fallback:${legacyOtp}`).digest('hex');

    // Legacy v1 ciphertext encrypted under sha256("fallback:" + ADMIN_OTP_SECRET)
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv('aes-256-gcm', Buffer.from(legacyKeyHex, 'hex'), iv);
    const enc = Buffer.concat([cipher.update('sk_live_secret', 'utf8'), cipher.final()]);
    const tag = cipher.getAuthTag();
    const legacyPayload = `${iv.toString('base64url')}.${tag.toString('base64url')}.${enc.toString('base64url')}`;

    const envFallback = loadEnv(baseEnv);
    expect(envFallback.usingFallbackEncryptionKey).toBe(true);
    expect(envFallback.encryptionKeyring.some((k) => k.keyHex === legacyKeyHex)).toBe(true);

    // Explicit 32-byte key + APP_ENCRYPTION_KEY_PREVIOUS
    const newHexKey = 'a'.repeat(64);
    const rotatedEnv = loadEnv({
      ...baseEnv,
      APP_ENCRYPTION_KEY: newHexKey,
      APP_ENCRYPTION_KEY_PREVIOUS: `fallback:${legacyOtp}`,
    });
    expect(rotatedEnv.usingFallbackEncryptionKey).toBe(false);
    expect(rotatedEnv.appEncryptionKey).toBe(newHexKey);
    expect(rotatedEnv.encryptionKeyring.some((k) => k.keyHex === legacyKeyHex)).toBe(true);

    const v2Cipher = encryptSecret('rk_test_rotated', newHexKey);
    expect(v2Cipher.startsWith('v2:')).toBe(true);
    expect(decryptSecret(v2Cipher, newHexKey)).toBe('rk_test_rotated');
    expect(decryptSecret(legacyPayload, legacyKeyHex)).toBe('sk_live_secret');
    expect(needsReEncryption(legacyPayload)).toBe(true);
  });
});
