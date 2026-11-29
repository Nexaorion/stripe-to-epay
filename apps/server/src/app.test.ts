import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  adminPathSchema,
  extractCandidateAdminBase,
  isAdminPagePath,
  isSelfRootRedirect,
  normalizeOptionalEmail,
  siteIconSchema,
  siteSettingsSchema,
  stripeSettingsSchema,
  type SiteSettingsInput,
} from '@stripe-to-epay/shared';
import { Hono } from 'hono';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { createApp, injectSiteBrandingHtml } from './app.js';
import { decryptSecret, encryptSecret, sha256Hex } from './lib/crypto.js';
import { buildTestNotifySinkToken } from './lib/url-security.js';
import {
  checkAuthRateLimit,
  checkEntryProbeRateLimit,
  createRequireAdminEntry,
  getClientIp,
  resetAuthRateLimit,
  resetEntryProbeRateLimits,
} from './middleware/admin-auth.js';
import { buildPublicSiteBranding, parseIconDataUrl } from './services/settings.service.js';

describe('app routes and crypto', () => {
  const app = createApp();

  it('serves /healthz with hardened CSP and security headers without script unsafe-inline', async () => {
    const res = await app.request('https://pay.example.com/healthz');
    expect(res.status).toBe(200);
    const body = (await res.json()) as { ok: boolean };
    expect(body.ok).toBe(true);
    const csp = res.headers.get('content-security-policy') || '';
    expect(csp).toContain('https://*.stripe.com');
    expect(csp).toContain('https://m.stripe.network');
    expect(csp).toContain('https://*.js.stripe.com');
    expect(csp).toContain('https://hcaptcha.com');
    expect(csp).toContain('https://*.hcaptcha.com');
    expect(csp).toContain("frame-ancestors 'none'");
    const scriptSrc = csp.split(';').find((d) => d.trim().startsWith('script-src')) ?? '';
    expect(scriptSrc).not.toContain('unsafe-inline');
    expect(res.headers.get('x-frame-options')).toBe('DENY');
    expect(res.headers.get('strict-transport-security')).toContain('max-age=');
  });

  it('enforces per-route request body size limits', async () => {
    const oversizedMapi = await app.request('/mapi.php', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ pid: '1001', pad: 'x'.repeat(70 * 1024) }),
    });
    expect(oversizedMapi.status).toBe(413);

    const oversizedWebhook = await app.request('/api/webhooks/stripe', {
      method: 'POST',
      headers: { 'stripe-signature': 't=1,v1=abc' },
      body: 'x'.repeat(2 * 1024 * 1024 + 128),
    });
    expect(oversizedWebhook.status).toBe(413);
  });

  it('rejects GET /api.php and key passed in URL query string', async () => {
    const getRes = await app.request('/api.php?act=query&pid=1001&key=secret');
    expect(getRes.status).toBe(405);

    const queryKeyRes = await app.request('/api.php?key=secret', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: 'act=query&pid=1001',
    });
    expect(queryKeyRes.status).toBe(400);
  });

  it('protects /api/test-notify-sink behind an HMAC token', async () => {
    const prevOtp = process.env.ADMIN_OTP_SECRET;
    const prevDb = process.env.DATABASE_URL;
    process.env.ADMIN_OTP_SECRET = 'KZXW6YTBOI6W23TPNVSXG43PNU2DKZ3J';
    process.env.DATABASE_URL = 'postgresql://u:p@localhost:5432/epay';
    try {
      const missingRes = await app.request('/api/test-notify-sink?out_trade_no=TEST123');
      expect(missingRes.status).toBe(404);

      const badRes = await app.request('/api/test-notify-sink?out_trade_no=TEST123&sink_token=deadbeef');
      expect(badRes.status).toBe(404);

      const validToken = buildTestNotifySinkToken('TEST123');
      const okRes = await app.request(
        `/api/test-notify-sink?out_trade_no=TEST123&sink_token=${encodeURIComponent(validToken)}`,
      );
      expect(okRes.status).toBe(200);
      expect(await okRes.text()).toBe('success');
    } finally {
      if (prevOtp === undefined) delete process.env.ADMIN_OTP_SECRET;
      else process.env.ADMIN_OTP_SECRET = prevOtp;
      if (prevDb === undefined) delete process.env.DATABASE_URL;
      else process.env.DATABASE_URL = prevDb;
    }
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

  it('rejects self-referencing rootRedirectUrl in schema and avoids loop at runtime', async () => {
    expect(isSelfRootRedirect('https://pay.example.com/', 'https://pay.example.com')).toBe(true);
    expect(isSelfRootRedirect('https://shop.example.com/', 'https://pay.example.com')).toBe(false);

    const selfLoopResult = siteSettingsSchema.safeParse({
      siteName: 'Acme Pay',
      publicUrl: 'https://pay.example.com',
      orderExpireMinutes: 30,
      feeLineItemDefaultLabel: '手续费',
      rootPageMode: 'redirect',
      rootRedirectUrl: 'https://pay.example.com/',
    });
    expect(selfLoopResult.success).toBe(false);
    expect(selfLoopResult.error?.issues[0]?.path).toEqual(['rootRedirectUrl']);

    const validExternalResult = siteSettingsSchema.safeParse({
      siteName: 'Acme Pay',
      publicUrl: 'https://pay.example.com',
      orderExpireMinutes: 30,
      feeLineItemDefaultLabel: '手续费',
      rootPageMode: 'redirect',
      rootRedirectUrl: 'https://shop.example.com/',
    });
    expect(validExternalResult.success).toBe(true);

    const selfRedirectApp = createApp({
      staticDir: tmpDir,
      loadSiteSettings: async () => ({
        ...baseSite,
        rootPageMode: 'redirect',
        rootRedirectUrl: 'https://pay.example.com/',
      }),
    });
    const res = await selfRedirectApp.request('/');
    expect(res.status).not.toBe(302);
  });

  it('returns uncached 503 on / and unknown routes when settings fail to load, keeping cashier fallback', async () => {
    const failingApp = createApp({
      staticDir: tmpDir,
      loadSiteSettings: async () => {
        throw new Error('DB down');
      },
    });

    const rootRes = await failingApp.request('/');
    expect(rootRes.status).toBe(503);
    expect(rootRes.headers.get('cache-control')).toBe('no-store');

    const otherRes = await failingApp.request('/admin');
    expect(otherRes.status).toBe(503);
    expect(otherRes.headers.get('cache-control')).toBe('no-store');

    const cashierRes = await failingApp.request('/pay/SE202611290001');
    expect(cashierRes.status).toBe(200);
    expect(cashierRes.headers.get('x-robots-tag')).toContain('noindex');
    expect(await cashierRes.text()).toContain('<div id="app"></div>');
  });
});

