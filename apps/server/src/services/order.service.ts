import { and, asc, eq } from 'drizzle-orm';
import type Stripe from 'stripe';
import {
  calculateFees,
  fromMinorUnits,
  normalizeOptionalEmail,
  toMinorUnits,
  type EpayProtocol,
  type FeeComparisonOp,
  type FeeBearer,
  type FeeRuleInput,
  type OrderRadarSnapshot,
} from '@stripe-to-epay/shared';
import { getDb } from '../db/index.js';
import { feeRules, merchants, orders, paymentChannelMappings } from '../db/schema.js';
import { decryptSecret, encryptSecret, generateTradeNo, randomLetters } from '../lib/crypto.js';
import { PublicError } from '../lib/errors.js';
import { resolveExchangeRate } from '../lib/exchange-rate.js';
import { getActiveStripeContext } from '../lib/stripe-client.js';
import { validateMerchantCallbackUrl } from '../lib/url-security.js';
import { dispatchMerchantNotify } from './notify.service.js';
import { getSiteSettings, getStripeSettings } from './settings.service.js';

function sanitizeMetadataValue(val: string | undefined | null, maxLen = 200): string | undefined {
  if (!val) return undefined;
  const trimmed = val.trim();
  if (!trimmed) return undefined;
  return trimmed.length > maxLen ? trimmed.slice(0, maxLen) : trimmed;
}

function buildCompactMetadata(entries: Record<string, string | undefined>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(entries)) {
    const clean = sanitizeMetadataValue(v);
    if (clean !== undefined) out[k] = clean;
  }
  return out;
}

export function extractRadarSnapshotFromCharge(
  charge: Stripe.Charge,
  existing?: OrderRadarSnapshot | null,
): {
  radarRiskLevel: string | null;
  radarRiskScore: number | null;
  radarReviewStatus: string | null;
  radarSnapshot: OrderRadarSnapshot;
} {
  const nextSnapshot: OrderRadarSnapshot = { ...(existing ?? {}) };
  const outcome = charge.outcome;

  if (outcome) {
    nextSnapshot.outcome = {
      type: outcome.type ?? null,
      reason: outcome.reason ?? null,
      riskLevel: outcome.risk_level ?? null,
      riskScore: typeof outcome.risk_score === 'number' ? outcome.risk_score : null,
      networkStatus: outcome.network_status ?? null,
      sellerMessage: outcome.seller_message ?? null,
      rule: typeof outcome.rule === 'string' ? outcome.rule : (outcome.rule?.id ?? null),
    };
  }

  const cardDetails = charge.payment_method_details?.card;
  if (cardDetails) {
    nextSnapshot.card = {
      brand: cardDetails.brand ?? null,
      last4: cardDetails.last4 ?? null,
      funding: cardDetails.funding ?? null,
      country: cardDetails.country ?? null,
      cvcCheck: cardDetails.checks?.cvc_check ?? null,
      addressLine1Check: cardDetails.checks?.address_line1_check ?? null,
      addressPostalCodeCheck: cardDetails.checks?.address_postal_code_check ?? null,
      threeDSecure: cardDetails.three_d_secure
        ? {
            result: cardDetails.three_d_secure.result ?? null,
            authenticationFlow: cardDetails.three_d_secure.authentication_flow ?? null,
            version: cardDetails.three_d_secure.version ?? null,
            eci: cardDetails.three_d_secure.electronic_commerce_indicator ?? null,
          }
        : null,
    };
  }

  let radarReviewStatus: string | null = existing?.review
    ? existing.review.open
      ? 'open'
      : (existing.review.closedReason ?? 'closed')
    : null;

  if (charge.review) {
    if (typeof charge.review === 'string') {
      const stillOpen = !existing?.review?.closedReason;
      nextSnapshot.review = {
        ...(existing?.review ?? {}),
        id: charge.review,
        open: stillOpen,
      };
      radarReviewStatus = stillOpen ? 'open' : (existing?.review?.closedReason ?? 'closed');
    } else {
      const reviewObj = charge.review;
      nextSnapshot.review = {
        id: reviewObj.id,
        open: reviewObj.open,
        reason: reviewObj.opened_reason ?? reviewObj.reason ?? null,
        closedReason: reviewObj.closed_reason ?? null,
        openedAt: new Date(reviewObj.created * 1000).toISOString(),
        closedAt: !reviewObj.open ? (existing?.review?.closedAt ?? new Date().toISOString()) : null,
      };
      radarReviewStatus = reviewObj.open ? 'open' : (reviewObj.closed_reason ?? 'closed');
    }
  } else if (outcome?.type === 'manual_review' && !radarReviewStatus) {
    radarReviewStatus = 'open';
  }

  return {
    radarRiskLevel: outcome?.risk_level ?? null,
    radarRiskScore: typeof outcome?.risk_score === 'number' ? outcome.risk_score : null,
    radarReviewStatus,
    radarSnapshot: nextSnapshot,
  };
}

