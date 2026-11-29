<script setup lang="ts">
import type {
  Appearance,
  Stripe,
  StripeAddressElement,
  StripeCheckoutElementsSdk,
  StripeCheckoutLoadActionsSuccess,
  StripeCheckoutSession,
  StripeCurrencySelectorElement,
  StripeCheckoutExpressCheckoutElement,
  StripePaymentElement,
} from '@stripe/stripe-js';
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { formatMinorMoney, parseSafeHttpUrl } from '@stripe-to-epay/shared';
import { api } from '../../api/client';
import BrandMark from '../../components/ui/BrandMark.vue';
import { useTheme } from '../../composables/useTheme';
import { loadConfiguredStripe } from '../../lib/stripe-loader';

interface CashierResponse {
  siteName: string;
  merchantReturnUrl?: string | null;
  recreated?: boolean;
  order: {
    tradeNo: string;
    outTradeNo: string;
    name: string;
    customerEmail?: string;
    status: string;
    merchantName: string;
    selectedMethodKey: string | null;
    originalAmountMinor: number;
    originalCurrency: string;
    settlementCurrency: string;
    exchangeRate: string;
    convertedAmountMinor: number;
    buyerFeeMinor: number;
    payableAmountMinor: number;
    feeRuleSnapshot?: {
      matchedRules?: Array<{ ruleName: string; bearer: string; formulaText: string; feeAmount: number }>;
    };
    expiresAt: string;
  };
  stripe: {
    publishableKey: string;
    clientSecret: string | null;
    adaptivePricingEnabled: boolean;
    expressCheckoutEnabled: boolean;
    appearanceTheme: 'stripe' | 'night' | 'flat';
    accentColor: string;
    mode: 'test' | 'live';
    advancedFraudSignalsEnabled: boolean;
    showFraudPrivacyNotice: boolean;
    billingAddressCollection: 'auto' | 'required';
    automaticTaxEnabled: boolean;
    nameCollectionEnabled: boolean;
    phoneNumberCollectionEnabled: boolean;
  };
}

const SYSTEM_FONT_STACK =
  "ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, 'Segoe UI', 'PingFang SC', 'Hiragino Sans GB', 'Microsoft YaHei', sans-serif";

