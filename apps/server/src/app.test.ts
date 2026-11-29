import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  adminPathSchema,
  extractCandidateAdminBase,
  isAdminPagePath,
  normalizeOptionalEmail,
  siteIconSchema,
  siteSettingsSchema,
  type SiteSettingsInput,
} from '@stripe-to-epay/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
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

  it('defaults optional branding and access fields on siteSettingsSchema', () => {
    const parsed = siteSettingsSchema.parse({
      siteName: 'My Pay',
      publicUrl: 'https://pay.example.com',
      orderExpireMinutes: 30,
      feeLineItemDefaultLabel: '手续费',
    });
    expect(parsed.siteTitle).toBe('');
    expect(parsed.siteIconLight).toBe('');
    expect(parsed.siteIconDark).toBe('');
    expect(parsed.adminPath).toBe('/admin');
    expect(parsed.rootPageMode).toBe('landing');
    expect(parsed.rootRedirectUrl).toBe('');
  });

  it('builds public branding with versioned icon URLs and never leaks adminPath', () => {
    const branding = buildPublicSiteBranding({
      siteName: 'Acme Pay',
      siteTitle: '',
      siteIconLight: samplePngDataUrl,
      siteIconDark: 'https://cdn.example.com/dark.png',
      publicUrl: 'https://pay.example.com',
      orderExpireMinutes: 30,
      feeLineItemDefaultLabel: '手续费',
      adminPath: '/secret-console-9x',
      rootPageMode: 'landing',
      rootRedirectUrl: 'https://should-not-leak.example.com',
    });

    expect(branding.siteTitle).toBe('Acme Pay');
    expect(branding.iconLightUrl).toMatch(/^\/api\/site\/icon\/light\?v=[0-9a-f]{12}$/);
    expect(branding.iconDarkUrl).toBe('https://cdn.example.com/dark.png');
    expect(branding.rootPageMode).toBe('landing');
    expect(branding.rootRedirectUrl).toBe('');
    expect('adminPath' in branding).toBe(false);

    const decoded = parseIconDataUrl(samplePngDataUrl);
    expect(decoded?.mimeType).toBe('image/png');
    expect(decoded?.buffer.length).toBeGreaterThan(0);
  });

  it('injects escaped title, prefers-color-scheme icons, and optional admin base meta into index HTML', () => {
    const template = `<!doctype html><html><head><title>Stripe Epay Gateway</title><link rel="icon" type="image/svg+xml" href="/favicon.svg" /></head><body></body></html>`;

    const dualHtml = injectSiteBrandingHtml(template, {
      siteName: 'Acme',
      siteTitle: 'Acme <Pay> $100',
      iconLightUrl: '/api/site/icon/light?v=111111111111',
      iconDarkUrl: '/api/site/icon/dark?v=222222222222',
      rootPageMode: 'landing',
      rootRedirectUrl: '',
    });
    expect(dualHtml).toContain('<title>Acme &lt;Pay&gt; $100</title>');
    expect(dualHtml).toContain('href="/api/site/icon/light?v=111111111111" media="(prefers-color-scheme: light)"');
    expect(dualHtml).toContain('href="/api/site/icon/dark?v=222222222222" media="(prefers-color-scheme: dark)"');
    expect(dualHtml).toContain('<meta name="se-root-mode" content="landing" />');
    expect(dualHtml).not.toContain('se-admin-base');

    const singleHtml = injectSiteBrandingHtml(
      template,
      {
        siteName: 'Acme',
        siteTitle: 'Acme Pay',
        iconLightUrl: 'https://cdn.example.com/icon.png',
        iconDarkUrl: '',
        rootPageMode: 'not_found',
        rootRedirectUrl: '',
      },
      { adminBase: '/p-secret99' },
    );
    expect(singleHtml).toContain('<link rel="icon" href="https://cdn.example.com/icon.png" />');
    expect(singleHtml).not.toContain('prefers-color-scheme');
    expect(singleHtml).toContain('<meta name="se-root-mode" content="not_found" />');
    expect(singleHtml).toContain('<meta name="se-admin-base" content="/p-secret99" />');
  });
});

