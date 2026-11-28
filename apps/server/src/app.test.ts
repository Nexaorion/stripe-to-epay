import { describe, expect, it } from 'vitest';
import { createApp } from './app.js';
import { decryptSecret, encryptSecret, sha256Hex } from './lib/crypto.js';

describe('app routes and crypto', () => {
  const app = createApp();

  it('serves /healthz with Stripe-compatible CSP header', async () => {
    const res = await app.request('/healthz');
    expect(res.status).toBe(200);
    const body = (await res.json()) as { ok: boolean };
    expect(body.ok).toBe(true);
    const csp = res.headers.get('content-security-policy') || '';
    expect(csp).toContain('https://*.stripe.com');
  });

  it('rejects unauthenticated admin API calls', async () => {
    const res = await app.request('/api/admin/orders');
    expect(res.status).toBe(401);
  });

  it('rejects stripe webhook without stripe-signature header', async () => {
    const res = await app.request('/api/webhooks/stripe', {
      method: 'POST',
      body: '{}',
    });
    expect(res.status).toBe(400);
  });

  it('rejects incomplete Epay V1 mapi requests', async () => {
    const res = await app.request('/mapi.php', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ pid: '1001' }),
    });
    expect(res.status).toBe(400);
  });

  it('encrypts and decrypts secrets round-trip with AES-256-GCM', () => {
    const key = sha256Hex('unit-test-key');
    const cipher = encryptSecret('rk_test_example_secret_12345', key);
    expect(cipher).not.toContain('rk_test');
    expect(decryptSecret(cipher, key)).toBe('rk_test_example_secret_12345');
  });
});