export async function loadFeeRules(): Promise<FeeRuleInput[]> {
  const db = getDb();
  const rows = await db.select().from(feeRules).orderBy(asc(feeRules.priority));
  return rows.map((r) => ({
    id: r.id,
    name: r.name,
    enabled: r.enabled,
    priority: r.priority,
    scopeMerchantId: r.scopeMerchantId,
    scopePaymentMethod: r.scopePaymentMethod,
    conditionOperator: r.conditionOperator as FeeComparisonOp,
    conditionAmount: r.conditionAmount != null ? Number(r.conditionAmount) : null,
    conditionAmountMax: r.conditionAmountMax != null ? Number(r.conditionAmountMax) : null,
    percentRate: r.percentRate != null ? Number(r.percentRate) : null,
    fixedAmount: r.fixedAmount != null ? Number(r.fixedAmount) : null,
    minFee: r.minFee != null ? Number(r.minFee) : null,
    maxFee: r.maxFee != null ? Number(r.maxFee) : null,
    bearer: r.bearer as FeeBearer,
    lineItemLabel: r.lineItemLabel,
    stackable: r.stackable,
  }));
}

/**
 * Retire an existing Stripe Checkout Session before clearing or replacing it.
 * Already-expired sessions count as retired; paid sessions are synced and reject replacement;
 * transient errors propagate so the session reference is retained for retry.
 */
async function retireStripeCheckoutSession(stripe: Stripe, sessionId: string): Promise<void> {
  try {
    await stripe.checkout.sessions.expire(sessionId);
    return;
  } catch (err) {
    const existingSession = await stripe.checkout.sessions.retrieve(sessionId).catch(() => null);
    if (existingSession?.status === 'expired') {
      return;
    }
    if (existingSession?.payment_status === 'paid' || existingSession?.status === 'complete') {
      await markOrderPaidFromStripeSession(existingSession);
      throw new Error('该订单已在 Stripe 完成支付，请勿重复创建会话');
    }
    throw err instanceof Error ? err : new Error('关闭旧 Stripe 支付会话失败，请稍后重试');
  }
}

async function retireOrderStripeSession(
  order: typeof orders.$inferSelect,
  stripe?: Stripe,
): Promise<typeof orders.$inferSelect> {
  if (!order.stripeSessionId) {
    return order;
  }

  const activeStripe = stripe ?? (await getActiveStripeContext()).stripe;
  await retireStripeCheckoutSession(activeStripe, order.stripeSessionId);

  const db = getDb();
  const [cleared] = await db
    .update(orders)
    .set({
      stripeSessionId: null,
      stripeClientSecretEnc: null,
      updatedAt: new Date(),
    })
    .where(eq(orders.id, order.id))
    .returning();

  return cleared ?? { ...order, stripeSessionId: null, stripeClientSecretEnc: null };
}

