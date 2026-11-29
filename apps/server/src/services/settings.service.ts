import { eq } from 'drizzle-orm';
import {
  isValidAdminPath,
  normalizeAdminPath,
  rootPageModeSchema,
  type PublicSiteBranding,
  type SiteSettingsInput,
  type StripeSettingsInput,
} from '@stripe-to-epay/shared';
import { getDb } from '../db/index.js';
import { systemSettings } from '../db/schema.js';
import { getEnv } from '../env.js';
import { decryptSecret, encryptSecret, maskSecret, sha256Hex } from '../lib/crypto.js';

const STRIPE_KEY = 'stripe_settings';
const SITE_KEY = 'site_settings';

export type StoredStripeSettings = StripeSettingsInput;

export function getDefaultStripeSettings(): StoredStripeSettings {
  const env = getEnv();
  const mode = env.stripeMode ?? 'test';
  return {
    mode,
    testPublishableKey: mode === 'test' ? (env.stripePublishableKey ?? '') : '',
    testSecretKey: mode === 'test' ? (env.stripeSecretKey ?? '') : '',
    testWebhookSecret: mode === 'test' ? (env.stripeWebhookSecret ?? '') : '',
    livePublishableKey: mode === 'live' ? (env.stripePublishableKey ?? '') : '',
    liveSecretKey: mode === 'live' ? (env.stripeSecretKey ?? '') : '',
    liveWebhookSecret: mode === 'live' ? (env.stripeWebhookSecret ?? '') : '',
    inputCurrency: 'cny',
    settlementCurrency: 'usd',
    exchangeRateMode: 'auto',
    fixedExchangeRate: 0.14,
    rateMarkupPercent: 0,
    adaptivePricingEnabled: true,
    defaultPmcId: null,
    excludedPaymentMethodTypes: [],
    expressCheckoutEnabled: true,
    billingAddressCollection: 'auto',
    automaticTaxEnabled: false,
    statementDescriptorSuffix: null,
    appearanceTheme: 'stripe',
    accentColor: '#0f172a',
    advancedFraudSignalsEnabled: true,
    showFraudPrivacyNotice: true,
    customerCreation: 'if_required',
    nameCollectionEnabled: false,
    phoneNumberCollectionEnabled: false,
    cardRequestThreeDSecure: 'automatic',
    cardFundingTypesBlocked: [],
    cardBrandsBlocked: [],
    holdNotifyOnRadarReview: false,
    autoRefundOnEarlyFraudWarning: false,
  };
}

export function getDefaultSiteSettings(): SiteSettingsInput {
  const env = getEnv();
  return {
    siteName: env.rpName || 'Stripe Epay Gateway',
    siteTitle: '',
    siteIconLight: '',
    siteIconDark: '',
    publicUrl: env.publicUrl,
    orderExpireMinutes: 30,
    feeLineItemDefaultLabel: '交易手续费',
    adminPath: env.adminPath,
    rootPageMode: env.rootPageMode,
    rootRedirectUrl: env.rootRedirectUrl,
  };
}

function decryptField(val: string | undefined): string {
  if (!val) return '';
  if (!val.startsWith('enc:')) return val;
  return decryptSecret(val.slice(4));
}

function encryptField(val: string | undefined): string {
  if (!val) return '';
  return `enc:${encryptSecret(val)}`;
}

export async function getStripeSettings(): Promise<StoredStripeSettings> {
  const db = getDb();
  const defaults = getDefaultStripeSettings();
  const [row] = await db.select().from(systemSettings).where(eq(systemSettings.key, STRIPE_KEY));
  if (!row) return defaults;

  const raw = row.valueJson as Partial<StoredStripeSettings>;
  return {
    ...defaults,
    ...raw,
    testSecretKey: decryptField(raw.testSecretKey) || defaults.testSecretKey,
    testWebhookSecret: decryptField(raw.testWebhookSecret) || defaults.testWebhookSecret,
    liveSecretKey: decryptField(raw.liveSecretKey) || defaults.liveSecretKey,
    liveWebhookSecret: decryptField(raw.liveWebhookSecret) || defaults.liveWebhookSecret,
  };
}

export async function saveStripeSettings(input: StripeSettingsInput): Promise<StoredStripeSettings> {
  const db = getDb();
  const existing = await getStripeSettings();

  const resolveSecret = (incoming: string | undefined, current: string | undefined) => {
    if (incoming === undefined || incoming === '' || incoming.includes('••••')) {
      return current ?? '';
    }
    return incoming.trim();
  };

  const merged: StoredStripeSettings = {
    ...existing,
    ...input,
    cardFundingTypesBlocked: [...new Set(input.cardFundingTypesBlocked ?? existing.cardFundingTypesBlocked ?? [])],
    cardBrandsBlocked: [...new Set(input.cardBrandsBlocked ?? existing.cardBrandsBlocked ?? [])],
    testSecretKey: resolveSecret(input.testSecretKey, existing.testSecretKey),
    testWebhookSecret: resolveSecret(input.testWebhookSecret, existing.testWebhookSecret),
    liveSecretKey: resolveSecret(input.liveSecretKey, existing.liveSecretKey),
    liveWebhookSecret: resolveSecret(input.liveWebhookSecret, existing.liveWebhookSecret),
  };

  const stored = {
    ...merged,
    testSecretKey: encryptField(merged.testSecretKey),
    testWebhookSecret: encryptField(merged.testWebhookSecret),
    liveSecretKey: encryptField(merged.liveSecretKey),
    liveWebhookSecret: encryptField(merged.liveWebhookSecret),
  };

  await db
    .insert(systemSettings)
    .values({ key: STRIPE_KEY, valueJson: stored, encrypted: true, updatedAt: new Date() })
    .onConflictDoUpdate({
      target: systemSettings.key,
      set: { valueJson: stored, encrypted: true, updatedAt: new Date() },
    });

  return merged;
}

