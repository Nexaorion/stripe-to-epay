import { Hono } from 'hono';
import {
  buildPublicSiteBranding,
  getSiteSettings,
  parseIconDataUrl,
} from '../services/settings.service.js';

export const siteRoutes = new Hono();

siteRoutes.get('/api/site/branding', async (c) => {
  const site = await getSiteSettings();
  c.header('Cache-Control', 'no-cache');
  return c.json(buildPublicSiteBranding(site));
});

siteRoutes.get('/api/site/icon/:theme', async (c) => {
  const theme = c.req.param('theme');
  if (theme !== 'light' && theme !== 'dark') {
    return c.notFound();
  }

  const site = await getSiteSettings();
  const raw = (theme === 'dark' ? site.siteIconDark : site.siteIconLight).trim();
  if (!raw) {
    return c.notFound();
  }

  if (raw.startsWith('data:')) {
    const parsed = parseIconDataUrl(raw);
    if (!parsed) {
      return c.notFound();
    }
    const cacheControl = c.req.query('v')
      ? 'public, max-age=31536000, immutable'
      : 'public, max-age=300';

    c.header('Content-Type', parsed.mimeType);
    c.header('Cache-Control', cacheControl);
    if (parsed.mimeType === 'image/svg+xml') {
      c.header('Content-Security-Policy', 'sandbox');
    }
    return c.body(new Uint8Array(parsed.buffer), 200);
  }

  return c.redirect(raw, 302);
});