export async function createOrReuseOrder(params: {
  merchant: typeof merchants.$inferSelect;
  protocol: EpayProtocol;
  outTradeNo: string;
  name: string;
  money: number;
  epayType: string;
  notifyUrl: string;
  returnUrl: string;
  customerEmail?: string;
  param?: string;
  clientIp?: string;
  skipCallbackUrlDomainCheck?: boolean;
}) {
  const safeNotifyUrl = validateMerchantCallbackUrl(params.notifyUrl, 'notify_url', {
    allowedDomains: params.merchant.allowedDomains,
    isInternalTestSink: params.skipCallbackUrlDomainCheck,
  });
  const safeReturnUrl = validateMerchantCallbackUrl(params.returnUrl, 'return_url', {
    allowEmpty: true,
    allowedDomains: params.merchant.allowedDomains,
    isInternalTestSink: params.skipCallbackUrlDomainCheck,
  });

  const db = getDb();
  const normalizedEmail = normalizeOptionalEmail(params.customerEmail);
  const [existing] = await db
    .select()
    .from(orders)
    .where(and(eq(orders.merchantId, params.merchant.id), eq(orders.outTradeNo, params.outTradeNo)));

  if (existing) {
    if (existing.status === 'paid') {
      throw new PublicError('该商户订单号已支付，请勿重复下单');
    }
    if (existing.status === 'pending' && existing.expiresAt > new Date()) {
      let current = existing;
      const needsEmailPatch = !current.customerEmail && normalizedEmail !== '';
      if (needsEmailPatch) {
        const [patched] = await db
          .update(orders)
          .set({
            customerEmail: normalizedEmail,
            stripeClientSecretEnc: null,
            updatedAt: new Date(),
          })
          .where(eq(orders.id, current.id))
          .returning();
        current = patched!;
      }

      if (current.stripeSessionId && (needsEmailPatch || !current.stripeClientSecretEnc)) {
        return await retireOrderStripeSession(current);
      }

      return current;
    }
  }

  const [stripeSettings, siteSettings, rules, channelRows] = await Promise.all([
    getStripeSettings(),
    getSiteSettings(),
    loadFeeRules(),
    db.select().from(paymentChannelMappings).orderBy(asc(paymentChannelMappings.sortOrder)),
  ]);

  const inputCurrency = stripeSettings.inputCurrency.toLowerCase();
  const settlementCurrency = stripeSettings.settlementCurrency.toLowerCase();

  const matchedChannel = params.epayType
    ? channelRows.find((c) => c.enabled && c.epayType.toLowerCase() === params.epayType.toLowerCase())
    : undefined;

  const rateInfo = await resolveExchangeRate({
    fromCurrency: inputCurrency,
    toCurrency: settlementCurrency,
    mode: stripeSettings.exchangeRateMode,
    fixedRate: stripeSettings.fixedExchangeRate,
    markupPercent: stripeSettings.rateMarkupPercent,
  });

  const originalAmountMinor = toMinorUnits(params.money, inputCurrency);
  const convertedMajor = Number((params.money * rateInfo.rate).toFixed(6));
  const convertedAmountMinor = Math.max(1, toMinorUnits(convertedMajor, settlementCurrency));
  const convertedNormalized = fromMinorUnits(convertedAmountMinor, settlementCurrency);

  const feeResult = calculateFees({
    amount: convertedNormalized,
    currency: settlementCurrency,
    merchantId: params.merchant.id,
    paymentMethod: matchedChannel?.stripePaymentMethodKey ?? null,
    rules,
  });

  const tradeNo = generateTradeNo('SE');
  const expiresAt = new Date(Date.now() + siteSettings.orderExpireMinutes * 60_000);

  if (existing) {
    if (existing.stripeSessionId) {
      await retireOrderStripeSession(existing);
    }
    const [updated] = await db
      .update(orders)
      .set({
        tradeNo,
        protocol: params.protocol,
        epayType: params.epayType,
        selectedMethodKey: matchedChannel?.stripePaymentMethodKey ?? null,
        name: params.name,
        customerEmail: normalizedEmail,
        param: params.param ?? '',
        notifyUrl: safeNotifyUrl,
        returnUrl: safeReturnUrl,
        clientIp: params.clientIp ?? '',
        originalAmountMinor,
        originalCurrency: inputCurrency,
        settlementCurrency,
        exchangeRate: String(rateInfo.rate),
        convertedAmountMinor,
        buyerFeeMinor: feeResult.buyerFeeMinor,
        merchantFeeMinor: feeResult.merchantFeeMinor,
        feeRuleSnapshot: { matchedRules: feeResult.matchedRules, rateSource: rateInfo.source },
        payableAmountMinor: feeResult.totalPayableMinor,
        stripeSessionId: null,
        stripeClientSecretEnc: null,
        status: 'pending',
        expiresAt,
        updatedAt: new Date(),
      })
      .where(eq(orders.id, existing.id))
      .returning();
    return updated!;
  }

  const [created] = await db
    .insert(orders)
    .values({
      tradeNo,
      outTradeNo: params.outTradeNo,
      merchantId: params.merchant.id,
      protocol: params.protocol,
      epayType: params.epayType,
      selectedMethodKey: matchedChannel?.stripePaymentMethodKey ?? null,
      name: params.name,
      customerEmail: normalizedEmail,
      param: params.param ?? '',
      notifyUrl: safeNotifyUrl,
      returnUrl: safeReturnUrl,
      clientIp: params.clientIp ?? '',
      originalAmountMinor,
      originalCurrency: inputCurrency,
      settlementCurrency,
      exchangeRate: String(rateInfo.rate),
      convertedAmountMinor,
      buyerFeeMinor: feeResult.buyerFeeMinor,
      merchantFeeMinor: feeResult.merchantFeeMinor,
      feeRuleSnapshot: { matchedRules: feeResult.matchedRules, rateSource: rateInfo.source },
      payableAmountMinor: feeResult.totalPayableMinor,
      status: 'pending',
      expiresAt,
    })
    .returning();

  return created!;
}

