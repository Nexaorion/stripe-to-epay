import { describe, expect, it } from 'vitest';
import { loadEnv, resolveDatabaseConfig } from './env.js';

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
  const baseEnv = {
    DATABASE_URL: 'postgresql://u:p@localhost:5432/epay',
    ADMIN_OTP_SECRET: 'JBSWY3DPEHPK3PXP',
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
});
