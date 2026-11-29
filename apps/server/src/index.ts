import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { serve } from '@hono/node-server';
import { createApp } from './app.js';
import { ensureDatabaseReady } from './db/index.js';
import { seedInitialData } from './db/seed.js';
import { getEnv } from './env.js';
import { startNotifyRetryWorker } from './services/notify.service.js';
import { getSiteSettings } from './services/settings.service.js';

function loadDotEnvIfPresent() {
  const candidates = [
    path.resolve(process.cwd(), '.env'),
    path.resolve(process.cwd(), '../../.env'),
  ];
  for (const file of candidates) {
    if (!fs.existsSync(file)) continue;
    const lines = fs.readFileSync(file, 'utf8').split(/\r?\n/);
    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('#')) continue;
      const idx = trimmed.indexOf('=');
      if (idx <= 0) continue;
      const key = trimmed.slice(0, idx).trim();
      let val = trimmed.slice(idx + 1).trim();
      if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
        val = val.slice(1, -1);
      }
      if (!(key in process.env)) {
        process.env[key] = val;
      }
    }
    break;
  }
}

async function main() {
  loadDotEnvIfPresent();
  const env = getEnv();
  if (env.usingFallbackEncryptionKey) {
    console.warn(
      '[SECURITY WARNING] APP_ENCRYPTION_KEY is not set; using key derived from ADMIN_OTP_SECRET. Set a dedicated 32-byte hex APP_ENCRYPTION_KEY to enable safe TOTP rotation.',
    );
  }

  await ensureDatabaseReady();
  await seedInitialData();
  const site = await getSiteSettings();

  const currentDir = path.dirname(fileURLToPath(import.meta.url));
  const staticCandidates = [
    path.resolve(currentDir, '../public'),
    path.resolve(currentDir, '../../web/dist'),
  ];
  const staticDir = staticCandidates.find((p) => fs.existsSync(path.join(p, 'index.html')));

  const app = createApp({ staticDir });
  const worker = startNotifyRetryWorker();

  const server = serve({
    fetch: app.fetch,
    port: env.port,
    hostname: '0.0.0.0',
  });

  console.info(`Stripe-to-Epay listening on http://0.0.0.0:${env.port}`);
  console.info(`Admin console entry: ${site.publicUrl}${site.adminPath}`);
  console.info(
    `Root page mode: ${site.rootPageMode}${site.rootPageMode === 'redirect' && site.rootRedirectUrl ? ` -> ${site.rootRedirectUrl}` : ''}`,
  );

  const shutdown = () => {
    clearInterval(worker);
    server.close();
    process.exit(0);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

main().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
