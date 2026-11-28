import { describe, expect, it } from 'vitest';
import { resolveDatabaseConfig } from './env.js';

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