describe('admin entry middleware rate limit and trusted proxy IP resolution', () => {
  afterEach(() => {
    resetEntryProbeRateLimits();
    resetAuthRateLimit('203.0.113.10');
    vi.useRealTimers();
  });

  it('rejects missing headers and applies probe rate limit before calling loadSiteSettings', async () => {
    resetEntryProbeRateLimits();
    let settingsLoads = 0;
    const guard = createRequireAdminEntry(async () => {
      settingsLoads += 1;
      return { adminPath: '/p-secret88' };
    });

    const app = new Hono();
    app.get('/probe', guard, (c) => c.json({ ok: true }));

    const missingRes = await app.request('/probe');
    expect(missingRes.status).toBe(404);
    expect(settingsLoads).toBe(0);

    for (let i = 0; i < 30; i += 1) {
      const res = await app.request('/probe', {
        headers: { 'X-Admin-Entry': '/wrong-path' },
      });
      expect(res.status).toBe(404);
    }
    expect(settingsLoads).toBe(30);

    const limitedRes = await app.request('/probe', {
      headers: { 'X-Admin-Entry': '/wrong-path' },
    });
    expect(limitedRes.status).toBe(429);
    expect(settingsLoads).toBe(30);

    // Auth credential-attempt budget remains independent from the probe limit.
    expect(checkAuthRateLimit('unknown')).toBe(true);
  });

  it('purges all expired probe buckets regardless of which key is requested next', () => {
    vi.useFakeTimers();
    const initialTime = new Date('2026-11-29T12:00:00Z');
    vi.setSystemTime(initialTime);
    resetEntryProbeRateLimits();

    for (let i = 0; i < 5; i += 1) {
      expect(checkEntryProbeRateLimit('198.51.100.1', 5, 1000)).toBe(true);
    }
    expect(checkEntryProbeRateLimit('198.51.100.1', 5, 1000)).toBe(false);

    vi.advanceTimersByTime(1500);
    // Requesting a completely different IP cleans expired entries too.
    expect(checkEntryProbeRateLimit('198.51.100.2', 5, 1000)).toBe(true);

    // Rewind to initial timestamp: if client A's expired bucket were still retained, it would be blocked.
    vi.setSystemTime(initialTime);
    for (let i = 0; i < 5; i += 1) {
      expect(checkEntryProbeRateLimit('198.51.100.1', 5, 1000)).toBe(true);
    }
    expect(checkEntryProbeRateLimit('198.51.100.1', 5, 1000)).toBe(false);
  });

  it('uses connection peer for direct traffic and honors forwarded headers only from trusted proxies', async () => {
    const app = new Hono();
    app.get('/ip-direct', (c) => c.text(getClientIp(c, [])));
    app.get('/ip-trusted', (c) => c.text(getClientIp(c, ['10.0.0.0/8', 'loopback'])));
    app.get('/ip-invalid-cidr', (c) => c.text(getClientIp(c, ['10.0.0.0/', '10.0.0.0/0x8', '10.0.0.0/ 8'])));
    app.get('/ip-edge-cidr', (c) => c.text(getClientIp(c, ['0.0.0.0/0', '10.0.0.2/32'])));

    const spoofedDirectRes = await app.request(
      '/ip-direct',
      { headers: { 'X-Forwarded-For': '1.2.3.4', 'X-Real-IP': '5.6.7.8' } },
      { incoming: { socket: { remoteAddress: '203.0.113.10', remotePort: 12345, remoteFamily: 'IPv4' } } },
    );
    expect(await spoofedDirectRes.text()).toBe('203.0.113.10');

    const untrustedProxyRes = await app.request(
      '/ip-trusted',
      { headers: { 'X-Forwarded-For': '1.2.3.4' } },
      { incoming: { socket: { remoteAddress: '203.0.113.10', remotePort: 12345, remoteFamily: 'IPv4' } } },
    );
    expect(await untrustedProxyRes.text()).toBe('203.0.113.10');

    const invalidCidrRes = await app.request(
      '/ip-invalid-cidr',
      { headers: { 'X-Forwarded-For': '1.2.3.4' } },
      { incoming: { socket: { remoteAddress: '10.0.0.2', remotePort: 12345, remoteFamily: 'IPv4' } } },
    );
    expect(await invalidCidrRes.text()).toBe('10.0.0.2');

    const edgeCidrZeroRes = await app.request(
      '/ip-edge-cidr',
      { headers: { 'X-Real-IP': '198.51.100.44' } },
      { incoming: { socket: { remoteAddress: '203.0.113.10', remotePort: 12345, remoteFamily: 'IPv4' } } },
    );
    expect(await edgeCidrZeroRes.text()).toBe('198.51.100.44');

    const edgeCidrExactRes = await app.request(
      '/ip-edge-cidr',
      { headers: { 'X-Real-IP': '198.51.100.55' } },
      { incoming: { socket: { remoteAddress: '10.0.0.2', remotePort: 12345, remoteFamily: 'IPv4' } } },
    );
    expect(await edgeCidrExactRes.text()).toBe('198.51.100.55');

    const trustedXffRes = await app.request(
      '/ip-trusted',
      { headers: { 'X-Forwarded-For': '9.9.9.9, 198.51.100.22, 10.0.0.5' } },
      { incoming: { socket: { remoteAddress: '::ffff:127.0.0.1', remotePort: 12345, remoteFamily: 'IPv6' } } },
    );
    expect(await trustedXffRes.text()).toBe('198.51.100.22');

    const trustedRealIpRes = await app.request(
      '/ip-trusted',
      { headers: { 'X-Real-IP': '198.51.100.33', 'X-Forwarded-For': '9.9.9.9' } },
      { incoming: { socket: { remoteAddress: '10.0.0.2', remotePort: 12345, remoteFamily: 'IPv4' } } },
    );
    expect(await trustedRealIpRes.text()).toBe('198.51.100.33');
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

describe('Stripe Radar preloading and settings schema', () => {
  let tmpDir = '';

  const baseSite: SiteSettingsInput = {
    siteName: 'Acme Pay',
    siteTitle: 'Acme Pay Gateway',
    siteIconLight: '',
    siteIconDark: '',
    publicUrl: 'https://pay.example.com',
    orderExpireMinutes: 30,
    feeLineItemDefaultLabel: '手续费',
    adminPath: '/p-radar88',
    rootPageMode: 'landing',
    rootRedirectUrl: '',
  };

  beforeAll(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'se-radar-test-'));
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

  it('injects Stripe.js into cashier and landing pages according to advancedFraudSignalsEnabled, never into admin pages', async () => {
    const enabledApp = createApp({
      staticDir: tmpDir,
      loadSiteSettings: async () => baseSite,
      loadStripeSettings: async () => ({ advancedFraudSignalsEnabled: true }),
    });

    const cashierHtml = await (await enabledApp.request('/pay/SE202611290001')).text();
    expect(cashierHtml).toContain('<script async src="https://js.stripe.com/endive/stripe.js"></script>');

    const landingHtml = await (await enabledApp.request('/')).text();
    expect(landingHtml).toContain('<script async src="https://js.stripe.com/endive/stripe.js"></script>');

    const adminHtml = await (await enabledApp.request('/p-radar88/orders')).text();
    expect(adminHtml).not.toContain('js.stripe.com');

    const disabledApp = createApp({
      staticDir: tmpDir,
      loadSiteSettings: async () => baseSite,
      loadStripeSettings: async () => ({ advancedFraudSignalsEnabled: false }),
    });
    const disabledCashierHtml = await (await disabledApp.request('/pay/SE202611290001')).text();
    expect(disabledCashierHtml).toContain(
      '<script async src="https://js.stripe.com/endive/stripe.js?advancedFraudSignals=false"></script>',
    );
  });

  it('provides Radar defaults and rejects blocking all card funding types or all card brands', () => {
    const valid = stripeSettingsSchema.parse({
      mode: 'test',
      inputCurrency: 'cny',
      settlementCurrency: 'usd',
      exchangeRateMode: 'auto',
      fixedExchangeRate: 0.14,
      rateMarkupPercent: 0,
      adaptivePricingEnabled: true,
      excludedPaymentMethodTypes: [],
      expressCheckoutEnabled: true,
      billingAddressCollection: 'auto',
      automaticTaxEnabled: false,
      appearanceTheme: 'stripe',
      accentColor: '#0f172a',
    });

    expect(valid.advancedFraudSignalsEnabled).toBe(true);
    expect(valid.showFraudPrivacyNotice).toBe(true);
    expect(valid.customerCreation).toBe('if_required');
    expect(valid.cardRequestThreeDSecure).toBe('automatic');
    expect(valid.cardFundingTypesBlocked).toEqual([]);
    expect(valid.cardBrandsBlocked).toEqual([]);
    expect(valid.holdNotifyOnRadarReview).toBe(false);
    expect(valid.autoRefundOnEarlyFraudWarning).toBe(false);

    const allFundingBlocked = stripeSettingsSchema.safeParse({
      ...valid,
      cardFundingTypesBlocked: ['credit', 'debit', 'prepaid'],
    });
    expect(allFundingBlocked.success).toBe(false);

    const allBrandsBlocked = stripeSettingsSchema.safeParse({
      ...valid,
      cardBrandsBlocked: ['visa', 'mastercard', 'american_express', 'discover_global_network'],
    });
    expect(allBrandsBlocked.success).toBe(false);
  });
});
