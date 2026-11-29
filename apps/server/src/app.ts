import fs from 'node:fs';
import path from 'node:path';
import { serveStatic } from '@hono/node-server/serve-static';
import {
  isAdminPagePath,
  isSelfRootRedirect,
  type PublicSiteBranding,
  type SiteSettingsInput,
  type StripeSettingsInput,
} from '@stripe-to-epay/shared';
import { Hono, type MiddlewareHandler } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { verifyTestNotifySinkToken } from './lib/url-security.js';
import { securityHeadersMiddleware } from './middleware/csp.js';
import { createAdminAuthRoutes } from './routes/admin/auth.routes.js';
import { adminDashboardRoutes } from './routes/admin/dashboard.routes.js';
import { adminFeeRuleRoutes } from './routes/admin/fee-rules.routes.js';
import { adminMiscRoutes } from './routes/admin/logs-settings.routes.js';
import { adminMerchantRoutes } from './routes/admin/merchants.routes.js';
import { adminOrderRoutes } from './routes/admin/orders.routes.js';
import { adminStripeRoutes } from './routes/admin/stripe.routes.js';
import { cashierRoutes } from './routes/cashier.routes.js';
import { epayV1Routes } from './routes/epay-v1.routes.js';
import { epayV2Routes } from './routes/epay-v2.routes.js';
import { createSiteRoutes } from './routes/site.routes.js';
import { webhookRoutes } from './routes/webhook.routes.js';
import { buildPublicSiteBranding, getSiteSettings, getStripeSettings } from './services/settings.service.js';

const CASHIER_PAGE_REGEX = /^\/pay\/[^/]+(?:\/return)?\/?$/;

const BODY_LIMIT_64KB = 64 * 1024;
const BODY_LIMIT_1MB = 1024 * 1024;
const BODY_LIMIT_2MB = 2 * 1024 * 1024;

function resolveBodyLimitBytes(reqPath: string): number {
  if (
    reqPath === '/submit.php' ||
    reqPath === '/mapi.php' ||
    reqPath === '/api.php' ||
    reqPath.startsWith('/api/pay/') ||
    reqPath.startsWith('/api/merchant/') ||
    reqPath.startsWith('/api/cashier/')
  ) {
    return BODY_LIMIT_64KB;
  }
  if (reqPath === '/api/webhooks/stripe' || reqPath === '/api/admin/settings/site') {
    return BODY_LIMIT_2MB;
  }
  return BODY_LIMIT_1MB;
}

const bodyLimit64Kb = bodyLimit({
  maxSize: BODY_LIMIT_64KB,
  onError: (c) =>
    c.req.path === '/submit.php'
      ? c.text('Payload Too Large', 413)
      : c.json({ error: '请求体过大' }, 413),
});
const bodyLimit1Mb = bodyLimit({
  maxSize: BODY_LIMIT_1MB,
  onError: (c) => c.json({ error: '请求体过大' }, 413),
});
const bodyLimit2Mb = bodyLimit({
  maxSize: BODY_LIMIT_2MB,
  onError: (c) => c.json({ error: '请求体过大' }, 413),
});

const dynamicBodyLimitMiddleware: MiddlewareHandler = async (c, next) => {
  const limit = resolveBodyLimitBytes(c.req.path);
  if (limit === BODY_LIMIT_64KB) return bodyLimit64Kb(c, next);
  if (limit === BODY_LIMIT_2MB) return bodyLimit2Mb(c, next);
  return bodyLimit1Mb(c, next);
};

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function injectSiteBrandingHtml(
  html: string,
  branding: PublicSiteBranding,
  options?: { adminBase?: string; preloadStripeJs?: boolean; advancedFraudSignals?: boolean },
): string {
  const effectiveTitle = branding.siteTitle || branding.siteName || 'Stripe Epay Gateway';
  let result = html.replace(/<title>[\s\S]*?<\/title>/i, () => `<title>${escapeHtml(effectiveTitle)}</title>`);

  const light = branding.iconLightUrl.trim();
  const dark = branding.iconDarkUrl.trim();
  if (light && dark) {
    const iconLinks = [
      `<link rel="icon" href="${escapeHtml(light)}" media="(prefers-color-scheme: light)" />`,
      `<link rel="icon" href="${escapeHtml(dark)}" media="(prefers-color-scheme: dark)" />`,
    ].join('\n    ');
    result = result.replace(/<link\s+rel="icon"[^>]*\/?>/i, () => iconLinks);
  } else if (light || dark) {
    const single = light || dark;
    result = result.replace(
      /<link\s+rel="icon"[^>]*\/?>/i,
      () => `<link rel="icon" href="${escapeHtml(single)}" />`,
    );
  }

  const headInjections = [
    `<meta name="se-root-mode" content="${escapeHtml(branding.rootPageMode || 'landing')}" />`,
  ];
  if (options?.adminBase) {
    headInjections.push(`<meta name="se-admin-base" content="${escapeHtml(options.adminBase)}" />`);
  }
  if (options?.preloadStripeJs) {
    const stripeJsSrc =
      options.advancedFraudSignals === false
        ? 'https://js.stripe.com/endive/stripe.js?advancedFraudSignals=false'
        : 'https://js.stripe.com/endive/stripe.js';
    headInjections.push(`<script async src="${stripeJsSrc}"></script>`);
  }
  result = result.replace(/<\/head>/i, () => `    ${headInjections.join('\n    ')}\n  </head>`);

  return result;
}

