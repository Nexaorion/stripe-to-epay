import { z } from 'zod';

export const feeComparisonOpSchema = z.enum(['all', 'lt', 'lte', 'gt', 'gte', 'eq', 'between']);
export const feeBearerSchema = z.enum(['buyer', 'merchant']);

export const feeRuleWriteSchema = z
  .object({
    name: z.string().trim().min(1, '请输入规则名称').max(80),
    enabled: z.boolean().default(true),
    priority: z.number().int().min(0).max(9999).default(100),
    scopeMerchantId: z.string().uuid().nullable().optional(),
    scopePaymentMethod: z.string().trim().max(40).nullable().optional(),
    conditionOperator: feeComparisonOpSchema,
    conditionAmount: z.number().min(0).nullable().optional(),
    conditionAmountMax: z.number().min(0).nullable().optional(),
    percentRate: z.number().min(0).max(100).nullable().optional(),
    fixedAmount: z.number().min(0).nullable().optional(),
    minFee: z.number().min(0).nullable().optional(),
    maxFee: z.number().min(0).nullable().optional(),
    bearer: feeBearerSchema.default('buyer'),
    lineItemLabel: z.string().trim().max(60).optional().default('交易手续费'),
    stackable: z.boolean().default(false),
  })
  .superRefine((data, ctx) => {
    const hasPercent = data.percentRate != null && data.percentRate > 0;
    const hasFixed = data.fixedAmount != null && data.fixedAmount > 0;
    if (!hasPercent && !hasFixed) {
      ctx.addIssue({
        code: 'custom',
        path: ['percentRate'],
        message: '比例费率与固定金额至少填写一项',
      });
    }
    if (data.conditionOperator !== 'all' && data.conditionAmount == null) {
      ctx.addIssue({
        code: 'custom',
        path: ['conditionAmount'],
        message: '请填写触发金额阈值',
      });
    }
    if (data.conditionOperator === 'between') {
      if (data.conditionAmountMax == null) {
        ctx.addIssue({
          code: 'custom',
          path: ['conditionAmountMax'],
          message: '区间条件需要填写上限金额',
        });
      } else if (data.conditionAmount != null && data.conditionAmountMax < data.conditionAmount) {
        ctx.addIssue({
          code: 'custom',
          path: ['conditionAmountMax'],
          message: '上限金额不能小于下限金额',
        });
      }
    }
    if (data.minFee != null && data.maxFee != null && data.maxFee > 0 && data.maxFee < data.minFee) {
      ctx.addIssue({
        code: 'custom',
        path: ['maxFee'],
        message: '最高收费不能小于最低收费',
      });
    }
  });

export const merchantWriteSchema = z.object({
  pid: z.string().trim().min(1).max(32).regex(/^[a-zA-Z0-9_-]+$/, 'PID 仅允许字母数字和下划线'),
  name: z.string().trim().min(1, '请输入商户名称').max(80),
  status: z.enum(['active', 'disabled']).default('active'),
  epayVersion: z.enum(['both', 'v1', 'v2']).default('both'),
  md5Key: z.string().trim().min(8).max(128).optional(),
  rsaPublicKey: z.string().trim().nullable().optional(),
  allowedDomains: z.string().trim().max(500).nullable().optional(),
  remark: z.string().trim().max(255).nullable().optional(),
});