describe('custom admin security entry and root page modes', () => {
  let tmpDir = '';

  const baseSite: SiteSettingsInput = {
    siteName: 'Acme Pay',
    siteTitle: 'Acme Pay Gateway',
    siteIconLight: '',
    siteIconDark: '',
    publicUrl: 'https://pay.example.com',
    orderExpireMinutes: 30,
    feeLineItemDefaultLabel: '手续费',
    adminPath: '/p-secret88',
    rootPageMode: 'landing',
    rootRedirectUrl: '',
  };

  beforeAll(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'se-app-test-'));
    fs.writeFileSync(
      path.join(tmpDir, 'index.html'),
      '<!doctype html><html><head><title>Default</title><link rel="icon" href="/favicon.svg" /></head><body><div id="app"></div></body></html>',
      'utf8',
    );
  });

  afterAll(() => {
    if (tmpDir) {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('validates adminPathSchema and route helpers', () => {
    expect(adminPathSchema.parse('console-8f3a')).toBe('/console-8f3a');
    expect(adminPathSchema.parse('/ops/panel-9x/')).toBe('/ops/panel-9x');
    expect(adminPathSchema.safeParse('/').success).toBe(false);
    expect(adminPathSchema.safeParse('/api/test').success).toBe(false);
    expect(adminPathSchema.safeParse('/pay/test').success).toBe(false);
    expect(adminPathSchema.safeParse('/ops/login').success).toBe(false);
    expect(adminPathSchema.safeParse('/admin.php').success).toBe(false);

    expect(isAdminPagePath('/p-secret88', '/p-secret88')).toBe(true);
    expect(isAdminPagePath('/p-secret88/', '/p-secret88')).toBe(true);
    expect(isAdminPagePath('/p-secret88/orders', '/p-secret88')).toBe(true);
    expect(isAdminPagePath('/p-secret88/login', '/p-secret88')).toBe(true);
    expect(isAdminPagePath('/p-secret88/unknown', '/p-secret88')).toBe(false);
    expect(isAdminPagePath('/admin', '/p-secret88')).toBe(false);

    expect(extractCandidateAdminBase('/p-secret88/orders')).toBe('/p-secret88');
    expect(extractCandidateAdminBase('/ops/panel/login')).toBe('/ops/panel');
    expect(extractCandidateAdminBase('/pay/SE123')).toBeNull();
    expect(extractCandidateAdminBase('/robots.txt')).toBeNull();
  });

  it('serves landing page on / without leaking adminPath, and hides /admin with 404', async () => {
    const app = createApp({
      staticDir: tmpDir,
      loadSiteSettings: async () => baseSite,
    });

    const rootRes = await app.request('/');
    expect(rootRes.status).toBe(200);
    const rootHtml = await rootRes.text();
    expect(rootHtml).toContain('<meta name="se-root-mode" content="landing" />');
    expect(rootHtml).not.toContain('se-admin-base');
    expect(rootHtml).not.toContain('p-secret88');

    const oldAdminRes = await app.request('/admin');
    expect(oldAdminRes.status).toBe(404);
    const oldAdminHtml = await oldAdminRes.text();
    expect(oldAdminHtml).not.toContain('se-admin-base');
    expect(oldAdminHtml).not.toContain('p-secret88');

    const customAdminRes = await app.request('/p-secret88/orders');
    expect(customAdminRes.status).toBe(200);
    expect(customAdminRes.headers.get('cache-control')).toBe('no-store');
    expect(customAdminRes.headers.get('x-robots-tag')).toContain('noindex');
    const customAdminHtml = await customAdminRes.text();
    expect(customAdminHtml).toContain('<meta name="se-admin-base" content="/p-secret88" />');

    const brandingRes = await app.request('/api/site/branding');
    expect(brandingRes.status).toBe(200);
    const brandingBody = (await brandingRes.json()) as Record<string, unknown>;
    expect(brandingBody.rootPageMode).toBe('landing');
    expect(brandingBody.adminPath).toBeUndefined();
  });

  it('supports redirect and not_found root page modes', async () => {
    const redirectApp = createApp({
      staticDir: tmpDir,
      loadSiteSettings: async () => ({
        ...baseSite,
        rootPageMode: 'redirect',
        rootRedirectUrl: 'https://shop.example.com',
      }),
    });

    const redirectRes = await redirectApp.request('/');
    expect(redirectRes.status).toBe(302);
    expect(redirectRes.headers.get('location')).toBe('https://shop.example.com');
    expect(redirectRes.headers.get('cache-control')).toBe('no-store');

    const notFoundApp = createApp({
      staticDir: tmpDir,
      loadSiteSettings: async () => ({
        ...baseSite,
        rootPageMode: 'not_found',
      }),
    });

    const nfRes = await notFoundApp.request('/');
    expect(nfRes.status).toBe(404);
    const nfHtml = await nfRes.text();
    expect(nfHtml).toContain('<meta name="se-root-mode" content="not_found" />');
    expect(nfHtml).not.toContain('se-admin-base');
  });

  it('protects unauthenticated admin auth endpoints behind X-Admin-Entry header', async () => {
    const app = createApp({
      staticDir: tmpDir,
      loadSiteSettings: async () => baseSite,
    });

    const noHeaderStatus = await app.request('/api/admin/auth/status');
    expect(noHeaderStatus.status).toBe(404);

    const wrongHeaderStatus = await app.request('/api/admin/auth/status', {
      headers: { 'X-Admin-Entry': '/admin' },
    });
    expect(wrongHeaderStatus.status).toBe(404);

    const wrongHeaderTotp = await app.request('/api/admin/auth/totp', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Admin-Entry': '/admin' },
      body: JSON.stringify({}),
    });
    expect(wrongHeaderTotp.status).toBe(404);

    const validHeaderTotp = await app.request('/api/admin/auth/totp', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Admin-Entry': '/p-secret88' },
      body: JSON.stringify({}),
    });
    // Passed the entry guard and hit TOTP validation (400 missing code instead of 404).
    expect(validHeaderTotp.status).toBe(400);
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
