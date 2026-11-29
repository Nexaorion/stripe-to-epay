import fs from 'node:fs';
import path from 'node:path';
import { eq } from 'drizzle-orm';
import { getDb, getPool } from '../db/index.js';
import { merchants, orders, systemSettings } from '../db/schema.js';
import { getEnv } from '../env.js';
import { decryptSecret, encryptSecret, needsReEncryption } from '../lib/crypto.js';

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

async function runReencryption() {
  loadDotEnvIfPresent();
  const env = getEnv();
  console.info(`Re-encrypting stored secrets with active key ID ${env.encryptionKeyring[0]!.id}...`);

  const db = getDb();
  let updatedCount = 0;

  // 1. system_settings -> stripe_settings
  const [stripeRow] = await db
    .select()
    .from(systemSettings)
    .where(eq(systemSettings.key, 'stripe_settings'));
  if (stripeRow && stripeRow.valueJson && typeof stripeRow.valueJson === 'object') {
    const raw = { ...(stripeRow.valueJson as Record<string, unknown>) };
    const secretFields = ['testSecretKey', 'testWebhookSecret', 'liveSecretKey', 'liveWebhookSecret'];
    let changed = false;
    for (const field of secretFields) {
      const val = raw[field];
      if (typeof val === 'string' && val.startsWith('enc:')) {
        const cipher = val.slice(4);
        if (needsReEncryption(cipher)) {
          const plain = decryptSecret(cipher);
          raw[field] = `enc:${encryptSecret(plain)}`;
          changed = true;
        }
      }
    }
    if (changed) {
      await db
        .update(systemSettings)
        .set({ valueJson: raw, updatedAt: new Date() })
        .where(eq(systemSettings.key, 'stripe_settings'));
      updatedCount += 1;
    }
  }

  // 2. merchants.platformPrivateKeyEnc
  const merchantRows = await db
    .select({ id: merchants.id, platformPrivateKeyEnc: merchants.platformPrivateKeyEnc })
    .from(merchants);
  for (const m of merchantRows) {
    if (m.platformPrivateKeyEnc && needsReEncryption(m.platformPrivateKeyEnc)) {
      const plain = decryptSecret(m.platformPrivateKeyEnc);
      await db
        .update(merchants)
        .set({ platformPrivateKeyEnc: encryptSecret(plain), updatedAt: new Date() })
        .where(eq(merchants.id, m.id));
      updatedCount += 1;
    }
  }

  // 3. orders.stripeClientSecretEnc
  const orderRows = await db
    .select({ id: orders.id, stripeClientSecretEnc: orders.stripeClientSecretEnc })
    .from(orders);
  for (const o of orderRows) {
    if (o.stripeClientSecretEnc && needsReEncryption(o.stripeClientSecretEnc)) {
      const plain = decryptSecret(o.stripeClientSecretEnc);
      await db
        .update(orders)
        .set({ stripeClientSecretEnc: encryptSecret(plain), updatedAt: new Date() })
        .where(eq(orders.id, o.id));
      updatedCount += 1;
    }
  }

  console.info(`Re-encryption completed. Updated ${updatedCount} record(s).`);
  await getPool().end();
}

runReencryption().catch(async (err) => {
  console.error('Re-encryption failed:', err);
  await getPool().end().catch(() => undefined);
  process.exit(1);
});