export const stripeSettingsSchema = z.object({
  mode: z.enum(['test', 'live']),
  testPublishableKey: z.string().trim().optional(),
  testSecretKey: z.string().trim().optional(),
  testWebhookSecret: z.string().trim().optional(),
  livePublishableKey: z.string().trim().optional(),
  liveSecretKey: z.string().trim().optional(),
  liveWebhookSecret: z.string().trim().optional(),
  inputCurrency: z.string().trim().min(3).max(3).toLowerCase(),
  settlementCurrency: z.string().trim().min(3).max(3).toLowerCase(),
  exchangeRateMode: z.enum(['passthrough', 'fixed', 'auto']),
  fixedExchangeRate: z.number().positive(),
  rateMarkupPercent: z.number().min(0).max(50),
  adaptivePricingEnabled: z.boolean(),
  defaultPmcId: z.string().trim().nullable().optional(),
  excludedPaymentMethodTypes: z.array(z.string().trim()),
  expressCheckoutEnabled: z.boolean(),
  billingAddressCollection: z.enum(['auto', 'required']),
  automaticTaxEnabled: z.boolean(),
  statementDescriptorSuffix: z.string().trim().max(22).nullable().optional(),
  appearanceTheme: z.enum(['stripe', 'night', 'flat']),
  accentColor: z.string().trim().regex(/^#[0-9a-fA-F]{6}$/).default('#0f172a'),
});

export const channelMappingWriteSchema = z.object({
  epayType: z.string().trim().min(1).max(32),
  displayName: z.string().trim().min(1).max(60),
  icon: z.string().trim().max(60).default('i-lucide-credit-card'),
  enabled: z.boolean().default(true),
  sortOrder: z.number().int().min(0).max(999).default(100),
  stripePaymentMethodKey: z.string().trim().min(1).max(40),
  stripePmcId: z.string().trim().nullable().optional(),
  excludedMethods: z.array(z.string().trim()).default([]),
});

const DATA_IMAGE_ICON_REGEX =
  /^data:image\/(?:png|jpeg|jpg|webp|gif|svg\+xml|x-icon|vnd\.microsoft\.icon);base64,[A-Za-z0-9+/=]+$/;

export const MAX_SITE_ICON_DATA_URL_LENGTH = 700_000;

export const siteIconSchema = z
  .string()
  .trim()
  .refine(
    (val) => {
      if (val === '') return true;
      if (val.startsWith('data:')) {
        return val.length <= MAX_SITE_ICON_DATA_URL_LENGTH && DATA_IMAGE_ICON_REGEX.test(val);
      }
      if (val.startsWith('/')) {
        return !val.startsWith('//') && val.length <= 500;
      }
      if (val.length > 2048) return false;
      try {
        const parsed = new URL(val);
        return parsed.protocol === 'http:' || parsed.protocol === 'https:';
      } catch {
        return false;
      }
    },
    { message: '图标需为有效的 http(s) 链接、站内路径或不超过 512KB 的图片文件' },
  );

export const siteSettingsSchema = z.object({
  siteName: z.string().trim().min(1).max(60),
  siteTitle: z.string().trim().max(80).default(''),
  siteIconLight: siteIconSchema.default(''),
  siteIconDark: siteIconSchema.default(''),
  publicUrl: z.string().trim().url('请输入有效的公网地址'),
  orderExpireMinutes: z.number().int().min(5).max(1440),
  feeLineItemDefaultLabel: z.string().trim().min(1).max(60),
});

export interface PublicSiteBranding {
  siteName: string;
  siteTitle: string;
  iconLightUrl: string;
  iconDarkUrl: string;
}

export const refundRequestSchema = z.object({
  amount: z.number().positive().optional(),
  includeFee: z.boolean().default(false),
  reason: z.enum(['duplicate', 'fraudulent', 'requested_by_customer']).default('requested_by_customer'),
});

export const optionalCustomerEmailSchema = z.string().trim().max(254).email();

export function normalizeOptionalEmail(raw?: string | null): string {
  if (typeof raw !== 'string') return '';
  const trimmed = raw.trim();
  if (!trimmed) return '';
  const parsed = optionalCustomerEmailSchema.safeParse(trimmed);
  return parsed.success ? parsed.data : '';
}

export const simulateOrderSchema = z.object({
  merchantId: z.string().uuid(),
  name: z.string().trim().min(1).max(120).default('测试商品'),
  money: z.number().positive(),
  type: z.string().trim().max(32).default(''),
  protocol: z.enum(['v1', 'v2']).default('v1'),
  customerEmail: z.string().trim().max(254).optional().default(''),
});

export type FeeRuleWriteInput = z.infer<typeof feeRuleWriteSchema>;
export type MerchantWriteInput = z.infer<typeof merchantWriteSchema>;
export type StripeSettingsInput = z.infer<typeof stripeSettingsSchema>;
export type ChannelMappingWriteInput = z.infer<typeof channelMappingWriteSchema>;
export type SiteSettingsInput = z.infer<typeof siteSettingsSchema>;
export type RefundRequestInput = z.infer<typeof refundRequestSchema>;
export type SimulateOrderInput = z.infer<typeof simulateOrderSchema>;
