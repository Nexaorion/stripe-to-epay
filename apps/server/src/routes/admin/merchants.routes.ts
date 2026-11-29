import { desc, eq } from 'drizzle-orm';
import { Hono } from 'hono';
import { merchantWriteSchema } from '@stripe-to-epay/shared';
import { getDb } from '../../db/index.js';
import { merchants } from '../../db/schema.js';
import { encryptSecret, maskSecret, randomHex } from '../../lib/crypto.js';
import { generateRsaKeyPair } from '../../lib/epay-sign.js';
import {
  recordAdminAudit,
  requireAdminAuth,
  type AdminContextVariables,
} from '../../middleware/admin-auth.js';

export const adminMerchantRoutes = new Hono<{ Variables: AdminContextVariables }>();
adminMerchantRoutes.use('*', requireAdminAuth);

function serializeMerchant(
  m: typeof merchants.$inferSelect,
  options?: { includePlainMd5?: boolean },
) {
  return {
    id: m.id,
    pid: m.pid,
    name: m.name,
    md5KeyMasked: maskSecret(m.md5Key),
    ...(options?.includePlainMd5 ? { md5Key: m.md5Key } : {}),
    rsaPublicKey: m.rsaPublicKey ?? '',
    platformPublicKey: m.platformPublicKey,
    status: m.status,
    epayVersion: m.epayVersion,
    allowedDomains: m.allowedDomains ?? '',
    remark: m.remark ?? '',
    createdAt: m.createdAt.toISOString(),
    updatedAt: m.updatedAt.toISOString(),
  };
}

adminMerchantRoutes.get('/', async (c) => {
  const db = getDb();
  const rows = await db.select().from(merchants).orderBy(desc(merchants.createdAt));
  return c.json(rows.map((row) => serializeMerchant(row)));
});

adminMerchantRoutes.post('/:id/reveal-md5', async (c) => {
  const id = c.req.param('id');
  const db = getDb();
  const [merchant] = await db.select().from(merchants).where(eq(merchants.id, id));
  if (!merchant) return c.json({ error: '商户不存在' }, 404);
  await recordAdminAudit(c, 'merchant.reveal_md5', 'merchant', id, { pid: merchant.pid });
  c.header('Cache-Control', 'no-store');
  return c.json({ md5Key: merchant.md5Key });
});

adminMerchantRoutes.post('/', async (c) => {
  const body = await c.req.json().catch(() => null);
  const parsed = merchantWriteSchema.safeParse(body);
  if (!parsed.success) {
    return c.json({ error: parsed.error.issues[0]?.message || '参数错误' }, 400);
  }

  const db = getDb();
  const [dup] = await db.select({ id: merchants.id }).from(merchants).where(eq(merchants.pid, parsed.data.pid));
  if (dup) {
    return c.json({ error: `商户 PID ${parsed.data.pid} 已存在` }, 409);
  }

  const rsa = generateRsaKeyPair();
  const [created] = await db
    .insert(merchants)
    .values({
      pid: parsed.data.pid,
      name: parsed.data.name,
      md5Key: parsed.data.md5Key || randomHex(16),
      rsaPublicKey: parsed.data.rsaPublicKey || null,
      platformPublicKey: rsa.publicKey,
      platformPrivateKeyEnc: encryptSecret(rsa.privateKey),
      status: parsed.data.status,
      epayVersion: parsed.data.epayVersion,
      allowedDomains: parsed.data.allowedDomains || null,
      remark: parsed.data.remark || null,
    })
    .returning();

  await recordAdminAudit(c, 'merchant.create', 'merchant', created!.id, { pid: created!.pid });
  return c.json(serializeMerchant(created!, { includePlainMd5: true }), 201);
});

adminMerchantRoutes.put('/:id', async (c) => {
  const id = c.req.param('id');
  const body = await c.req.json().catch(() => null);
  const parsed = merchantWriteSchema.safeParse(body);
  if (!parsed.success) {
    return c.json({ error: parsed.error.issues[0]?.message || '参数错误' }, 400);
  }

  const db = getDb();
  const [updated] = await db
    .update(merchants)
    .set({
      pid: parsed.data.pid,
      name: parsed.data.name,
      ...(parsed.data.md5Key ? { md5Key: parsed.data.md5Key } : {}),
      rsaPublicKey: parsed.data.rsaPublicKey || null,
      status: parsed.data.status,
      epayVersion: parsed.data.epayVersion,
      allowedDomains: parsed.data.allowedDomains || null,
      remark: parsed.data.remark || null,
      updatedAt: new Date(),
    })
    .where(eq(merchants.id, id))
    .returning();

  if (!updated) return c.json({ error: '商户不存在' }, 404);
  await recordAdminAudit(c, 'merchant.update', 'merchant', id);
  return c.json(serializeMerchant(updated));
});

adminMerchantRoutes.post('/:id/reset-md5', async (c) => {
  const id = c.req.param('id');
  const db = getDb();
  const [updated] = await db
    .update(merchants)
    .set({ md5Key: randomHex(16), updatedAt: new Date() })
    .where(eq(merchants.id, id))
    .returning();
  if (!updated) return c.json({ error: '商户不存在' }, 404);
  await recordAdminAudit(c, 'merchant.reset_md5', 'merchant', id);
  return c.json(serializeMerchant(updated, { includePlainMd5: true }));
});

adminMerchantRoutes.post('/:id/reset-rsa', async (c) => {
  const id = c.req.param('id');
  const rsa = generateRsaKeyPair();
  const db = getDb();
  const [updated] = await db
    .update(merchants)
    .set({
      platformPublicKey: rsa.publicKey,
      platformPrivateKeyEnc: encryptSecret(rsa.privateKey),
      updatedAt: new Date(),
    })
    .where(eq(merchants.id, id))
    .returning();
  if (!updated) return c.json({ error: '商户不存在' }, 404);
  await recordAdminAudit(c, 'merchant.reset_rsa', 'merchant', id);
  return c.json(serializeMerchant(updated));
});

adminMerchantRoutes.delete('/:id', async (c) => {
  const id = c.req.param('id');
  const db = getDb();
  try {
    await db.delete(merchants).where(eq(merchants.id, id));
    await recordAdminAudit(c, 'merchant.delete', 'merchant', id);
    return c.json({ ok: true });
  } catch {
    return c.json({ error: '该商户下已有订单记录，无法直接删除，建议先禁用' }, 409);
  }
});
