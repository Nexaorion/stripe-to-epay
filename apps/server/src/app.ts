import fs from 'node:fs';
import path from 'node:path';
import { serveStatic } from '@hono/node-server/serve-static';
import type { PublicSiteBranding } from '@stripe-to-epay/shared';
import { Hono } from 'hono';
import { securityHeadersMiddleware } from './middleware/csp.js';
import { adminAuthRoutes } from './routes/admin/auth.routes.js';
import { adminDashboardRoutes } from './routes/admin/dashboard.routes.js';
import { adminFeeRuleRoutes } from './routes/admin/fee-rules.routes.js';
import { adminMiscRoutes } from './routes/admin/logs-settings.routes.js';
import { adminMerchantRoutes } from './routes/admin/merchants.routes.js';
import { adminOrderRoutes } from './routes/admin/orders.routes.js';
import { adminStripeRoutes } from './routes/admin/stripe.routes.js';
import { cashierRoutes } from './routes/cashier.routes.js';
import { epayV1Routes } from './routes/epay-v1.routes.js';
import { epayV2Routes } from './routes/epay-v2.routes.js';
import { siteRoutes } from './routes/site.routes.js';
import { webhookRoutes } from './routes/webhook.routes.js';
import { buildPublicSiteBranding, getSiteSettings } from './services/settings.service.js';

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function injectSiteBrandingHtml(html: string, branding: PublicSiteBranding): string {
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

  return result;
}

export function createApp(options?: { staticDir?: string }) {
  const app = new Hono();

  app.use('*', securityHeadersMiddleware);

  app.get('/healthz', (c) => c.json({ ok: true, ts: new Date().toISOString() }));

  // Built-in sink for admin test orders so simulate-order notifications succeed cleanly.
  app.all('/api/test-notify-sink', (c) => c.text('success'));

  app.route('/', siteRoutes);
  app.route('/', epayV1Routes);
  app.route('/', epayV2Routes);
  app.route('/', cashierRoutes);
  app.route('/', webhookRoutes);

  app.route('/api/admin/auth', adminAuthRoutes);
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

    const indexHtmlPath = path.join(absRoot, 'index.html');
    app.get('*', async (c) => {
      if (c.req.path.startsWith('/api/')) {
        return c.json({ error: 'Not Found' }, 404);
      }
      if (fs.existsSync(indexHtmlPath)) {
        const rawHtml = fs.readFileSync(indexHtmlPath, 'utf8');
        try {
          const site = await getSiteSettings();
          return c.html(injectSiteBrandingHtml(rawHtml, buildPublicSiteBranding(site)));
        } catch {
          return c.html(rawHtml);
        }
      }
      return c.text('Frontend build not found', 404);
    });
  }

  return app;
}
