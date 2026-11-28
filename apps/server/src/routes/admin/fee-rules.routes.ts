import { asc, eq } from 'drizzle-orm';
import { Hono } from 'hono';
import { calculateFees, feeRuleWriteSchema } from '@stripe-to-epay/shared';
import { getDb } from '../../db/index.js';
import { feeRules } from '../../db/schema.js';
import {
  recordAdminAudit,
  requireAdminAuth,
  type AdminContextVariables,
} from '../../middleware/admin-auth.js';
import { loadFeeRules } from '../../services/order.service.js';
import { getStripeSettings } from '../../services/settings.service.js';

export const adminFeeRuleRoutes = new Hono<{ Variables: AdminContextVariables }>();
adminFeeRuleRoutes.use('*', requireAdminAuth);

function serializeRule(r: typeof feeRules.$inferSelect) {
  return {
    id: r.id,
    name: r.name,
    enabled: r.enabled,
    priority: r.priority,
    scopeMerchantId: r.scopeMerchantId,
    scopePaymentMethod: r.scopePaymentMethod,
    conditionOperator: r.conditionOperator,
    conditionAmount: r.conditionAmount != null ? Number(r.conditionAmount) : null,
    conditionAmountMax: r.conditionAmountMax != null ? Number(r.conditionAmountMax) : null,
    percentRate: r.percentRate != null ? Number(r.percentRate) : null,
    fixedAmount: r.fixedAmount != null ? Number(r.fixedAmount) : null,
    minFee: r.minFee != null ? Number(r.minFee) : null,
    maxFee: r.maxFee != null ? Number(r.maxFee) : null,
    bearer: r.bearer,
    lineItemLabel: r.lineItemLabel,
    stackable: r.stackable,
    createdAt: r.createdAt.toISOString(),
    updatedAt: r.updatedAt.toISOString(),
  };
}

adminFeeRuleRoutes.get('/', async (c) => {
  const db = getDb();
  const rows = await db.select().from(feeRules).orderBy(asc(feeRules.priority));
  return c.json(rows.map(serializeRule));
});

adminFeeRuleRoutes.post('/', async (c) => {
  const body = await c.req.json().catch(() => null);
  const parsed = feeRuleWriteSchema.safeParse(body);
  if (!parsed.success) {
    return c.json({ error: parsed.error.issues[0]?.message || '规则参数无效' }, 400);
  }

  const d = parsed.data;
  const db = getDb();
  const [created] = await db
    .insert(feeRules)
    .values({
      name: d.name,
      enabled: d.enabled,
      priority: d.priority,
      scopeMerchantId: d.scopeMerchantId ?? null,
      scopePaymentMethod: d.scopePaymentMethod || null,
      conditionOperator: d.conditionOperator,
      conditionAmount: d.conditionAmount != null ? String(d.conditionAmount) : null,
      conditionAmountMax: d.conditionAmountMax != null ? String(d.conditionAmountMax) : null,
      percentRate: d.percentRate != null ? String(d.percentRate) : null,
      fixedAmount: d.fixedAmount != null ? String(d.fixedAmount) : null,
      minFee: d.minFee != null ? String(d.minFee) : null,
      maxFee: d.maxFee != null ? String(d.maxFee) : null,
      bearer: d.bearer,
      lineItemLabel: d.lineItemLabel || '交易手续费',
      stackable: d.stackable,
    })
    .returning();

  await recordAdminAudit(c, 'fee_rule.create', 'fee_rule', created!.id, { name: created!.name });
  return c.json(serializeRule(created!), 201);
});

adminFeeRuleRoutes.put('/:id', async (c) => {
  const id = c.req.param('id');
  const body = await c.req.json().catch(() => null);
  const parsed = feeRuleWriteSchema.safeParse(body);
  if (!parsed.success) {
    return c.json({ error: parsed.error.issues[0]?.message || '规则参数无效' }, 400);
  }

  const d = parsed.data;
  const db = getDb();
  const [updated] = await db
    .update(feeRules)
    .set({
      name: d.name,
      enabled: d.enabled,
      priority: d.priority,
      scopeMerchantId: d.scopeMerchantId ?? null,
      scopePaymentMethod: d.scopePaymentMethod || null,
      conditionOperator: d.conditionOperator,
      conditionAmount: d.conditionAmount != null ? String(d.conditionAmount) : null,
      conditionAmountMax: d.conditionAmountMax != null ? String(d.conditionAmountMax) : null,
      percentRate: d.percentRate != null ? String(d.percentRate) : null,
      fixedAmount: d.fixedAmount != null ? String(d.fixedAmount) : null,
      minFee: d.minFee != null ? String(d.minFee) : null,
      maxFee: d.maxFee != null ? String(d.maxFee) : null,
      bearer: d.bearer,
      lineItemLabel: d.lineItemLabel || '交易手续费',
      stackable: d.stackable,
      updatedAt: new Date(),
    })
    .where(eq(feeRules.id, id))
    .returning();

  if (!updated) return c.json({ error: '规则不存在' }, 404);
  await recordAdminAudit(c, 'fee_rule.update', 'fee_rule', id);
  return c.json(serializeRule(updated));
});

adminFeeRuleRoutes.delete('/:id', async (c) => {
  const id = c.req.param('id');
  const db = getDb();
  await db.delete(feeRules).where(eq(feeRules.id, id));
  await recordAdminAudit(c, 'fee_rule.delete', 'fee_rule', id);
  return c.json({ ok: true });
});

adminFeeRuleRoutes.post('/simulate', async (c) => {
  const body = (await c.req.json().catch(() => ({}))) as {
    amount?: number;
    currency?: string;
    merchantId?: string | null;
    paymentMethod?: string | null;
  };
  const amount = Number(body.amount);
  if (!Number.isFinite(amount) || amount <= 0) {
    return c.json({ error: '请输入有效的试算金额' }, 400);
  }
  const [rules, stripeSettings] = await Promise.all([loadFeeRules(), getStripeSettings()]);
  const result = calculateFees({
    amount,
    currency: body.currency || stripeSettings.settlementCurrency,
    merchantId: body.merchantId || null,
    paymentMethod: body.paymentMethod || null,
    rules,
  });
  return c.json(result);
});