export async function ensureStripeCheckoutSession(
  orderId: string,
  options?: { selectedMethodKey?: string | null; forceRecreate?: boolean },
) {
  const db = getDb();
  const [order] = await db.select().from(orders).where(eq(orders.id, orderId));
  if (!order) throw new PublicError('订单不存在', 404);
  if (order.status !== 'pending') throw new PublicError('当前订单状态不可支付');
  if (order.expiresAt <= new Date()) {
    await db.update(orders).set({ status: 'expired', updatedAt: new Date() }).where(eq(orders.id, order.id));
    throw new PublicError('订单已超时关闭');
  }

  const { stripe, settings, creds } = await getActiveStripeContext();
  const siteSettings = await getSiteSettings();
  const channelRows = await db.select().from(paymentChannelMappings);

  const lockedChannel = order.epayType
    ? channelRows.find((c) => c.enabled && c.epayType.toLowerCase() === order.epayType.toLowerCase())
    : undefined;

  let nextMethodKey: string | null = order.selectedMethodKey;
  if (options?.selectedMethodKey !== undefined) {
    const requestedKey = options.selectedMethodKey;
    if (requestedKey === '') {
      throw new PublicError('不支持或已禁用的支付方式');
    }
    if (lockedChannel && requestedKey !== lockedChannel.stripePaymentMethodKey) {
      throw new PublicError('当前订单已指定支付方式，无法切换');
    }
    if (requestedKey !== null) {
      const allowedChannel = channelRows.find(
        (c) =>
          c.enabled &&
          c.stripePaymentMethodKey === requestedKey &&
          !settings.excludedPaymentMethodTypes.includes(c.stripePaymentMethodKey),
      );
      if (!allowedChannel) {
        throw new PublicError('不支持或已禁用的支付方式');
      }
    }
    nextMethodKey = requestedKey;
  }

  const rules = await loadFeeRules();
  const convertedMajor = fromMinorUnits(order.convertedAmountMinor, order.settlementCurrency);
  const feeResult = calculateFees({
    amount: convertedMajor,
    currency: order.settlementCurrency,
    merchantId: order.merchantId,
    paymentMethod: nextMethodKey ?? null,
    rules,
  });

  const feeChanged =
    feeResult.buyerFeeMinor !== order.buyerFeeMinor ||
    feeResult.merchantFeeMinor !== order.merchantFeeMinor;

  const prevChannel = channelRows.find((c) => c.stripePaymentMethodKey === order.selectedMethodKey);
  const nextChannel = nextMethodKey
    ? channelRows.find((c) => c.enabled && c.stripePaymentMethodKey === nextMethodKey)
    : undefined;

  const pmcChanged =
    (prevChannel?.stripePmcId ?? null) !== (nextChannel?.stripePmcId ?? null) ||
    JSON.stringify(prevChannel?.excludedMethods ?? []) !== JSON.stringify(nextChannel?.excludedMethods ?? []);

  if (
    order.stripeSessionId &&
    order.stripeClientSecretEnc &&
    !options?.forceRecreate &&
    !feeChanged &&
    !pmcChanged
  ) {
    if (nextMethodKey !== order.selectedMethodKey) {
      await db
        .update(orders)
        .set({ selectedMethodKey: nextMethodKey ?? null, updatedAt: new Date() })
        .where(eq(orders.id, order.id));
    }
    return {
      order: { ...order, selectedMethodKey: nextMethodKey ?? null },
      clientSecret: decryptSecret(order.stripeClientSecretEnc),
      publishableKey: creds.publishableKey,
      recreated: false,
    };
  }

  if (order.stripeSessionId) {
    await retireOrderStripeSession(order, stripe);
  }

  const lineItems: Stripe.Checkout.SessionCreateParams.LineItem[] = [
    {
      quantity: 1,
      price_data: {
        currency: order.settlementCurrency,
        unit_amount: order.convertedAmountMinor,
        product_data: {
          name: order.name,
          description: `订单号: ${order.outTradeNo}`,
        },
      },
    },
  ];

  if (feeResult.buyerFeeMinor > 0) {
    const buyerMatched = feeResult.matchedRules.filter((r) => r.bearer === 'buyer');
    const feeLabel = buyerMatched[0]?.lineItemLabel || siteSettings.feeLineItemDefaultLabel || '交易手续费';
    const feeDesc = buyerMatched.map((r) => r.formulaText).join(' + ');
    lineItems.push({
      quantity: 1,
      price_data: {
        currency: order.settlementCurrency,
        unit_amount: feeResult.buyerFeeMinor,
        product_data: {
          name: feeLabel,
          description: feeDesc || undefined,
        },
      },
    });
  }

  const pmcId = nextChannel?.stripePmcId || settings.defaultPmcId || undefined;
  const excludedSet = new Set([
    ...settings.excludedPaymentMethodTypes,
    ...(nextChannel?.excludedMethods ?? []),
  ]);
  const excluded = [...excludedSet].filter(Boolean);

  // Stripe Checkout expires_at must be between 30 minutes and 24 hours from now.
  const minExpireEpoch = Math.floor(Date.now() / 1000) + 31 * 60;
  const orderExpireEpoch = Math.floor(order.expiresAt.getTime() / 1000);
  const stripeExpiresAt = Math.max(minExpireEpoch, Math.min(orderExpireEpoch, Math.floor(Date.now() / 1000) + 23 * 3600));

  const lockedEmail = normalizeOptionalEmail(order.customerEmail);
  const [merchantRow] = await db
    .select({ pid: merchants.pid, name: merchants.name })
    .from(merchants)
    .where(eq(merchants.id, order.merchantId));

  const sharedMetadata = buildCompactMetadata({
    order_id: order.id,
    trade_no: order.tradeNo,
    out_trade_no: order.outTradeNo,
    merchant_id: order.merchantId,
    merchant_pid: merchantRow?.pid,
    merchant_name: merchantRow?.name,
    epay_protocol: order.protocol,
    original_amount: String(fromMinorUnits(order.originalAmountMinor, order.originalCurrency)),
    original_currency: order.originalCurrency,
    client_ip: order.clientIp,
    customer_email: lockedEmail,
  });

  const sessionParams: Stripe.Checkout.SessionCreateParams = {
    ui_mode: 'elements',
    mode: 'payment',
    line_items: lineItems,
    return_url: `${siteSettings.publicUrl}/pay/${order.tradeNo}/return?session_id={CHECKOUT_SESSION_ID}`,
    expires_at: stripeExpiresAt,
    adaptive_pricing: { enabled: settings.adaptivePricingEnabled },
    billing_address_collection: settings.billingAddressCollection,
    automatic_tax: { enabled: settings.automaticTaxEnabled },
    integration_identifier: `stripe_epay_gw_${randomLetters(8)}`,
    ...(settings.customerCreation === 'always' ? { customer_creation: 'always' } : {}),
    ...(settings.nameCollectionEnabled ? { name_collection: { individual: { enabled: true } } } : {}),
    ...(settings.phoneNumberCollectionEnabled ? { phone_number_collection: { enabled: true } } : {}),
    ...(lockedEmail ? { customer_email: lockedEmail } : {}),
    metadata: sharedMetadata,
    payment_intent_data: {
      metadata: sharedMetadata,
      ...(settings.statementDescriptorSuffix
        ? { statement_descriptor_suffix: settings.statementDescriptorSuffix }
        : {}),
    },
  };

  if (!excluded.includes('card')) {
    const cardOptions: Stripe.Checkout.SessionCreateParams.PaymentMethodOptions.Card = {};
    if (settings.cardRequestThreeDSecure && settings.cardRequestThreeDSecure !== 'automatic') {
      cardOptions.request_three_d_secure = settings.cardRequestThreeDSecure;
    }
    const brandsBlocked = (settings.cardBrandsBlocked ?? []).filter(Boolean);
    const fundingBlocked = (settings.cardFundingTypesBlocked ?? []).filter(Boolean);
    if (brandsBlocked.length > 0 || fundingBlocked.length > 0) {
      cardOptions.restrictions = {
        ...(brandsBlocked.length > 0
          ? {
              brands_blocked:
                brandsBlocked as Stripe.Checkout.SessionCreateParams.PaymentMethodOptions.Card.Restrictions.BrandsBlocked[],
            }
          : {}),
        ...(fundingBlocked.length > 0
          ? {
              funding_types_blocked:
                fundingBlocked as Stripe.Checkout.SessionCreateParams.PaymentMethodOptions.Card.Restrictions.FundingTypesBlocked[],
            }
          : {}),
      };
    }
    if (Object.keys(cardOptions).length > 0) {
      sessionParams.payment_method_options = { card: cardOptions };
    }
  }

  if (pmcId) {
    sessionParams.payment_method_configuration = pmcId;
  }
  if (excluded.length > 0) {
    sessionParams.excluded_payment_method_types =
      excluded as Stripe.Checkout.SessionCreateParams.ExcludedPaymentMethodType[];
  }

  const session = await stripe.checkout.sessions.create(sessionParams);
  if (!session.client_secret) {
    throw new Error('Stripe 未返回 client_secret，请检查密钥权限与 Checkout 配置');
  }

  const [updated] = await db
    .update(orders)
    .set({
      selectedMethodKey: nextMethodKey ?? null,
      buyerFeeMinor: feeResult.buyerFeeMinor,
      merchantFeeMinor: feeResult.merchantFeeMinor,
      payableAmountMinor: feeResult.totalPayableMinor,
      feeRuleSnapshot: {
        ...(order.feeRuleSnapshot ?? {}),
        matchedRules: feeResult.matchedRules,
      },
      stripeSessionId: session.id,
      stripeClientSecretEnc: encryptSecret(session.client_secret),
      updatedAt: new Date(),
    })
    .where(eq(orders.id, order.id))
    .returning();

  return {
    order: updated!,
    clientSecret: session.client_secret,
    publishableKey: creds.publishableKey,
    recreated: true,
  };
}

