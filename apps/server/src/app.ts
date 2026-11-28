import fs from 'node:fs';
import path from 'node:path';
import { serveStatic } from '@hono/node-server/serve-static';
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
import { webhookRoutes } from './routes/webhook.routes.js';

export function createApp(options?: { staticDir?: string }) {
  const app = new Hono();

  app.use('*', securityHeadersMiddleware);

  app.get('/healthz', (c) => c.json({ ok: true, ts: new Date().toISOString() }));

  // Built-in sink for admin test orders so simulate-order notifications succeed cleanly.
  app.all('/api/test-notify-sink', (c) => c.text('success'));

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
    app.get('*', (c) => {
      if (c.req.path.startsWith('/api/')) {
        return c.json({ error: 'Not Found' }, 404);
      }
      if (fs.existsSync(indexHtmlPath)) {
        return c.html(fs.readFileSync(indexHtmlPath, 'utf8'));
      }
      return c.text('Frontend build not found', 404);
    });
  }

  return app;
}
