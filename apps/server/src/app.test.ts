import { normalizeOptionalEmail, siteIconSchema, siteSettingsSchema } from '@stripe-to-epay/shared';
import { describe, expect, it } from 'vitest';
import { createApp, injectSiteBrandingHtml } from './app.js';
import { decryptSecret, encryptSecret, sha256Hex } from './lib/crypto.js';
import { buildPublicSiteBranding, parseIconDataUrl } from './services/settings.service.js';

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

  it('returns 404 for invalid site icon theme parameter', async () => {
    const res = await app.request('/api/site/icon/unknown');
    expect(res.status).toBe(404);
  });

  it('encrypts and decrypts secrets round-trip with AES-256-GCM', () => {
    const key = sha256Hex('unit-test-key');
    const cipher = encryptSecret('rk_test_example_secret_12345', key);
    expect(cipher).not.toContain('rk_test');
    expect(decryptSecret(cipher, key)).toBe('rk_test_example_secret_12345');
  });
});

describe('site branding title and dark/light icons', () => {
  const sampleSvgDataUrl = `data:image/svg+xml;base64,${Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"></svg>').toString('base64')}`;
  const samplePngDataUrl = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';

  it('validates allowed icon URLs and data URLs while rejecting unsafe inputs', () => {
    expect(siteIconSchema.safeParse('').success).toBe(true);
    expect(siteIconSchema.safeParse('/icons/light.svg').success).toBe(true);
    expect(siteIconSchema.safeParse('https://cdn.example.com/icon-dark.png').success).toBe(true);
    expect(siteIconSchema.safeParse(sampleSvgDataUrl).success).toBe(true);
    expect(siteIconSchema.safeParse(samplePngDataUrl).success).toBe(true);

    expect(siteIconSchema.safeParse('javascript:alert(1)').success).toBe(false);
    expect(siteIconSchema.safeParse('//evil.example.com/icon.png').success).toBe(false);
    expect(siteIconSchema.safeParse('data:text/html;base64,PHNjcmlwdD48L3NjcmlwdD4=').success).toBe(false);
  });

  it('defaults optional branding fields on siteSettingsSchema', () => {
    const parsed = siteSettingsSchema.parse({
      siteName: 'My Pay',
      publicUrl: 'https://pay.example.com',
      orderExpireMinutes: 30,
      feeLineItemDefaultLabel: '手续费',
    });
    expect(parsed.siteTitle).toBe('');
    expect(parsed.siteIconLight).toBe('');
    expect(parsed.siteIconDark).toBe('');
  });

  it('builds public branding with versioned icon URLs and parses data URLs', () => {
    const branding = buildPublicSiteBranding({
      siteName: 'Acme Pay',
      siteTitle: '',
      siteIconLight: samplePngDataUrl,
      siteIconDark: 'https://cdn.example.com/dark.png',
      publicUrl: 'https://pay.example.com',
      orderExpireMinutes: 30,
      feeLineItemDefaultLabel: '手续费',
    });

    expect(branding.siteTitle).toBe('Acme Pay');
    expect(branding.iconLightUrl).toMatch(/^\/api\/site\/icon\/light\?v=[0-9a-f]{12}$/);
    expect(branding.iconDarkUrl).toBe('https://cdn.example.com/dark.png');

    const decoded = parseIconDataUrl(samplePngDataUrl);
    expect(decoded?.mimeType).toBe('image/png');
    expect(decoded?.buffer.length).toBeGreaterThan(0);
  });

  it('injects escaped title and prefers-color-scheme icons into index HTML', () => {
    const template = `<!doctype html><html><head><title>Stripe Epay Gateway</title><link rel="icon" type="image/svg+xml" href="/favicon.svg" /></head><body></body></html>`;

    const dualHtml = injectSiteBrandingHtml(template, {
      siteName: 'Acme',
      siteTitle: 'Acme <Pay> $100',
      iconLightUrl: '/api/site/icon/light?v=111111111111',
      iconDarkUrl: '/api/site/icon/dark?v=222222222222',
    });
    expect(dualHtml).toContain('<title>Acme &lt;Pay&gt; $100</title>');
    expect(dualHtml).toContain('href="/api/site/icon/light?v=111111111111" media="(prefers-color-scheme: light)"');
    expect(dualHtml).toContain('href="/api/site/icon/dark?v=222222222222" media="(prefers-color-scheme: dark)"');

    const singleHtml = injectSiteBrandingHtml(template, {
      siteName: 'Acme',
      siteTitle: 'Acme Pay',
      iconLightUrl: 'https://cdn.example.com/icon.png',
      iconDarkUrl: '',
    });
    expect(singleHtml).toContain('<link rel="icon" href="https://cdn.example.com/icon.png" />');
    expect(singleHtml).not.toContain('prefers-color-scheme');
  });
});

describe('customer email normalization', () => {
  it('accepts valid emails with trimming and safely downgrades empty or malformed inputs', () => {
    expect(normalizeOptionalEmail('  user+tag@example.com  ')).toBe('user+tag@example.com');
    expect(normalizeOptionalEmail('Alice.Smith@sub.domain.co')).toBe('Alice.Smith@sub.domain.co');
    expect(normalizeOptionalEmail('')).toBe('');
    expect(normalizeOptionalEmail('   ')).toBe('');
    expect(normalizeOptionalEmail(undefined)).toBe('');
    expect(normalizeOptionalEmail(null)).toBe('');
    expect(normalizeOptionalEmail('not-an-email')).toBe('');
    expect(normalizeOptionalEmail('bad email@example.com')).toBe('');
    expect(normalizeOptionalEmail(`${'a'.repeat(250)}@example.com`)).toBe('');
  });
});