export async function markOrderPaidFromStripeSession(session: Stripe.Checkout.Session): Promise<boolean> {
  if (session.payment_status === 'unpaid') return false;

  const db = getDb();
  const orderId = session.metadata?.order_id;
  const [order] = orderId
    ? await db.select().from(orders).where(eq(orders.id, orderId))
    : await db.select().from(orders).where(eq(orders.stripeSessionId, session.id));

  if (!order) return false;
  if (order.status === 'paid' || order.status === 'refunded' || order.status === 'partial_refunded') {
    return false;
  }

  const piId =
    typeof session.payment_intent === 'string'
      ? session.payment_intent
      : session.payment_intent?.id ?? null;

  let paymentMethodType: string | null = null;
  let radarData: ReturnType<typeof extractRadarSnapshotFromCharge> | null = null;
  let holdNotifyOnRadarReview = false;
  let adaptivePricingEnabled = false;

  try {
    const { stripe, settings, creds } = await getActiveStripeContext();
    holdNotifyOnRadarReview = Boolean(settings.holdNotifyOnRadarReview);
    adaptivePricingEnabled = Boolean(settings.adaptivePricingEnabled);

    if (typeof session.livemode === 'boolean' && session.livemode !== (creds.mode === 'live')) {
      console.error(
        `[stripe-verify] livemode mismatch for order ${order.tradeNo}: session.livemode=${session.livemode}, mode=${creds.mode}`,
      );
      return false;
    }

    if (piId) {
      let pi: Stripe.PaymentIntent | null = null;
      try {
        pi = await stripe.paymentIntents.retrieve(piId, {
          expand: ['payment_method', 'latest_charge', 'latest_charge.review'],
        });
      } catch {
        // Restricted keys without Charges:Read / Reviews:Read fall back cleanly.
        pi = await stripe.paymentIntents.retrieve(piId, { expand: ['payment_method'] }).catch(() => null);
      }
      if (pi) {
        if (pi.payment_method && typeof pi.payment_method !== 'string') {
          paymentMethodType = pi.payment_method.type;
        }
        if (pi.latest_charge && typeof pi.latest_charge !== 'string') {
          radarData = extractRadarSnapshotFromCharge(pi.latest_charge, order.radarSnapshot);
        }
      }
    }
  } catch {
    // Non-fatal; fallback to selectedMethodKey and existing order state.
  }

  const sessionCurrency = session.currency?.toLowerCase() ?? null;
  const settlementCurrency = order.settlementCurrency.toLowerCase();
  if (sessionCurrency && sessionCurrency === settlementCurrency) {
    if (session.amount_total != null && session.amount_total < order.payableAmountMinor) {
      console.error(
        `[stripe-verify] underpayment rejected for order ${order.tradeNo}: amount_total=${session.amount_total}, expected>=${order.payableAmountMinor}`,
      );
      return false;
    }
  } else if (sessionCurrency && sessionCurrency !== settlementCurrency) {
    if (!adaptivePricingEnabled && !session.currency_conversion) {
      console.error(
        `[stripe-verify] currency mismatch rejected for order ${order.tradeNo}: session.currency=${sessionCurrency}, expected=${settlementCurrency}`,
      );
      return false;
    }
    if (session.amount_total != null && session.amount_total <= 0) {
      console.error(`[stripe-verify] non-positive adaptive amount_total for order ${order.tradeNo}`);
      return false;
    }
    if (
      session.currency_conversion?.amount_total != null &&
      session.currency_conversion.amount_total < order.payableAmountMinor
    ) {
      console.error(
        `[stripe-verify] adaptive conversion underpayment rejected for order ${order.tradeNo}: converted=${session.currency_conversion.amount_total}, expected>=${order.payableAmountMinor}`,
      );
      return false;
    }
  }

  let nextFeeSnapshot = order.feeRuleSnapshot ?? {};
  if (paymentMethodType) {
    try {
      const rules = await loadFeeRules();
      const expectedFee = calculateFees({
        amount: fromMinorUnits(order.convertedAmountMinor, order.settlementCurrency),
        currency: order.settlementCurrency,
        merchantId: order.merchantId,
        paymentMethod: paymentMethodType,
        rules,
      });
      if (expectedFee.buyerFeeMinor > order.buyerFeeMinor) {
        console.warn(
          `[fee-audit] order ${order.tradeNo} actual payment_method=${paymentMethodType} expected buyerFee=${expectedFee.buyerFeeMinor} > charged=${order.buyerFeeMinor}`,
        );
        nextFeeSnapshot = {
          ...nextFeeSnapshot,
          feeMismatch: {
            actualPaymentMethod: paymentMethodType,
            expectedBuyerFeeMinor: expectedFee.buyerFeeMinor,
            chargedBuyerFeeMinor: order.buyerFeeMinor,
          },
        };
      }
    } catch {
      // Non-fatal in case fee rule lookup fails during settlement
    }
  }

  const adaptiveCurrency = sessionCurrency && sessionCurrency !== settlementCurrency ? sessionCurrency : null;
  const adaptiveAmountMinor = adaptiveCurrency && session.amount_total != null ? session.amount_total : null;

  const isUnderOpenReview =
    radarData?.radarReviewStatus === 'open' || radarData?.radarSnapshot.outcome?.type === 'manual_review';
  const shouldHoldNotify = holdNotifyOnRadarReview && isUnderOpenReview;

  const transitioned = await db
    .update(orders)
    .set({
      status: 'paid',
      paidAt: new Date(),
      stripePaymentIntentId: piId,
      stripePaymentMethodType: paymentMethodType ?? order.selectedMethodKey ?? 'card',
      adaptiveCurrency,
      adaptiveAmountMinor,
      feeRuleSnapshot: nextFeeSnapshot,
      ...(radarData
        ? {
            radarRiskLevel: radarData.radarRiskLevel,
            radarRiskScore: radarData.radarRiskScore,
            radarReviewStatus: radarData.radarReviewStatus ?? (isUnderOpenReview ? 'open' : null),
            radarSnapshot: radarData.radarSnapshot,
          }
        : {}),
      notifyStatus: shouldHoldNotify ? 'held' : 'pending',
      nextNotifyAt: shouldHoldNotify ? null : new Date(),
      updatedAt: new Date(),
    })
    .where(and(eq(orders.id, order.id), eq(orders.status, 'pending')))
    .returning({ id: orders.id });

  if (transitioned.length === 0) {
    return false;
  }

  if (!shouldHoldNotify) {
    void dispatchMerchantNotify(order.id).catch((err) => {
      console.error('[notify] initial dispatch failed:', err);
    });
  }

  return true;
}

