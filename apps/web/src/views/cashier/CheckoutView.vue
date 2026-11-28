<script setup lang="ts">
import {
  loadStripe,
  type Stripe,
  type StripeCheckoutElementsSdk,
  type StripeCheckoutLoadActionsSuccess,
  type StripeCheckoutSession,
  type StripeCurrencySelectorElement,
  type StripeCheckoutExpressCheckoutElement,
  type StripePaymentElement,
} from '@stripe/stripe-js';
import { RadioGroupItem, RadioGroupRoot } from 'reka-ui';
import { computed, nextTick, onMounted, onUnmounted, ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { formatMinorMoney, formatMoney } from '@stripe-to-epay/shared';
import { api } from '../../api/client';

interface PaymentMethodItem {
  epayType: string;
  key: string;
  displayName: string;
  icon: string;
  buyerFeeMinor: number;
  buyerFeeAmount: number;
}

interface CashierResponse {
  siteName: string;
  merchantReturnUrl?: string | null;
  recreated?: boolean;
  order: {
    tradeNo: string;
    outTradeNo: string;
    name: string;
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
  };
  paymentMethods: PaymentMethodItem[];
}

const route = useRoute();
const router = useRouter();
const tradeNo = computed(() => String(route.params.tradeNo || ''));

const loading = ref(true);
const switchingMethod = ref(false);
const submitting = ref(false);
const errorMessage = ref('');
const paymentError = ref('');
const data = ref<CashierResponse | null>(null);
const selectedMethod = ref<string>('auto');
const liveTotalText = ref<string>('');
const hasExpressMethods = ref(false);
const remainingSeconds = ref(0);

const paymentMountEl = ref<HTMLElement | null>(null);
const currencyMountEl = ref<HTMLElement | null>(null);
const expressMountEl = ref<HTMLElement | null>(null);

let stripeInstance: Stripe | null = null;
let checkoutSdk: StripeCheckoutElementsSdk | null = null;
let checkoutActions: StripeCheckoutLoadActionsSuccess | null = null;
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

const displayTotal = computed(() => {
  if (liveTotalText.value) return liveTotalText.value;
  if (!data.value) return '';
  return formatMinorMoney(data.value.order.payableAmountMinor, data.value.order.settlementCurrency);
});

const isCurrencyConverted = computed(() => {
  if (!data.value) return false;
  return data.value.order.originalCurrency !== data.value.order.settlementCurrency;
});

function unmountElements() {
  paymentElement?.unmount();
  currencyElement?.unmount();
  expressElement?.unmount();
  paymentElement = null;
  currencyElement = null;
  expressElement = null;
  checkoutSdk = null;
  checkoutActions = null;
  hasExpressMethods.value = false;
  liveTotalText.value = '';
}

function updateLiveTotalFromSession(session: StripeCheckoutSession) {
  if (session.total?.total?.amount) {
    liveTotalText.value = session.total.total.amount;
  }
}

async function mountStripeElements(payload: CashierResponse) {
  unmountElements();
  if (payload.order.status !== 'pending' || !payload.stripe.clientSecret || !payload.stripe.publishableKey) {
    return;
  }

  if (!stripeInstance) {
    stripeInstance = await loadStripe(payload.stripe.publishableKey);
  }
  if (!stripeInstance) {
    paymentError.value = 'Stripe SDK 加载失败，请刷新重试';
    return;
  }

  await nextTick();

  const checkout = stripeInstance.initCheckoutElementsSdk({
    clientSecret: payload.stripe.clientSecret,
    adaptivePricing: { allowed: payload.stripe.adaptivePricingEnabled },
    elementsOptions: {
      appearance: {
        theme: payload.stripe.appearanceTheme,
        variables: {
          colorPrimary: payload.stripe.accentColor || '#0f172a',
          borderRadius: '10px',
        },
      },
    },
  });
  checkoutSdk = checkout;

  checkout.on('change', (session) => {
    updateLiveTotalFromSession(session);
  });

  const orderPref = selectedMethod.value !== 'auto' ? [selectedMethod.value] : undefined;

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

  if (paymentMountEl.value) {
    paymentElement = checkout.createPaymentElement({
      layout: 'tabs',
      ...(orderPref ? { paymentMethodOrder: orderPref } : {}),
    });
    paymentElement.mount(paymentMountEl.value);
  }

  const actionsRes = await checkout.loadActions();
  if (actionsRes.type === 'success') {
    checkoutActions = actionsRes.actions;
    updateLiveTotalFromSession(actionsRes.actions.getSession());
  } else {
    paymentError.value = actionsRes.error.message;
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
    selectedMethod.value = res.order.selectedMethodKey || 'auto';
    startCountdown(res.order.expiresAt);
    loading.value = false;
    await mountStripeElements(res);
  } catch (err) {
    errorMessage.value = err instanceof Error ? err.message : '加载订单失败';
    loading.value = false;
  }
}

async function onSelectMethod(methodKey: string) {
  if (!data.value || data.value.order.status !== 'pending') return;
  selectedMethod.value = methodKey;
  paymentError.value = '';
  switchingMethod.value = true;
  try {
    const res = await api.post<CashierResponse>(
      `/api/cashier/${encodeURIComponent(tradeNo.value)}/session`,
      { selectedMethodKey: methodKey === 'auto' ? null : methodKey },
    );
    data.value = res;
    if (res.recreated) {
      await mountStripeElements(res);
    } else if (paymentElement && methodKey !== 'auto') {
      paymentElement.update({ paymentMethodOrder: [methodKey] });
    }
  } catch (err) {
    paymentError.value = err instanceof Error ? err.message : '切换支付方式失败';
  } finally {
    switchingMethod.value = false;
  }
}

async function handlePay() {
  if (!checkoutActions || submitting.value) return;
  submitting.value = true;
  paymentError.value = '';
  try {
    const res = await checkoutActions.confirm({
      returnUrl: `${window.location.origin}/pay/${tradeNo.value}/return`,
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
  <div class="min-h-screen bg-zinc-50 dark:bg-zinc-950 py-8 px-4">
    <div class="max-w-5xl mx-auto">
      <div v-if="loading" class="card-surface p-12 text-center text-sm text-zinc-500">
        <span class="i-lucide-loader-2 animate-spin text-xl mr-2" />
        正在加载订单...
      </div>

      <div v-else-if="errorMessage" class="card-surface max-w-md mx-auto p-8 text-center">
        <span class="i-lucide-alert-circle text-3xl text-red-500 mb-3" />
        <h1 class="text-base font-semibold mb-1.5">无法打开收银台</h1>
        <p class="text-sm text-zinc-500">{{ errorMessage }}</p>
      </div>

      <template v-else-if="data">
        <header class="flex items-center justify-between gap-3 mb-6">
          <div class="flex items-center gap-2.5">
            <div class="w-8 h-8 rounded-lg bg-zinc-900 dark:bg-zinc-100 text-white dark:text-zinc-900 grid place-items-center font-bold text-sm">
              S
            </div>
            <span class="font-semibold text-base">{{ data.siteName }}</span>
            <span
              v-if="data.stripe.mode === 'test'"
              class="px-2 py-0.5 text-xs font-medium rounded-full bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300"
            >
              测试模式
            </span>
          </div>
          <div v-if="data.order.status === 'pending'" class="flex items-center gap-1.5 text-xs text-zinc-500 tabular-nums">
            <span class="i-lucide-clock text-3.5" />
            <span>剩余 {{ countdownText }}</span>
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
          <p class="text-sm text-zinc-500 mb-5">订单号：{{ data.order.outTradeNo }}</p>
          <a v-if="data.merchantReturnUrl" :href="data.merchantReturnUrl" class="btn-primary no-underline">
            返回商户页面
          </a>
        </div>

        <div v-else class="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          <section class="lg:col-span-5 flex flex-col gap-4">
            <div class="card-surface p-5">
              <div class="text-xs text-zinc-500 mb-1">{{ data.order.merchantName }}</div>
              <h1 class="text-lg font-semibold leading-snug mb-3">{{ data.order.name }}</h1>

              <div class="space-y-2 text-sm border-t border-zinc-100 dark:border-zinc-800 pt-3">
                <div class="flex justify-between gap-2">
                  <span class="text-zinc-500">商户单号</span>
                  <span class="font-mono text-xs text-zinc-700 dark:text-zinc-300">{{ data.order.outTradeNo }}</span>
                </div>
                <div class="flex justify-between gap-2">
                  <span class="text-zinc-500">商品金额</span>
                  <span class="tabular-nums font-medium">
                    {{ formatMinorMoney(data.order.convertedAmountMinor, data.order.settlementCurrency) }}
                  </span>
                </div>
                <div v-if="isCurrencyConverted" class="flex justify-between gap-2 text-xs text-zinc-400">
                  <span>原单金额</span>
                  <span class="tabular-nums">
                    {{ formatMinorMoney(data.order.originalAmountMinor, data.order.originalCurrency) }}
                    (汇率 {{ data.order.exchangeRate }})
                  </span>
                </div>
                <div v-if="data.order.buyerFeeMinor > 0" class="flex justify-between gap-2">
                  <span class="text-zinc-500">
                    交易手续费
                    <span v-if="buyerRules.length" class="text-xs text-zinc-400">
                      ({{ buyerRules.map((r) => r.formulaText).join(' + ') }})
                    </span>
                  </span>
                  <span class="tabular-nums font-medium">
                    + {{ formatMinorMoney(data.order.buyerFeeMinor, data.order.settlementCurrency) }}
                  </span>
                </div>
              </div>

              <div class="flex items-baseline justify-between mt-4 pt-3.5 border-t border-zinc-200 dark:border-zinc-800">
                <span class="text-sm font-medium text-zinc-600 dark:text-zinc-300">应付总额</span>
                <span class="text-2xl font-bold tracking-tight tabular-nums">{{ displayTotal }}</span>
              </div>

              <div v-if="data.stripe.adaptivePricingEnabled" class="mt-4 pt-3.5 border-t border-zinc-100 dark:border-zinc-800">
                <div class="text-xs font-medium text-zinc-500 mb-2">支付币种</div>
                <div ref="currencyMountEl" />
              </div>
            </div>

            <div v-if="data.paymentMethods.length > 0" class="card-surface p-5">
              <div class="flex items-center justify-between mb-3">
                <span class="text-sm font-semibold">支付方式</span>
                <span v-if="switchingMethod" class="i-lucide-loader-2 animate-spin text-zinc-400" />
              </div>

              <RadioGroupRoot
                :model-value="selectedMethod"
                @update:model-value="(v) => onSelectMethod(String(v))"
                class="flex flex-col gap-2"
              >
                <RadioGroupItem
                  value="auto"
                  class="flex items-center justify-between gap-3 px-3.5 py-2.5 rounded-xl border text-left transition cursor-pointer bg-white dark:bg-zinc-950 border-zinc-200 dark:border-zinc-800 data-[state=checked]:border-zinc-900 dark:data-[state=checked]:border-zinc-100 data-[state=checked]:bg-zinc-50 dark:data-[state=checked]:bg-zinc-900"
                >
                  <div class="flex items-center gap-2.5">
                    <span class="i-lucide-sparkles text-4 text-zinc-600 dark:text-zinc-300" />
                    <span class="text-sm font-medium">全部可用方式</span>
                  </div>
                  <span
                    class="w-4 h-4 rounded-full border flex items-center justify-center"
                    :class="selectedMethod === 'auto' ? 'border-zinc-900 dark:border-zinc-100' : 'border-zinc-300 dark:border-zinc-700'"
                  >
                    <span v-if="selectedMethod === 'auto'" class="w-2 h-2 rounded-full bg-zinc-900 dark:bg-zinc-100" />
                  </span>
                </RadioGroupItem>

                <RadioGroupItem
                  v-for="m in data.paymentMethods"
                  :key="m.epayType"
                  :value="m.key"
                  class="flex items-center justify-between gap-3 px-3.5 py-2.5 rounded-xl border text-left transition cursor-pointer bg-white dark:bg-zinc-950 border-zinc-200 dark:border-zinc-800 data-[state=checked]:border-zinc-900 dark:data-[state=checked]:border-zinc-100 data-[state=checked]:bg-zinc-50 dark:data-[state=checked]:bg-zinc-900"
                >
                  <div class="flex items-center gap-2.5">
                    <span :class="[m.icon || 'i-lucide-credit-card', 'text-4 text-zinc-600 dark:text-zinc-300']" />
                    <span class="text-sm font-medium">{{ m.displayName }}</span>
                  </div>
                  <div class="flex items-center gap-2">
                    <span v-if="m.buyerFeeMinor > 0" class="text-xs text-zinc-400 tabular-nums">
                      +{{ formatMoney(m.buyerFeeAmount, data.order.settlementCurrency) }}
                    </span>
                    <span
                      class="w-4 h-4 rounded-full border flex items-center justify-center"
                      :class="selectedMethod === m.key ? 'border-zinc-900 dark:border-zinc-100' : 'border-zinc-300 dark:border-zinc-700'"
                    >
                      <span v-if="selectedMethod === m.key" class="w-2 h-2 rounded-full bg-zinc-900 dark:bg-zinc-100" />
                    </span>
                  </div>
                </RadioGroupItem>
              </RadioGroupRoot>
            </div>
          </section>

          <section class="lg:col-span-7 card-surface p-6">
            <div v-show="data.stripe.expressCheckoutEnabled && hasExpressMethods" class="mb-5">
              <div ref="expressMountEl" />
              <div class="relative my-5 text-center">
                <div class="border-t border-zinc-200 dark:border-zinc-800" />
                <span class="relative -top-2.5 px-3 text-xs text-zinc-400 bg-white dark:bg-zinc-900">或使用以下方式</span>
              </div>
            </div>

            <div ref="paymentMountEl" class="min-h-48" />

            <div
              v-if="paymentError"
              class="mt-4 px-3.5 py-2.5 rounded-lg bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300 flex items-center gap-2"
            >
              <span class="i-lucide-alert-circle shrink-0" />
              <span>{{ paymentError }}</span>
            </div>

            <button
              type="button"
              class="btn-primary w-full h-11 mt-5 text-sm font-semibold"
              :disabled="submitting || switchingMethod || remainingSeconds <= 0"
              @click="handlePay"
            >
              <span v-if="submitting" class="i-lucide-loader-2 animate-spin" />
              <span>{{ submitting ? '正在处理...' : `立即支付 ${displayTotal}` }}</span>
            </button>

            <div class="mt-4 flex items-center justify-center gap-1.5 text-xs text-zinc-400">
              <span class="i-lucide-lock text-3" />
              <span>由 Stripe 安全加密处理</span>
            </div>
          </section>
        </div>
      </template>
    </div>
  </div>
</template>
