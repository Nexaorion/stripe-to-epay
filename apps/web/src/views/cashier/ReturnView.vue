<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from 'vue';
import { useRoute } from 'vue-router';
import { formatMinorMoney, parseSafeHttpUrl } from '@stripe-to-epay/shared';
import { api } from '../../api/client';

interface StatusRes {
  tradeNo: string;
  outTradeNo: string;
  name: string;
  customerEmail?: string;
  status: string;
  payableAmountMinor: number;
  settlementCurrency: string;
  adaptiveCurrency: string | null;
  adaptiveAmountMinor: number | null;
  radarReviewHeld?: boolean;
  merchantReturnUrl: string | null;
}

const route = useRoute();
const tradeNo = computed(() => String(route.params.tradeNo || ''));
const info = ref<StatusRes | null>(null);
const safeMerchantReturnUrl = computed(() => parseSafeHttpUrl(info.value?.merchantReturnUrl));
const errorMsg = ref('');
const redirectCountdown = ref(3);

let pollTimer: ReturnType<typeof setInterval> | null = null;
let redirectTimer: ReturnType<typeof setInterval> | null = null;
let attempts = 0;

function stopPolling() {
  if (pollTimer) {
    clearInterval(pollTimer);
    pollTimer = null;
  }
}

function startRedirect(rawUrl: string) {
  const safeUrl = parseSafeHttpUrl(rawUrl);
  if (!safeUrl || redirectTimer) return;
  redirectTimer = setInterval(() => {
    redirectCountdown.value -= 1;
    if (redirectCountdown.value <= 0) {
      if (redirectTimer) clearInterval(redirectTimer);
      const target = parseSafeHttpUrl(safeUrl);
      if (target) {
        window.location.href = target;
      }
    }
  }, 1000);
}

async function poll() {
  attempts += 1;
  try {
    const syncFlag = attempts % 2 === 1 ? '?sync=1' : '';
    const res = await api.get<StatusRes>(`/api/cashier/${encodeURIComponent(tradeNo.value)}/status${syncFlag}`);
    info.value = res;
    if (res.status === 'paid') {
      stopPolling();
      const safeUrl = parseSafeHttpUrl(res.merchantReturnUrl);
      if (!res.radarReviewHeld && safeUrl) {
        startRedirect(safeUrl);
      }
    } else if (res.status === 'failed' || res.status === 'expired' || attempts >= 20) {
      stopPolling();
    }
  } catch (err) {
    errorMsg.value = err instanceof Error ? err.message : '查询状态失败';
    stopPolling();
  }
}

onMounted(() => {
  void poll();
  pollTimer = setInterval(poll, 2000);
});

onUnmounted(() => {
  stopPolling();
  if (redirectTimer) clearInterval(redirectTimer);
});
</script>

<template>
  <div class="min-h-screen bg-zinc-50 dark:bg-zinc-950 text-zinc-900 dark:text-zinc-100 grid place-items-center p-4">
    <div class="card-surface w-full max-w-md p-8 text-center">
      <template v-if="errorMsg">
        <span class="i-lucide-alert-circle text-4xl text-red-500 mb-3" />
        <h1 class="text-lg font-semibold mb-1">状态查询失败</h1>
        <p class="text-sm text-zinc-500 dark:text-zinc-400">{{ errorMsg }}</p>
      </template>

      <template v-else-if="!info || info.status === 'pending'">
        <span class="i-lucide-loader-2 animate-spin text-4xl text-zinc-900 dark:text-zinc-100 mb-4" />
        <h1 class="text-lg font-semibold mb-1">正在确认支付结果</h1>
        <p class="text-sm text-zinc-500 dark:text-zinc-400">请稍候，系统正在与 Stripe 同步入账状态...</p>
      </template>

      <template v-else-if="info.status === 'paid' && info.radarReviewHeld">
        <span class="i-lucide-shield-alert text-5xl text-amber-500 mb-3" />
        <h1 class="text-xl font-semibold mb-2">支付已受理，正在进行安全核验</h1>
        <p class="text-sm text-zinc-500 dark:text-zinc-400 mb-4 leading-relaxed">
          您的付款已成功授权，系统正在完成安全风控核验。核验通过后将自动通知商户为您发货，请稍候。
        </p>
        <div class="text-xs text-zinc-500 dark:text-zinc-400 space-y-1">
          <div>商品：{{ info.name }}</div>
          <div v-if="info.customerEmail" class="break-all">邮箱：{{ info.customerEmail }}</div>
          <div class="font-mono break-all">订单号：{{ info.outTradeNo }}</div>
        </div>
      </template>

      <template v-else-if="info.status === 'paid'">
        <span class="i-lucide-check-circle-2 text-5xl text-emerald-500 mb-3" />
        <h1 class="text-xl font-semibold mb-2">支付成功</h1>
        <div class="text-2xl font-bold tabular-nums mb-4">
          {{
            info.adaptiveCurrency && info.adaptiveAmountMinor
              ? formatMinorMoney(info.adaptiveAmountMinor, info.adaptiveCurrency)
              : formatMinorMoney(info.payableAmountMinor, info.settlementCurrency)
          }}
        </div>
        <div class="text-xs text-zinc-500 dark:text-zinc-400 space-y-1 mb-6">
          <div>商品：{{ info.name }}</div>
          <div v-if="info.customerEmail" class="break-all">邮箱：{{ info.customerEmail }}</div>
          <div class="font-mono break-all">订单号：{{ info.outTradeNo }}</div>
        </div>
        <a
          v-if="safeMerchantReturnUrl"
          :href="safeMerchantReturnUrl"
          rel="noopener noreferrer"
          class="btn-primary w-full no-underline"
        >
          立即返回商户 ({{ redirectCountdown }}s)
        </a>
      </template>

      <template v-else>
        <span class="i-lucide-x-circle text-5xl text-red-500 mb-3" />
        <h1 class="text-lg font-semibold mb-2">
          {{ info.status === 'expired' ? '订单已超时' : '支付未完成' }}
        </h1>
        <p class="text-sm text-zinc-500 dark:text-zinc-400 mb-5 break-all">订单号：{{ info.outTradeNo }}</p>
        <RouterLink :to="`/pay/${info.tradeNo}`" class="btn-secondary no-underline">
          返回收银台
        </RouterLink>
      </template>
    </div>
  </div>
</template>