export function sanitizeStripeSettingsForClient(settings: StoredStripeSettings) {
  return {
    ...settings,
    testSecretKey: maskSecret(settings.testSecretKey),
    testWebhookSecret: maskSecret(settings.testWebhookSecret),
    liveSecretKey: maskSecret(settings.liveSecretKey),
    liveWebhookSecret: maskSecret(settings.liveWebhookSecret),
    hasTestSecretKey: Boolean(settings.testSecretKey),
    hasTestWebhookSecret: Boolean(settings.testWebhookSecret),
    hasLiveSecretKey: Boolean(settings.liveSecretKey),
    hasLiveWebhookSecret: Boolean(settings.liveWebhookSecret),
  };
}

export function getActiveStripeCredentials(settings: StoredStripeSettings) {
  const isLive = settings.mode === 'live';
  return {
    mode: settings.mode,
    publishableKey: (isLive ? settings.livePublishableKey : settings.testPublishableKey) ?? '',
    secretKey: (isLive ? settings.liveSecretKey : settings.testSecretKey) ?? '',
    webhookSecret: (isLive ? settings.liveWebhookSecret : settings.testWebhookSecret) ?? '',
  };
}

export async function getSiteSettings(): Promise<SiteSettingsInput> {
  const db = getDb();
  const defaults = getDefaultSiteSettings();
  const [row] = await db.select().from(systemSettings).where(eq(systemSettings.key, SITE_KEY));
  if (!row) return defaults;
  const raw = row.valueJson as Partial<SiteSettingsInput>;
  const rawAdminPath = typeof raw.adminPath === 'string' && raw.adminPath.trim() ? normalizeAdminPath(raw.adminPath) : '';
  const adminPath = rawAdminPath && isValidAdminPath(rawAdminPath) ? rawAdminPath : defaults.adminPath;
  const parsedRootMode = rootPageModeSchema.safeParse(raw.rootPageMode);
  const rootPageMode = parsedRootMode.success ? parsedRootMode.data : defaults.rootPageMode;
  const rootRedirectUrl =
    typeof raw.rootRedirectUrl === 'string' ? raw.rootRedirectUrl.trim() : defaults.rootRedirectUrl;
  return {
    ...defaults,
    ...raw,
    adminPath,
    rootPageMode,
    rootRedirectUrl,
  };
}

export async function saveSiteSettings(input: SiteSettingsInput): Promise<SiteSettingsInput> {
  const db = getDb();
  const normalized: SiteSettingsInput = {
    ...input,
    siteTitle: (input.siteTitle ?? '').trim(),
    siteIconLight: (input.siteIconLight ?? '').trim(),
    siteIconDark: (input.siteIconDark ?? '').trim(),
    publicUrl: input.publicUrl.replace(/\/+$/, ''),
    adminPath: normalizeAdminPath(input.adminPath || '/admin'),
    rootPageMode: input.rootPageMode ?? 'landing',
    rootRedirectUrl: (input.rootRedirectUrl ?? '').trim(),
  };
  await db
    .insert(systemSettings)
    .values({ key: SITE_KEY, valueJson: normalized, encrypted: false, updatedAt: new Date() })
    .onConflictDoUpdate({
      target: systemSettings.key,
      set: { valueJson: normalized, encrypted: false, updatedAt: new Date() },
    });
  return normalized;
}

const DATA_ICON_PARSE_REGEX =
  /^data:(image\/(?:png|jpeg|jpg|webp|gif|svg\+xml|x-icon|vnd\.microsoft\.icon));base64,([A-Za-z0-9+/=]+)$/;

export function parseIconDataUrl(value: string): { mimeType: string; buffer: Buffer } | null {
  const match = DATA_ICON_PARSE_REGEX.exec(value.trim());
  if (!match) return null;
  const rawMime = match[1]!;
  const mimeType = rawMime === 'image/jpg' ? 'image/jpeg' : rawMime;
  const buffer = Buffer.from(match[2]!, 'base64');
  if (buffer.length === 0) return null;
  return { mimeType, buffer };
}

function resolvePublicIconUrl(raw: string | undefined, theme: 'light' | 'dark'): string {
  const value = (raw ?? '').trim();
  if (!value) return '';
  if (value.startsWith('data:')) {
    const version = sha256Hex(value).slice(0, 12);
    return `/api/site/icon/${theme}?v=${version}`;
  }
  return value;
}

export function buildPublicSiteBranding(site: SiteSettingsInput): PublicSiteBranding {
  const siteName = site.siteName.trim() || 'Stripe Epay Gateway';
  const siteTitle = site.siteTitle.trim() || siteName;
  const rootPageMode = site.rootPageMode ?? 'landing';
  const rootRedirectUrl = rootPageMode === 'redirect' ? (site.rootRedirectUrl ?? '').trim() : '';
  return {
    siteName,
    siteTitle,
    iconLightUrl: resolvePublicIconUrl(site.siteIconLight, 'light'),
    iconDarkUrl: resolvePublicIconUrl(site.siteIconDark, 'dark'),
    rootPageMode,
    rootRedirectUrl,
  };
}
