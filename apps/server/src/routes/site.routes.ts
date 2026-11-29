import type { SiteSettingsInput } from '@stripe-to-epay/shared';
import { Hono } from 'hono';
import {
  buildPublicSiteBranding,
  getSiteSettings,
  parseIconDataUrl,
} from '../services/settings.service.js';

export function createSiteRoutes(loadSiteSettings: () => Promise<SiteSettingsInput> = getSiteSettings) {
  const routes = new Hono();

  routes.get('/api/site/branding', async (c) => {
    const site = await loadSiteSettings();
    c.header('Cache-Control', 'no-cache');
    return c.json(buildPublicSiteBranding(site));
  });

  routes.get('/api/site/icon/:theme', async (c) => {
    const theme = c.req.param('theme');
    if (theme !== 'light' && theme !== 'dark') {
      return c.notFound();
    }

    const site = await loadSiteSettings();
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

  return routes;
}

export const siteRoutes = createSiteRoutes();