export async function syncOrderWithStripe(orderId: string) {
  const db = getDb();
  const [order] = await db.select().from(orders).where(eq(orders.id, orderId));
  if (!order) throw new PublicError('订单不存在', 404);
  if (!order.stripeSessionId) return order;

  const { stripe } = await getActiveStripeContext();
  const session = await stripe.checkout.sessions.retrieve(order.stripeSessionId);

  if (session.payment_status === 'paid' && order.status === 'pending') {
    await markOrderPaidFromStripeSession(session);
  } else if (session.status === 'expired' && order.status === 'pending') {
    await db
      .update(orders)
      .set({ status: 'expired', updatedAt: new Date() })
      .where(eq(orders.id, order.id));
  } else if (
    (order.status === 'paid' || order.status === 'partial_refunded' || order.status === 'refunded') &&
    order.stripePaymentIntentId
  ) {
    try {
      const pi = await stripe.paymentIntents.retrieve(order.stripePaymentIntentId, {
        expand: ['latest_charge', 'latest_charge.review'],
      });
      if (pi.latest_charge && typeof pi.latest_charge !== 'string') {
        const radarData = extractRadarSnapshotFromCharge(pi.latest_charge, order.radarSnapshot);
        const releaseHeld = order.notifyStatus === 'held' && radarData.radarReviewStatus === 'approved';
        await db
          .update(orders)
          .set({
            radarRiskLevel: radarData.radarRiskLevel,
            radarRiskScore: radarData.radarRiskScore,
            radarReviewStatus: radarData.radarReviewStatus,
            radarSnapshot: radarData.radarSnapshot,
            ...(releaseHeld ? { notifyStatus: 'pending', nextNotifyAt: new Date() } : {}),
            updatedAt: new Date(),
          })
          .where(eq(orders.id, order.id));

        if (releaseHeld) {
          void dispatchMerchantNotify(order.id).catch((err) => {
            console.error('[notify] held release dispatch failed:', err);
          });
        }
      }
    } catch {
      // Non-fatal if restricted key lacks Charges:Read / Reviews:Read.
    }
  }

  const [fresh] = await db.select().from(orders).where(eq(orders.id, order.id));
  return fresh!;
}