function parseHexRgb(hex: string): [number, number, number] | null {
  const cleaned = hex.trim().replace(/^#/, '');
  if (!/^[0-9a-fA-F]{6}$/.test(cleaned)) return null;
  return [
    parseInt(cleaned.slice(0, 2), 16),
    parseInt(cleaned.slice(2, 4), 16),
    parseInt(cleaned.slice(4, 6), 16),
  ];
}

function relativeLuminance([r, g, b]: [number, number, number]): number {
  const linear = [r, g, b].map((v) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * linear[0]! + 0.7152 * linear[1]! + 0.0722 * linear[2]!;
}

function resolveAccentColor(rawAccent: string | undefined, dark: boolean): {
  primary: string;
  onPrimary: string;
  focusRing: string;
} {
  const fallback = dark ? '#f4f4f5' : '#18181b';
  const parsed = rawAccent ? parseHexRgb(rawAccent) : null;
  let primary = fallback;

  if (parsed) {
    const lum = relativeLuminance(parsed);
    // Avoid unreadable dark-on-dark (e.g. default #0f172a) or pale-on-light accents.
    if (dark ? lum >= 0.08 : lum <= 0.75) {
      primary = rawAccent!.trim();
    }
  }

  const rgb = parseHexRgb(primary) ?? (dark ? [244, 244, 245] : [24, 24, 27]);
  const lum = relativeLuminance(rgb);
  const onPrimary = lum > 0.4 ? '#09090b' : '#ffffff';
  const focusRing = `0 0 0 2px rgba(${rgb[0]}, ${rgb[1]}, ${rgb[2]}, ${dark ? '0.18' : '0.14'})`;

  return { primary, onPrimary, focusRing };
}

function buildStripeAppearance(
  dark: boolean,
  configuredTheme: 'stripe' | 'night' | 'flat',
  accentColor?: string,
): Appearance {
  const { primary, onPrimary, focusRing } = resolveAccentColor(accentColor, dark);

  if (dark) {
    const isNeutralPrimary = primary === '#f4f4f5';
    return {
      theme: 'night',
      variables: {
        fontFamily: SYSTEM_FONT_STACK,
        fontSizeBase: '14px',
        spacingUnit: '4px',
        borderRadius: '10px',
        colorPrimary: primary,
        accessibleColorOnColorPrimary: onPrimary,
        colorBackground: '#09090b',
        colorText: '#f4f4f5',
        colorTextSecondary: '#a1a1aa',
        colorTextPlaceholder: '#71717a',
        colorDanger: '#f87171',
        colorSuccess: '#34d399',
        iconColor: '#a1a1aa',
        iconHoverColor: '#f4f4f5',
        tabIconColor: '#a1a1aa',
        tabIconHoverColor: '#f4f4f5',
        tabIconSelectedColor: '#fafafa',
      },
      rules: {
        '.Label': {
          color: '#a1a1aa',
          fontSize: '12px',
          fontWeight: '500',
          marginBottom: '6px',
        },
        '.Input': {
          backgroundColor: '#09090b',
          border: '1px solid #27272a',
          boxShadow: 'none',
          color: '#f4f4f5',
          padding: '10px 12px',
          transition: 'border-color 0.15s ease, box-shadow 0.15s ease',
        },
        '.Input:hover': {
          borderColor: '#3f3f46',
        },
        '.Input:focus': {
          borderColor: isNeutralPrimary ? '#71717a' : primary,
          boxShadow: focusRing,
          outline: 'none',
        },
        '.Input--invalid': {
          borderColor: '#ef4444',
          boxShadow: 'none',
        },
        '.Tab': {
          backgroundColor: '#09090b',
          border: '1px solid #27272a',
          boxShadow: 'none',
          color: '#a1a1aa',
          transition: 'border-color 0.15s ease, background-color 0.15s ease, color 0.15s ease',
        },
        '.Tab:hover': {
          backgroundColor: '#141417',
          borderColor: '#3f3f46',
          color: '#f4f4f5',
        },
        '.Tab--selected': {
          backgroundColor: '#27272a',
          borderColor: isNeutralPrimary ? '#52525b' : primary,
          color: '#fafafa',
          boxShadow: 'none',
        },
        '.Tab--selected:hover': {
          backgroundColor: '#27272a',
          borderColor: isNeutralPrimary ? '#71717a' : primary,
          color: '#fafafa',
        },
        '.TabLabel': {
          color: '#a1a1aa',
          fontWeight: '500',
        },
        '.TabLabel--selected': {
          color: '#fafafa',
        },
        '.Block': {
          backgroundColor: '#09090b',
          border: '1px solid #27272a',
          boxShadow: 'none',
        },
        '.AccordionItem': {
          backgroundColor: '#09090b',
          border: '1px solid #27272a',
          boxShadow: 'none',
        },
        '.PickerItem': {
          backgroundColor: '#09090b',
          border: '1px solid #27272a',
          boxShadow: 'none',
          color: '#e4e4e7',
        },
        '.PickerItem:hover': {
          backgroundColor: '#141417',
          borderColor: '#3f3f46',
        },
        '.PickerItem--selected': {
          backgroundColor: '#27272a',
          borderColor: isNeutralPrimary ? '#52525b' : primary,
          color: '#fafafa',
          boxShadow: 'none',
        },
        '.CheckboxInput': {
          backgroundColor: '#09090b',
          borderColor: '#3f3f46',
        },
        '.CheckboxInput--checked': {
          backgroundColor: primary,
          borderColor: primary,
        },
        '.Error': {
          color: '#f87171',
          fontSize: '12px',
        },
      },
    };
  }

  const isFlat = configuredTheme === 'flat';
  const surfaceBg = isFlat ? '#f4f4f5' : '#ffffff';

  return {
    theme: isFlat ? 'flat' : 'stripe',
    variables: {
      fontFamily: SYSTEM_FONT_STACK,
      fontSizeBase: '14px',
      spacingUnit: '4px',
      borderRadius: '10px',
      colorPrimary: primary,
      accessibleColorOnColorPrimary: onPrimary,
      colorBackground: surfaceBg,
      colorText: '#18181b',
      colorTextSecondary: '#71717a',
      colorTextPlaceholder: '#a1a1aa',
      colorDanger: '#dc2626',
      colorSuccess: '#059669',
    },
    rules: {
      '.Label': {
        color: '#52525b',
        fontSize: '12px',
        fontWeight: '500',
        marginBottom: '6px',
      },
      '.Input': {
        backgroundColor: surfaceBg,
        border: '1px solid #e4e4e7',
        boxShadow: 'none',
        color: '#18181b',
        padding: '10px 12px',
        transition: 'border-color 0.15s ease, box-shadow 0.15s ease',
      },
      '.Input:hover': {
        borderColor: '#d4d4d8',
      },
      '.Input:focus': {
        borderColor: primary,
        boxShadow: focusRing,
        outline: 'none',
      },
      '.Input--invalid': {
        borderColor: '#dc2626',
        boxShadow: 'none',
      },
      '.Tab': {
        backgroundColor: surfaceBg,
        border: '1px solid #e4e4e7',
        boxShadow: 'none',
        color: '#52525b',
        transition: 'border-color 0.15s ease, background-color 0.15s ease, color 0.15s ease',
      },
      '.Tab:hover': {
        backgroundColor: '#fafafa',
        borderColor: '#d4d4d8',
        color: '#18181b',
      },
      '.Tab--selected': {
        backgroundColor: '#ffffff',
        borderColor: primary,
        color: '#09090b',
        boxShadow: '0 1px 2px 0 rgba(0, 0, 0, 0.04)',
      },
      '.TabLabel': {
        fontWeight: '500',
      },
      '.Block': {
        backgroundColor: '#fafafa',
        border: '1px solid #e4e4e7',
        boxShadow: 'none',
      },
      '.PickerItem': {
        backgroundColor: '#ffffff',
        border: '1px solid #e4e4e7',
        boxShadow: 'none',
        color: '#18181b',
      },
      '.PickerItem:hover': {
        backgroundColor: '#fafafa',
        borderColor: '#d4d4d8',
      },
      '.PickerItem--selected': {
        backgroundColor: '#f4f4f5',
        borderColor: primary,
        color: '#09090b',
        boxShadow: 'none',
      },
      '.Error': {
        color: '#dc2626',
        fontSize: '12px',
      },
    },
  };
}

const route = useRoute();
const router = useRouter();
const { isDark, toggleTheme } = useTheme();
const tradeNo = computed(() => String(route.params.tradeNo || ''));

const loading = ref(true);
const paymentElementReady = ref(false);
const actionsLoading = ref(false);
const actionsReady = ref(false);
const submitting = ref(false);
const errorMessage = ref('');
const paymentError = ref('');
const email = ref('');
const emailError = ref('');
const individualName = ref('');
const nameError = ref('');
const phoneNumber = ref('');
const phoneError = ref('');
const data = ref<CashierResponse | null>(null);
const liveTotalText = ref<string>('');
const hasExpressMethods = ref(false);
const remainingSeconds = ref(0);

const emailInputEl = ref<HTMLInputElement | null>(null);
const nameInputEl = ref<HTMLInputElement | null>(null);
const phoneInputEl = ref<HTMLInputElement | null>(null);
const billingAddressMountEl = ref<HTMLElement | null>(null);
const paymentMountEl = ref<HTMLElement | null>(null);
const currencyMountEl = ref<HTMLElement | null>(null);
const expressMountEl = ref<HTMLElement | null>(null);

let stripeInstance: Stripe | null = null;
let checkoutSdk: StripeCheckoutElementsSdk | null = null;
let checkoutActions: StripeCheckoutLoadActionsSuccess | null = null;
let billingAddressElement: StripeAddressElement | null = null;
let paymentElement: StripePaymentElement | null = null;
let currencyElement: StripeCurrencySelectorElement | null = null;
let expressElement: StripeCheckoutExpressCheckoutElement | null = null;
let countdownTimer: ReturnType<typeof setInterval> | null = null;

const buyerRules = computed(() =>
  (data.value?.order.feeRuleSnapshot?.matchedRules ?? []).filter((r) => r.bearer === 'buyer'),
);

const countdownText = computed(() => {
  if (remainingSeconds.value <= 0) return '00:00';
  const m = Math.floor(remainingSeconds.value / 60);
  const s = remainingSeconds.value % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
});

const isExpiringSoon = computed(() => remainingSeconds.value > 0 && remainingSeconds.value <= 180);

const displayTotal = computed(() => {
  if (liveTotalText.value) return liveTotalText.value;
  if (!data.value) return '';
  return formatMinorMoney(data.value.order.payableAmountMinor, data.value.order.settlementCurrency);
});

const isCurrencyConverted = computed(() => {
  if (!data.value) return false;
  return data.value.order.originalCurrency !== data.value.order.settlementCurrency;
});

const isEmailLocked = computed(() => Boolean(data.value?.order.customerEmail));
const safeMerchantReturnUrl = computed(() => parseSafeHttpUrl(data.value?.merchantReturnUrl));
const shouldMountBillingAddress = computed(() =>
  Boolean(data.value?.stripe.billingAddressCollection === 'required' || data.value?.stripe.automaticTaxEnabled),
);

function unmountElements() {
  billingAddressElement?.unmount();
  paymentElement?.unmount();
  currencyElement?.unmount();
  expressElement?.unmount();
  billingAddressElement = null;
  paymentElement = null;
  currencyElement = null;
  expressElement = null;
  checkoutSdk = null;
  checkoutActions = null;
  paymentElementReady.value = false;
  actionsLoading.value = false;
  actionsReady.value = false;
  hasExpressMethods.value = false;
  liveTotalText.value = '';
  emailError.value = '';
  nameError.value = '';
  phoneError.value = '';
}

function syncFromSession(session: StripeCheckoutSession) {
  if (session.total?.total?.amount) {
    liveTotalText.value = session.total.total.amount;
  }
  if (session.email && !email.value) {
    email.value = session.email;
  }
  if (session.nameCollection?.individualName && !individualName.value) {
    individualName.value = session.nameCollection.individualName;
  }
  if (session.phoneNumber && !phoneNumber.value) {
    phoneNumber.value = session.phoneNumber;
  }
}

watch(isDark, (dark) => {
  if (checkoutSdk && data.value) {
    checkoutSdk.changeAppearance(
      buildStripeAppearance(dark, data.value.stripe.appearanceTheme, data.value.stripe.accentColor),
    );
  }
});

async function mountStripeElements(payload: CashierResponse) {
  unmountElements();
  if (payload.order.status !== 'pending' || !payload.stripe.clientSecret || !payload.stripe.publishableKey) {
    return;
  }

  actionsLoading.value = true;
  if (!stripeInstance) {
    stripeInstance = await loadConfiguredStripe(payload.stripe.publishableKey, {
      advancedFraudSignals: payload.stripe.advancedFraudSignalsEnabled,
    });
  }
  if (!stripeInstance) {
    paymentError.value = 'Stripe SDK 加载失败，请刷新重试';
    paymentElementReady.value = true;
    actionsLoading.value = false;
    return;
  }

  await nextTick();

  const checkout = stripeInstance.initCheckoutElementsSdk({
    clientSecret: payload.stripe.clientSecret,
    adaptivePricing: { allowed: payload.stripe.adaptivePricingEnabled },
    elementsOptions: {
      appearance: buildStripeAppearance(
        isDark.value,
        payload.stripe.appearanceTheme,
        payload.stripe.accentColor,
      ),
    },
  });
  checkoutSdk = checkout;

  checkout.on('change', (session) => {
    syncFromSession(session);
  });

  const orderPref = payload.order.selectedMethodKey ? [payload.order.selectedMethodKey] : undefined;

  if (payload.stripe.adaptivePricingEnabled && currencyMountEl.value) {
    currencyElement = checkout.createCurrencySelectorElement();
    currencyElement.mount(currencyMountEl.value);
  }

  if (payload.stripe.expressCheckoutEnabled && expressMountEl.value) {
    expressElement = checkout.createExpressCheckoutElement();
    expressElement.on('ready', (ev) => {
      hasExpressMethods.value = Boolean(ev.availablePaymentMethods);
    });
    expressElement.on('confirm', async (ev) => {
      if (!checkoutActions) return;
      const res = await checkoutActions.confirm({ expressCheckoutConfirmEvent: ev });
      if (res.type === 'error') {
        paymentError.value = res.error.message;
      }
    });
    expressElement.mount(expressMountEl.value);
  }

  if (
    (payload.stripe.billingAddressCollection === 'required' || payload.stripe.automaticTaxEnabled) &&
    billingAddressMountEl.value
  ) {
    billingAddressElement = checkout.createBillingAddressElement({
      display: { name: 'full' },
    });
    billingAddressElement.mount(billingAddressMountEl.value);
  }

  if (paymentMountEl.value) {
    paymentElement = checkout.createPaymentElement({
      layout: 'tabs',
      ...(orderPref ? { paymentMethodOrder: orderPref } : {}),
    });
    paymentElement.on('ready', () => {
      paymentElementReady.value = true;
    });
    paymentElement.on('loaderror', (ev) => {
      paymentElementReady.value = true;
      paymentError.value = ev.error.message || '支付组件加载失败，请刷新重试';
    });
    paymentElement.mount(paymentMountEl.value);
  } else {
    paymentElementReady.value = true;
  }

  const actionsRes = await checkout.loadActions();
  actionsLoading.value = false;
  if (actionsRes.type === 'success') {
    checkoutActions = actionsRes.actions;
    actionsReady.value = true;
    syncFromSession(actionsRes.actions.getSession());
  } else {
    paymentError.value = actionsRes.error.message;
    paymentElementReady.value = true;
  }
}

function startCountdown(expiresAtIso: string) {
  if (countdownTimer) clearInterval(countdownTimer);
  const update = () => {
    const diff = Math.floor((new Date(expiresAtIso).getTime() - Date.now()) / 1000);
    remainingSeconds.value = Math.max(0, diff);
  };
  update();
  countdownTimer = setInterval(update, 1000);
}

async function loadOrder() {
  loading.value = true;
  errorMessage.value = '';
  try {
    const res = await api.get<CashierResponse>(`/api/cashier/${encodeURIComponent(tradeNo.value)}`);
    data.value = res;
    email.value = res.order.customerEmail || '';
    startCountdown(res.order.expiresAt);
    loading.value = false;
    await mountStripeElements(res);
  } catch (err) {
    errorMessage.value = err instanceof Error ? err.message : '加载订单失败';
    loading.value = false;
  }
}

async function handleEmailBlur() {
  if (isEmailLocked.value || !checkoutActions) return;
  const trimmed = email.value.trim();
  if (!trimmed) return;
  if (checkoutActions.getSession().email === trimmed) {
    emailError.value = '';
    return;
  }
  const res = await checkoutActions.updateEmail(trimmed);
  if (res.type === 'error') {
    emailError.value = res.error.message;
  } else {
    emailError.value = '';
  }
}

function extractActionError(err: unknown, fallback: string): string {
  if (err && typeof err === 'object' && 'message' in err && typeof (err as { message?: unknown }).message === 'string') {
    return (err as { message: string }).message;
  }
  return fallback;
}

async function handleNameBlur() {
  if (!data.value?.stripe.nameCollectionEnabled || !checkoutActions) return;
  const trimmed = individualName.value.trim();
  if (!trimmed) return;
  if (checkoutActions.getSession().nameCollection?.individualName === trimmed) {
    nameError.value = '';
    return;
  }
  const res = await checkoutActions.updateIndividualName(trimmed);
  if (res.type === 'error') {
    nameError.value = extractActionError(res.error, '姓名格式无效');
  } else {
    nameError.value = '';
  }
}

async function handlePhoneBlur() {
  if (!data.value?.stripe.phoneNumberCollectionEnabled || !checkoutActions) return;
  const trimmed = phoneNumber.value.trim();
  if (!trimmed) return;
  if (checkoutActions.getSession().phoneNumber === trimmed) {
    phoneError.value = '';
    return;
  }
  const res = await checkoutActions.updatePhoneNumber(trimmed);
  if (res.type === 'error') {
    phoneError.value = extractActionError(res.error, '联系电话格式无效');
  } else {
    phoneError.value = '';
  }
}

async function handlePay() {
  if (!checkoutActions || submitting.value) return;
  const trimmedEmail = email.value.trim();
  if (!isEmailLocked.value && !trimmedEmail) {
    emailError.value = '请输入电子邮箱地址';
    emailInputEl.value?.focus();
    return;
  }

  const requireName = Boolean(data.value?.stripe.nameCollectionEnabled);
  const trimmedName = individualName.value.trim();
  if (requireName && !trimmedName) {
    nameError.value = '请输入持卡人或联系人姓名';
    nameInputEl.value?.focus();
    return;
  }

  const requirePhone = Boolean(data.value?.stripe.phoneNumberCollectionEnabled);
  const trimmedPhone = phoneNumber.value.trim();
  if (requirePhone && !trimmedPhone) {
    phoneError.value = '请输入联系电话';
    phoneInputEl.value?.focus();
    return;
  }

  submitting.value = true;
  paymentError.value = '';
  emailError.value = '';
  nameError.value = '';
  phoneError.value = '';
  try {
    if (!isEmailLocked.value && checkoutActions.getSession().email !== trimmedEmail) {
      const emailRes = await checkoutActions.updateEmail(trimmedEmail);
      if (emailRes.type === 'error') {
        emailError.value = emailRes.error.message;
        emailInputEl.value?.focus();
        return;
      }
    }

    if (requireName && checkoutActions.getSession().nameCollection?.individualName !== trimmedName) {
      const nameRes = await checkoutActions.updateIndividualName(trimmedName);
      if (nameRes.type === 'error') {
        nameError.value = extractActionError(nameRes.error, '姓名格式无效');
        nameInputEl.value?.focus();
        return;
      }
    }

    if (requirePhone && checkoutActions.getSession().phoneNumber !== trimmedPhone) {
      const phoneRes = await checkoutActions.updatePhoneNumber(trimmedPhone);
      if (phoneRes.type === 'error') {
        phoneError.value = extractActionError(phoneRes.error, '联系电话格式无效');
        phoneInputEl.value?.focus();
        return;
      }
    }

    const res = await checkoutActions.confirm({
      redirect: 'if_required',
    });
    if (res.type === 'error') {
      paymentError.value = res.error.message;
    } else {
      await router.push({ name: 'checkout-return', params: { tradeNo: tradeNo.value } });
    }
  } catch (err) {
    paymentError.value = err instanceof Error ? err.message : '支付提交失败';
  } finally {
    submitting.value = false;
  }
}

onMounted(loadOrder);
onUnmounted(() => {
  unmountElements();
  if (countdownTimer) clearInterval(countdownTimer);
});
</script>

<template>
  <div class="min-h-screen bg-zinc-50 dark:bg-zinc-950 text-zinc-900 dark:text-zinc-100 py-6 sm:py-10 px-4">
    <div class="max-w-5xl mx-auto">
      <div v-if="loading" class="card-surface p-12 text-center text-sm text-zinc-500 dark:text-zinc-400">
        <span class="i-lucide-loader-2 animate-spin text-xl mr-2" />
        正在加载订单...
      </div>

      <div v-else-if="errorMessage" class="card-surface max-w-md mx-auto p-8 text-center">
        <span class="i-lucide-alert-circle text-3xl text-red-500 mb-3" />
        <h1 class="text-base font-semibold mb-1.5">无法打开收银台</h1>
        <p class="text-sm text-zinc-500 dark:text-zinc-400">{{ errorMessage }}</p>
      </div>

      <template v-else-if="data">
        <header class="flex items-center justify-between gap-3 mb-6">
          <div class="flex items-center gap-2.5 min-w-0">
            <BrandMark size="md" />
            <span class="font-semibold text-base tracking-tight truncate">{{ data.siteName }}</span>
            <span
              v-if="data.stripe.mode === 'test'"
              class="px-2 py-0.5 text-xs font-medium rounded-full bg-amber-100 text-amber-800 dark:bg-amber-950/80 dark:text-amber-300 border border-amber-200/70 dark:border-amber-800/60 shrink-0"
            >
              测试模式
            </span>
          </div>
          <div class="flex items-center gap-2 shrink-0">
            <div
              v-if="data.order.status === 'pending'"
              class="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full border text-xs tabular-nums transition"
              :class="
                remainingSeconds <= 0
                  ? 'bg-red-50 dark:bg-red-950/40 border-red-200 dark:border-red-900/70 text-red-600 dark:text-red-400'
                  : isExpiringSoon
                    ? 'bg-amber-50 dark:bg-amber-950/40 border-amber-200 dark:border-amber-900/70 text-amber-700 dark:text-amber-300'
                    : 'bg-white dark:bg-zinc-900 border-zinc-200/90 dark:border-zinc-800 text-zinc-600 dark:text-zinc-400'
              "
            >
              <span class="i-lucide-clock text-3.5" />
              <span>{{ remainingSeconds <= 0 ? '订单已超时' : `剩余 ${countdownText}` }}</span>
            </div>
            <button
              type="button"
              class="btn-ghost h-8 px-2 text-xs"
              :aria-label="isDark ? '切换到浅色模式' : '切换到深色模式'"
              @click="toggleTheme"
            >
              <span :class="isDark ? 'i-lucide-sun text-4' : 'i-lucide-moon text-4'" />
            </button>
          </div>
        </header>

        <div
          v-if="data.order.status !== 'pending'"
          class="card-surface max-w-md mx-auto p-8 text-center"
        >
          <span
            class="text-4xl mb-3"
            :class="
              data.order.status === 'paid'
                ? 'i-lucide-check-circle-2 text-emerald-500'
                : 'i-lucide-x-circle text-zinc-400'
            "
          />
          <h1 class="text-lg font-semibold mb-2">
            {{ data.order.status === 'paid' ? '订单已完成支付' : '订单已关闭' }}
          </h1>
          <p class="text-sm text-zinc-500 dark:text-zinc-400 mb-5 break-all">订单号：{{ data.order.outTradeNo }}</p>
          <a
            v-if="safeMerchantReturnUrl"
            :href="safeMerchantReturnUrl"
            rel="noopener noreferrer"
            class="btn-primary no-underline"
          >
            返回商户页面
          </a>
        </div>

        <div v-else class="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          <section class="lg:col-span-5 lg:sticky lg:top-8 flex flex-col gap-4">
            <div class="card-surface p-6">
              <div class="text-xs font-medium text-zinc-500 dark:text-zinc-400 mb-1.5">
                {{ data.order.merchantName }}
              </div>
              <h1 class="text-lg font-semibold leading-snug tracking-tight text-zinc-900 dark:text-zinc-50 break-all mb-4">
                {{ data.order.name }}
              </h1>

              <div class="space-y-2.5 text-sm border-t border-zinc-100 dark:border-zinc-800 pt-4">
                <div class="flex items-start justify-between gap-4">
                  <span class="text-zinc-500 dark:text-zinc-400 shrink-0">商户单号</span>
                  <span class="font-mono text-xs text-zinc-700 dark:text-zinc-300 break-all text-right pt-0.5">
                    {{ data.order.outTradeNo }}
                  </span>
                </div>
                <div v-if="data.order.customerEmail" class="flex items-start justify-between gap-4">
                  <span class="text-zinc-500 dark:text-zinc-400 shrink-0">用户邮箱</span>
                  <span class="text-xs text-zinc-700 dark:text-zinc-300 break-all text-right pt-0.5">
                    {{ data.order.customerEmail }}
                  </span>
                </div>
                <div class="flex items-center justify-between gap-4">
                  <span class="text-zinc-500 dark:text-zinc-400 shrink-0">商品金额</span>
                  <span class="tabular-nums font-medium text-zinc-900 dark:text-zinc-100">
                    {{ formatMinorMoney(data.order.convertedAmountMinor, data.order.settlementCurrency) }}
                  </span>
                </div>
                <div v-if="isCurrencyConverted" class="flex items-center justify-between gap-4 text-xs text-zinc-400 dark:text-zinc-500">
                  <span class="shrink-0">原单金额</span>
                  <span class="tabular-nums text-right">
                    {{ formatMinorMoney(data.order.originalAmountMinor, data.order.originalCurrency) }}
                    (汇率 {{ data.order.exchangeRate }})
                  </span>
                </div>
                <div v-if="data.order.buyerFeeMinor > 0" class="flex items-start justify-between gap-4">
                  <span class="text-zinc-500 dark:text-zinc-400">
                    交易手续费
                    <span v-if="buyerRules.length" class="text-xs text-zinc-400 dark:text-zinc-500">
                      ({{ buyerRules.map((r) => r.formulaText).join(' + ') }})
                    </span>
                  </span>
                  <span class="tabular-nums font-medium text-zinc-900 dark:text-zinc-100 shrink-0">
                    + {{ formatMinorMoney(data.order.buyerFeeMinor, data.order.settlementCurrency) }}
                  </span>
                </div>
              </div>

              <div class="flex items-baseline justify-between mt-4 pt-4 border-t border-zinc-200 dark:border-zinc-800">
                <span class="text-sm font-medium text-zinc-600 dark:text-zinc-300">应付总额</span>
                <span class="text-2xl font-bold tracking-tight tabular-nums text-zinc-900 dark:text-zinc-50">
                  {{ displayTotal }}
                </span>
              </div>

              <div v-if="data.stripe.adaptivePricingEnabled" class="mt-4 pt-4 border-t border-zinc-100 dark:border-zinc-800">
                <div class="text-xs font-medium text-zinc-500 dark:text-zinc-400 mb-2">支付币种</div>
                <div ref="currencyMountEl" />
              </div>
            </div>
          </section>

          <section class="lg:col-span-7 card-surface p-6">
            <div v-show="data.stripe.expressCheckoutEnabled && hasExpressMethods" class="mb-5">
              <div ref="expressMountEl" />
              <div class="flex items-center gap-3 my-5">
                <div class="flex-1 border-t border-zinc-200 dark:border-zinc-800" />
                <span class="text-xs text-zinc-400 dark:text-zinc-500 shrink-0">或使用以下方式</span>
                <div class="flex-1 border-t border-zinc-200 dark:border-zinc-800" />
              </div>
            </div>

            <div class="mb-4">
              <div class="flex items-center justify-between gap-2 mb-1.5">
                <label for="checkout-email" class="block text-xs font-medium text-zinc-700 dark:text-zinc-300">
                  电子邮箱 <span v-if="!isEmailLocked" class="text-red-500">*</span>
                </label>
                <span
                  v-if="isEmailLocked"
                  class="inline-flex items-center gap-1 text-[11px] text-zinc-500 dark:text-zinc-400"
                >
                  <span class="i-lucide-lock text-3" />
                  <span>已锁定，不可修改</span>
                </span>
              </div>
              <input
                id="checkout-email"
                ref="emailInputEl"
                v-model="email"
                type="email"
                autocomplete="email"
                inputmode="email"
                placeholder="name@example.com"
                class="input-base !h-10"
                :class="[
                  emailError ? '!border-red-400 dark:!border-red-700 focus:!border-red-500 focus:!ring-red-500/20' : '',
                  isEmailLocked
                    ? '!bg-zinc-100 dark:!bg-zinc-800/70 !text-zinc-600 dark:!text-zinc-300 cursor-not-allowed'
                    : '',
                ]"
                :readonly="isEmailLocked"
                :disabled="submitting || isEmailLocked"
                @input="emailError = ''"
                @blur="handleEmailBlur"
              />
              <p v-if="emailError" class="mt-1.5 text-xs text-red-600 dark:text-red-400">
                {{ emailError }}
              </p>
            </div>

            <div
              v-if="data.stripe.nameCollectionEnabled || data.stripe.phoneNumberCollectionEnabled"
              class="grid grid-cols-1 sm:grid-cols-2 gap-3.5 mb-4"
            >
              <div v-if="data.stripe.nameCollectionEnabled" class="min-w-0">
                <label for="checkout-name" class="block text-xs font-medium text-zinc-700 dark:text-zinc-300 mb-1.5">
                  姓名 <span class="text-red-500">*</span>
                </label>
                <input
                  id="checkout-name"
                  ref="nameInputEl"
                  v-model="individualName"
                  type="text"
                  autocomplete="name"
                  placeholder="张三 / Full Name"
                  class="input-base !h-10"
                  :class="nameError ? '!border-red-400 dark:!border-red-700' : ''"
                  :disabled="submitting"
                  @input="nameError = ''"
                  @blur="handleNameBlur"
                />
                <p v-if="nameError" class="mt-1.5 text-xs text-red-600 dark:text-red-400">
                  {{ nameError }}
                </p>
              </div>
              <div v-if="data.stripe.phoneNumberCollectionEnabled" class="min-w-0">
                <label for="checkout-phone" class="block text-xs font-medium text-zinc-700 dark:text-zinc-300 mb-1.5">
                  联系电话 <span class="text-red-500">*</span>
                </label>
                <input
                  id="checkout-phone"
                  ref="phoneInputEl"
                  v-model="phoneNumber"
                  type="tel"
                  autocomplete="tel"
                  placeholder="+86 138 0000 0000"
                  class="input-base !h-10"
                  :class="phoneError ? '!border-red-400 dark:!border-red-700' : ''"
                  :disabled="submitting"
                  @input="phoneError = ''"
                  @blur="handlePhoneBlur"
                />
                <p v-if="phoneError" class="mt-1.5 text-xs text-red-600 dark:text-red-400">
                  {{ phoneError }}
                </p>
              </div>
            </div>

            <div v-show="shouldMountBillingAddress" class="mb-4">
              <div ref="billingAddressMountEl" />
            </div>

            <div class="relative min-h-48">
              <div
                v-if="!paymentElementReady"
                class="absolute inset-0 z-10 space-y-3 py-1 bg-white dark:bg-zinc-900 animate-pulse"
                aria-hidden="true"
              >
                <div class="grid grid-cols-2 gap-3">
                  <div class="h-14 rounded-lg bg-zinc-100 dark:bg-zinc-800/80" />
                  <div class="h-14 rounded-lg bg-zinc-100 dark:bg-zinc-800/80" />
                </div>
                <div class="h-10 rounded-lg bg-zinc-100 dark:bg-zinc-800/80" />
                <div class="grid grid-cols-2 gap-3">
                  <div class="h-10 rounded-lg bg-zinc-100 dark:bg-zinc-800/80" />
                  <div class="h-10 rounded-lg bg-zinc-100 dark:bg-zinc-800/80" />
                </div>
              </div>
              <div ref="paymentMountEl" />
            </div>

            <div
              v-if="paymentError"
              role="alert"
              class="mt-4 px-3.5 py-2.5 rounded-lg bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900/80 text-xs text-red-700 dark:text-red-300 flex items-center gap-2"
            >
              <span class="i-lucide-alert-circle shrink-0" />
              <span>{{ paymentError }}</span>
            </div>

            <button
              type="button"
              class="btn-primary w-full h-11 mt-5 text-sm font-semibold"
              :disabled="submitting || !actionsReady || remainingSeconds <= 0"
              @click="handlePay"
            >
              <span v-if="submitting || actionsLoading" class="i-lucide-loader-2 animate-spin" />
              <span>
                {{
                  submitting
                    ? '正在处理...'
                    : actionsLoading
                      ? '正在加载支付方式...'
                      : !actionsReady
                        ? '支付组件未就绪'
                        : remainingSeconds <= 0
                          ? '订单已超时'
                          : `立即支付 ${displayTotal}`
                }}
              </span>
            </button>

            <div class="mt-4 flex items-center justify-center gap-1.5 text-xs text-zinc-400 dark:text-zinc-500">
              <span class="i-lucide-lock text-3" />
              <span>由 Stripe 安全加密处理</span>
            </div>

            <p
              v-if="data.stripe.advancedFraudSignalsEnabled && data.stripe.showFraudPrivacyNotice"
              class="mt-2.5 text-[11px] leading-relaxed text-center text-zinc-400 dark:text-zinc-500"
            >
              本页面启用 Stripe Radar 高级欺诈检测，Stripe 会收集设备与交互安全特征以保护交易安全。查看
              <a
                href="https://stripe.com/privacy"
                target="_blank"
                rel="noopener noreferrer"
                class="underline underline-offset-2 hover:text-zinc-600 dark:hover:text-zinc-300"
              >
                Stripe 隐私政策
              </a>
              。
            </p>
          </section>
        </div>
      </template>
    </div>
  </div>
</template>