export function createApp(options?: {
  staticDir?: string;
  loadSiteSettings?: () => Promise<SiteSettingsInput>;
  loadStripeSettings?: () => Promise<Pick<StripeSettingsInput, 'advancedFraudSignalsEnabled'>>;
}) {
  const app = new Hono();
  const loadSiteSettings = options?.loadSiteSettings ?? getSiteSettings;
  const loadStripeSettings = options?.loadStripeSettings ?? getStripeSettings;

  async function resolveAdvancedFraudSignals(): Promise<boolean> {
    try {
      const stripeSettings = await loadStripeSettings();
      return stripeSettings.advancedFraudSignalsEnabled !== false;
    } catch {
      return true;
    }
  }

  app.use('*', securityHeadersMiddleware);
  app.use('*', dynamicBodyLimitMiddleware);

  app.get('/healthz', (c) => c.json({ ok: true, ts: new Date().toISOString() }));

  // Built-in signed sink for admin test orders so simulate-order notifications succeed cleanly.
  app.all('/api/test-notify-sink', async (c) => {
    const url = new URL(c.req.url);
    const sinkToken = url.searchParams.get('sink_token');
    let outTradeNo = url.searchParams.get('out_trade_no') ?? '';
    if (!outTradeNo && c.req.method === 'POST') {
      const form = (await c.req.parseBody().catch(() => ({}))) as Record<string, unknown>;
      if (typeof form.out_trade_no === 'string') {
        outTradeNo = form.out_trade_no;
      }
    }
    try {
      if (!outTradeNo || !verifyTestNotifySinkToken(outTradeNo, sinkToken)) {
        return c.json({ error: 'Not Found' }, 404);
      }
    } catch {
      return c.json({ error: 'Not Found' }, 404);
    }
    return c.text('success');
  });

  app.route('/', createSiteRoutes(loadSiteSettings));
  app.route('/', epayV1Routes);
  app.route('/', epayV2Routes);
  app.route('/', cashierRoutes);
  app.route('/', webhookRoutes);

  app.route('/api/admin/auth', createAdminAuthRoutes(loadSiteSettings));
  app.route('/api/admin/dashboard', adminDashboardRoutes);
  app.route('/api/admin/merchants', adminMerchantRoutes);
  app.route('/api/admin/orders', adminOrderRoutes);
  app.route('/api/admin/fee-rules', adminFeeRuleRoutes);
  app.route('/api/admin/stripe', adminStripeRoutes);
  app.route('/api/admin', adminMiscRoutes);

  if (options?.staticDir && fs.existsSync(options.staticDir)) {
    const absRoot = path.resolve(options.staticDir);
    const relRoot = path.relative(process.cwd(), absRoot).replace(/\\/g, '/') || '.';
    app.use('/assets/*', serveStatic({ root: relRoot }));
    app.use('/favicon.svg', serveStatic({ root: relRoot }));
    app.use('/theme-init.js', serveStatic({ root: relRoot }));

    const indexHtmlPath = path.join(absRoot, 'index.html');
    app.get('*', async (c) => {
      if (c.req.path.startsWith('/api/')) {
        return c.json({ error: 'Not Found' }, 404);
      }
      if (!fs.existsSync(indexHtmlPath)) {
        return c.text('Frontend build not found', 404);
      }

      const rawHtml = fs.readFileSync(indexHtmlPath, 'utf8');
      const reqPath = c.req.path;
      let site: SiteSettingsInput;
      try {
        site = await loadSiteSettings();
      } catch {
        if (CASHIER_PAGE_REGEX.test(reqPath)) {
          c.header('Cache-Control', 'no-store');
          c.header('X-Robots-Tag', 'noindex, nofollow');
          return c.html(rawHtml);
        }
        c.header('Cache-Control', 'no-store');
        return c.text('Service Unavailable', 503);
      }

      const branding = buildPublicSiteBranding(site);

      if (reqPath === '/') {
        const redirectTarget = site.rootRedirectUrl.trim();
        if (
          site.rootPageMode === 'redirect' &&
          redirectTarget &&
          !isSelfRootRedirect(redirectTarget, site.publicUrl)
        ) {
          c.header('Cache-Control', 'no-store');
          return c.redirect(redirectTarget, 302);
        }
        if (site.rootPageMode === 'not_found') {
          c.header('Cache-Control', 'no-store');
          c.header('X-Robots-Tag', 'noindex, nofollow');
          return c.html(injectSiteBrandingHtml(rawHtml, branding), 404);
        }
        const advancedFraudSignals = await resolveAdvancedFraudSignals();
        c.header('Cache-Control', 'no-cache');
        return c.html(
          injectSiteBrandingHtml(rawHtml, branding, {
            preloadStripeJs: true,
            advancedFraudSignals,
          }),
          200,
        );
      }

      if (CASHIER_PAGE_REGEX.test(reqPath)) {
        const advancedFraudSignals = await resolveAdvancedFraudSignals();
        c.header('Cache-Control', 'no-store');
        c.header('X-Robots-Tag', 'noindex, nofollow');
        return c.html(
          injectSiteBrandingHtml(rawHtml, branding, {
            preloadStripeJs: true,
            advancedFraudSignals,
          }),
          200,
        );
      }

      if (isAdminPagePath(reqPath, site.adminPath)) {
        c.header('Cache-Control', 'no-store');
        c.header('X-Robots-Tag', 'noindex, nofollow');
        return c.html(injectSiteBrandingHtml(rawHtml, branding, { adminBase: site.adminPath }), 200);
      }

      c.header('Cache-Control', 'no-store');
      c.header('X-Robots-Tag', 'noindex, nofollow');
      return c.html(injectSiteBrandingHtml(rawHtml, branding), 404);
    });
  }

  return app;
}
