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
  md5Key: z.string().trim().min(32, 'MD5 密钥长度至少为 32 位').max(128).optional(),
  rsaPublicKey: z.string().trim().nullable().optional(),
  allowedDomains: z.string().trim().max(500).nullable().optional(),
  remark: z.string().trim().max(255).nullable().optional(),
});

export const stripeCustomerCreationSchema = z.enum(['if_required', 'always']);
export const stripeCardThreeDSecureSchema = z.enum(['automatic', 'any', 'challenge']);
export const stripeCardFundingTypeSchema = z.enum(['credit', 'debit', 'prepaid']);
export const stripeCardBrandBlockSchema = z.enum([
  'visa',
  'mastercard',
  'american_express',
  'discover_global_network',
]);

export const stripeSettingsSchema = z
  .object({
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
    advancedFraudSignalsEnabled: z.boolean().default(true),
    showFraudPrivacyNotice: z.boolean().default(true),
    customerCreation: stripeCustomerCreationSchema.default('if_required'),
    nameCollectionEnabled: z.boolean().default(false),
    phoneNumberCollectionEnabled: z.boolean().default(false),
    cardRequestThreeDSecure: stripeCardThreeDSecureSchema.default('automatic'),
    cardFundingTypesBlocked: z.array(stripeCardFundingTypeSchema).default([]),
    cardBrandsBlocked: z.array(stripeCardBrandBlockSchema).default([]),
    holdNotifyOnRadarReview: z.boolean().default(false),
    autoRefundOnEarlyFraudWarning: z.boolean().default(false),
  })
  .superRefine((data, ctx) => {
    if (new Set(data.cardFundingTypesBlocked).size >= 3) {
      ctx.addIssue({
        code: 'custom',
        path: ['cardFundingTypesBlocked'],
        message: '不能同时屏蔽全部银行卡类型（信用卡/借记卡/预付卡）',
      });
    }
    if (new Set(data.cardBrandsBlocked).size >= 4) {
      ctx.addIssue({
        code: 'custom',
        path: ['cardBrandsBlocked'],
        message: '不能同时屏蔽全部卡组织',
      });
    }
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

export const ADMIN_SUBROUTES = [
  'login',
  'orders',
  'merchants',
  'fee-rules',
  'stripe',
  'logs',
  'settings',
] as const;

export const RESERVED_ADMIN_PREFIXES = new Set(['api', 'pay', 'assets', 'healthz']);

const ADMIN_SUBROUTE_SET = new Set<string>(ADMIN_SUBROUTES);
const ADMIN_PATH_SEGMENT_REGEX = /^[a-zA-Z0-9][a-zA-Z0-9_-]{1,47}$/;

export function normalizeAdminPath(raw: string): string {
  const collapsed = raw.trim().replace(/\/+/g, '/').replace(/^\/+|\/+$/g, '');
  return collapsed ? `/${collapsed}` : '/';
}

export function isValidAdminPath(raw: string): boolean {
  const normalized = normalizeAdminPath(raw);
  if (normalized === '/' || normalized.length > 80) return false;
  const segments = normalized.slice(1).split('/');
  if (segments.length < 1 || segments.length > 3) return false;
  if (!segments.every((seg) => ADMIN_PATH_SEGMENT_REGEX.test(seg))) return false;
  const first = segments[0]!.toLowerCase();
  if (RESERVED_ADMIN_PREFIXES.has(first)) return false;
  const last = segments[segments.length - 1]!.toLowerCase();
  if (ADMIN_SUBROUTE_SET.has(last)) return false;
  return true;
}

export function isAdminPagePath(requestPath: string, configuredAdminPath: string): boolean {
  const configured = normalizeAdminPath(configuredAdminPath);
  if (!isValidAdminPath(configured)) return false;
  const req = requestPath.trim().replace(/\/+/g, '/').replace(/\/+$/, '') || '/';
  if (req === configured) return true;
  if (!req.startsWith(`${configured}/`)) return false;
  const rest = req.slice(configured.length + 1);
  return ADMIN_SUBROUTE_SET.has(rest);
}

export function extractCandidateAdminBase(requestPath: string): string | null {
  const req = requestPath.trim().replace(/\/+/g, '/').replace(/\/+$/, '') || '/';
  if (req === '/') return null;
  const segments = req.slice(1).split('/');
  const last = segments[segments.length - 1] ?? '';
  const candidate =
    segments.length >= 2 && ADMIN_SUBROUTE_SET.has(last)
      ? `/${segments.slice(0, -1).join('/')}`
      : req;
  return isValidAdminPath(candidate) ? candidate : null;
}

export const adminPathSchema = z
  .string()
  .trim()
  .transform((val) => (val === '' ? '/admin' : normalizeAdminPath(val)))
  .refine((val) => isValidAdminPath(val), {
    message:
      '安全入口需为 1~3 段路径（字母、数字、-、_，如 /console-8f3a），且不能以 api/pay/assets/healthz 开头或与内置子路由重名',
  });

export const rootPageModeSchema = z.enum(['landing', 'redirect', 'not_found']);

export const rootRedirectUrlSchema = z
  .string()
  .trim()
  .refine(
    (val) => {
      if (val === '') return true;
      if (val.length > 2048) return false;
      try {
        const parsed = new URL(val);
        return parsed.protocol === 'http:' || parsed.protocol === 'https:';
      } catch {
        return false;
      }
    },
    { message: '根目录跳转地址需为有效的 http(s):// 链接' },
  );

function normalizeComparableUrl(raw: string): string {
  const trimmed = raw.trim().replace(/\/+$/, '');
  if (!trimmed) return '';
  try {
    const parsed = new URL(trimmed);
    const cleanPath = parsed.pathname.replace(/\/+$/, '');
    return `${parsed.origin.toLowerCase()}${cleanPath}${parsed.search}${parsed.hash}`;
  } catch {
    return trimmed;
  }
}

export function isSelfRootRedirect(redirectUrl: string, publicUrl: string): boolean {
  const target = normalizeComparableUrl(redirectUrl);
  const pub = normalizeComparableUrl(publicUrl);
  if (!target || !pub) return false;
  if (target === pub) return true;
  try {
    const parsedTarget = new URL(redirectUrl.trim());
    const parsedPub = new URL(publicUrl.trim());
    const targetPath = parsedTarget.pathname.replace(/\/+$/, '');
    const pubPath = parsedPub.pathname.replace(/\/+$/, '');
    return parsedTarget.origin.toLowerCase() === parsedPub.origin.toLowerCase() && targetPath === pubPath;
  } catch {
    return false;
  }
}

export const siteSettingsSchema = z
  .object({
    siteName: z.string().trim().min(1).max(60),
    siteTitle: z.string().trim().max(80).default(''),
    siteIconLight: siteIconSchema.default(''),
    siteIconDark: siteIconSchema.default(''),
    publicUrl: z.string().trim().url('请输入有效的公网地址'),
    orderExpireMinutes: z.number().int().min(5).max(1440),
    feeLineItemDefaultLabel: z.string().trim().min(1).max(60),
    adminPath: adminPathSchema.default('/admin'),
    rootPageMode: rootPageModeSchema.default('landing'),
    rootRedirectUrl: rootRedirectUrlSchema.default(''),
  })
  .superRefine((data, ctx) => {
    if (data.rootPageMode === 'redirect') {
      if (!data.rootRedirectUrl.trim()) {
        ctx.addIssue({
          code: 'custom',
          path: ['rootRedirectUrl'],
          message: '选择重定向模式时请填写有效的跳转目标地址',
        });
      } else if (isSelfRootRedirect(data.rootRedirectUrl, data.publicUrl)) {
        ctx.addIssue({
          code: 'custom',
          path: ['rootRedirectUrl'],
          message: '根目录跳转地址不能指向网关自身的公开访问地址，否则会导致重定向循环',
        });
      }
    }
  });

export type RootPageMode = z.infer<typeof rootPageModeSchema>;

export interface PublicSiteBranding {
  siteName: string;
  siteTitle: string;
  iconLightUrl: string;
  iconDarkUrl: string;
  rootPageMode: RootPageMode;
  rootRedirectUrl: string;
}

export const refundRequestSchema = z.object({
  amount: z.number().positive().optional(),
  includeFee: z.boolean().default(false),
  reason: z.enum(['duplicate', 'fraudulent', 'requested_by_customer']).default('requested_by_customer'),
});

export function parseSafeHttpUrl(raw?: string | null): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return null;
    }
    if (parsed.username || parsed.password) {
      return null;
    }
    return parsed.toString();
  } catch {
    return null;
  }
}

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
