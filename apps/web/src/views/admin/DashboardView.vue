<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { formatMinorMoney, formatMoney, ORDER_STATUS_LABELS, type OrderStatus } from '@stripe-to-epay/shared';
import { api } from '../../api/client';
import { useToast } from '../../composables/useToast';
import UiInfoBox from '../../components/ui/UiInfoBox.vue';

interface DashboardData {
  currency: string;
  stripeStatus: {
    mode: 'test' | 'live';
    configured: boolean;
    webhookConfigured: boolean;
    adaptivePricingEnabled: boolean;
    advancedFraudSignalsEnabled: boolean;
    webhookUrl: string;
    lastWebhookAt: string | null;
  };
  radarAlerts: {
    openReviews: number;
    actionableEfws: number;
    openDisputes: number;
    highRiskOrders: number;
  };
  kpis: {
    todayVolume: number;
    todayOrders: number;
    todayPaidOrders: number;
    monthVolume: number;
    monthFee: number;
    monthOrders: number;
    monthPaidOrders: number;
    successRate: number;
    merchantCount: number;
  };
  dailySeries: Array<{ date: string; volume: number; count: number; fee: number }>;
  recentOrders: Array<{
    id: string;
    tradeNo: string;
    outTradeNo: string;
    name: string;
    merchantName: string;
    status: OrderStatus;
    payableAmountMinor: number;
    buyerFeeMinor: number;
    settlementCurrency: string;
    notifyStatus: string;
    createdAt: string;
  }>;
}

const toast = useToast();
const loading = ref(true);
const data = ref<DashboardData | null>(null);

const maxDailyVolume = computed(() => {
  const vals = data.value?.dailySeries.map((d) => d.volume) ?? [];
  return Math.max(1, ...vals);
});

const totalActiveRadarAlerts = computed(() => {
  const alerts = data.value?.radarAlerts;
  if (!alerts) return 0;
  return alerts.openReviews + alerts.actionableEfws + alerts.openDisputes;
});

async function copyWebhookUrl() {
  if (!data.value) return;
  await navigator.clipboard.writeText(data.value.stripeStatus.webhookUrl);
  toast.success('已复制 Webhook 地址');
}

onMounted(async () => {
  try {
    data.value = await api.get<DashboardData>('/api/admin/dashboard');
  } catch (err) {
    toast.error(err instanceof Error ? err.message : '加载概览失败');
  } finally {
    loading.value = false;
  }
});
</script>

<template>
  <div class="space-y-5 sm:space-y-6">
    <div class="flex flex-wrap items-center justify-between gap-2.5">
      <h1 class="text-xl font-semibold">概览</h1>
      <div v-if="data" class="flex flex-wrap items-center gap-2">
        <span
          class="px-2.5 py-1 rounded-full text-xs font-medium whitespace-nowrap"
          :class="
            data.stripeStatus.mode === 'live'
              ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300'
              : 'bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300'
          "
        >
          Stripe {{ data.stripeStatus.mode === 'live' ? '生产模式' : '测试模式' }}
        </span>
        <RouterLink :to="{ name: 'admin-stripe' }" class="btn-secondary no-underline text-xs h-8">
          Stripe 设置
        </RouterLink>
      </div>
    </div>

    <div v-if="loading" class="text-sm text-zinc-500">加载中...</div>

    <template v-else-if="data">
      <UiInfoBox v-if="!data.stripeStatus.configured || !data.stripeStatus.webhookConfigured" tone="warn">
        <span v-if="!data.stripeStatus.configured">尚未配置 Stripe API 密钥，请前往「Stripe 设置」完成配置。</span>
        <span v-else>尚未配置 Webhook 签名密钥，订单支付后需要通过 Stripe Webhook 自动入账并通知商户。</span>
      </UiInfoBox>

      <UiInfoBox v-if="totalActiveRadarAlerts > 0" tone="warn">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <span>
            当前有风控待办：
            <template v-if="data.radarAlerts.openReviews > 0">
              {{ data.radarAlerts.openReviews }} 笔待人工审核
            </template>
            <template v-if="data.radarAlerts.actionableEfws > 0">
              <span v-if="data.radarAlerts.openReviews > 0"> · </span>{{ data.radarAlerts.actionableEfws }} 笔早期欺诈预警
            </template>
            <template v-if="data.radarAlerts.openDisputes > 0">
              <span v-if="data.radarAlerts.openReviews > 0 || data.radarAlerts.actionableEfws > 0"> · </span>{{ data.radarAlerts.openDisputes }} 笔进行中争议
            </template>
          </span>
          <RouterLink
            :to="{ name: 'admin-orders', query: { risk: 'alerts' } }"
            class="font-medium underline underline-offset-2 text-amber-900 dark:text-amber-200"
          >
            立即处理 →
          </RouterLink>
        </div>
      </UiInfoBox>

      <div class="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
        <div class="card-surface p-3.5 sm:p-4 min-w-0">
          <div class="text-xs text-zinc-500 mb-1">今日收款</div>
          <div class="text-lg sm:text-2xl font-bold tabular-nums break-words">
            {{ formatMoney(data.kpis.todayVolume, data.currency) }}
          </div>
          <div class="text-xs text-zinc-400 mt-1">{{ data.kpis.todayPaidOrders }} / {{ data.kpis.todayOrders }} 笔已付</div>
        </div>
        <div class="card-surface p-3.5 sm:p-4 min-w-0">
          <div class="text-xs text-zinc-500 mb-1">近 30 天收款</div>
          <div class="text-lg sm:text-2xl font-bold tabular-nums break-words">
            {{ formatMoney(data.kpis.monthVolume, data.currency) }}
          </div>
          <div class="text-xs text-zinc-400 mt-1">{{ data.kpis.monthPaidOrders }} 笔成交</div>
        </div>
        <div class="card-surface p-3.5 sm:p-4 min-w-0">
          <div class="text-xs text-zinc-500 mb-1">近 30 天手续费</div>
          <div class="text-lg sm:text-2xl font-bold tabular-nums break-words">
            {{ formatMoney(data.kpis.monthFee, data.currency) }}
          </div>
          <div class="text-xs text-zinc-400 mt-1">含买家与商户承担</div>
        </div>
        <div class="card-surface p-3.5 sm:p-4 min-w-0">
          <div class="text-xs text-zinc-500 mb-1">支付成功率</div>
          <div class="text-lg sm:text-2xl font-bold tabular-nums">{{ data.kpis.successRate }}%</div>
          <div class="text-xs text-zinc-400 mt-1">{{ data.kpis.merchantCount }} 个商户</div>
        </div>
      </div>

      <div class="grid grid-cols-1 lg:grid-cols-12 gap-4 sm:gap-5">
        <div class="lg:col-span-8 card-surface p-4 sm:p-5 min-w-0">
          <div class="flex items-center justify-between mb-4">
            <h2 class="text-sm font-semibold">近 14 天收款趋势</h2>
            <span class="text-xs text-zinc-400 uppercase">{{ data.currency }}</span>
          </div>
          <div class="h-44 flex items-end gap-1 sm:gap-1.5">
            <div
              v-for="(day, idx) in data.dailySeries"
              :key="day.date"
              class="flex-1 min-w-0 flex flex-col items-center gap-1.5 group"
              :title="`${day.date}: ${formatMoney(day.volume, data.currency)} (${day.count} 笔)`"
            >
              <div class="w-full flex items-end justify-center h-34">
                <div
                  class="w-full max-w-8 rounded-t-md bg-zinc-900/85 dark:bg-zinc-100/85 group-hover:bg-zinc-700 dark:group-hover:bg-zinc-300 transition-all"
                  :style="{ height: `${Math.max(day.volume > 0 ? 8 : 2, (day.volume / maxDailyVolume) * 100)}%` }"
                />
              </div>
              <span
                class="text-[10px] text-zinc-400 tabular-nums whitespace-nowrap h-3.5 leading-3.5"
                :class="(data.dailySeries.length - 1 - idx) % 2 !== 0 ? 'invisible sm:visible' : ''"
              >
                {{ day.date.slice(5) }}
              </span>
            </div>
          </div>
        </div>

        <div class="lg:col-span-4 card-surface p-4 sm:p-5 flex flex-col justify-between gap-4 min-w-0">
          <div class="space-y-3">
            <h2 class="text-sm font-semibold">网关状态</h2>
            <div class="space-y-2 text-sm">
              <div class="flex justify-between gap-3">
                <span class="text-zinc-500">动态货币</span>
                <span>{{ data.stripeStatus.adaptivePricingEnabled ? '已开启' : '未开启' }}</span>
              </div>
              <div class="flex justify-between gap-3">
                <span class="text-zinc-500">Radar 高级检测</span>
                <span :class="data.stripeStatus.advancedFraudSignalsEnabled ? 'text-emerald-600 dark:text-emerald-400' : 'text-zinc-400'">
                  {{ data.stripeStatus.advancedFraudSignalsEnabled ? '已开启' : '未开启' }}
                </span>
              </div>
              <div class="flex justify-between gap-3">
                <span class="text-zinc-500 dark:text-zinc-400">Webhook 验签</span>
                <span :class="data.stripeStatus.webhookConfigured ? 'text-emerald-600 dark:text-emerald-400' : 'text-amber-600 dark:text-amber-400'">
                  {{ data.stripeStatus.webhookConfigured ? '已配置' : '待配置' }}
                </span>
              </div>
            </div>
          </div>

          <div class="pt-3 border-t border-zinc-100 dark:border-zinc-800">
            <div class="text-xs text-zinc-500 mb-1.5">Stripe Webhook 回调地址</div>
            <div class="flex items-center gap-1.5">
              <input
                type="text"
                readonly
                :value="data.stripeStatus.webhookUrl"
                class="input-base flex-1 min-w-0 text-xs font-mono h-8"
              />
              <button type="button" class="btn-secondary h-8 px-2.5 shrink-0" aria-label="复制 Webhook 地址" @click="copyWebhookUrl">
                <span class="i-lucide-copy text-3.5" />
              </button>
            </div>
          </div>
        </div>
      </div>

      <div class="card-surface overflow-hidden">
        <div class="flex items-center justify-between px-4 sm:px-5 py-3.5 border-b border-zinc-100 dark:border-zinc-800">
          <h2 class="text-sm font-semibold">最近订单</h2>
          <RouterLink :to="{ name: 'admin-orders' }" class="text-xs text-zinc-500 hover:text-zinc-900 dark:hover:text-zinc-100 no-underline">
            查看全部 →
          </RouterLink>
        </div>

        <!-- Mobile card list -->
        <div class="md:hidden divide-y divide-zinc-100 dark:divide-zinc-800">
          <div v-if="data.recentOrders.length === 0" class="px-4 py-8 text-center text-sm text-zinc-400">暂无订单</div>
          <div v-for="o in data.recentOrders" :key="o.id" class="p-4 space-y-2">
            <div class="flex items-start justify-between gap-3">
              <div class="min-w-0">
                <div class="font-medium text-sm truncate">{{ o.name }}</div>
                <div class="text-xs font-mono text-zinc-400 break-all mt-0.5">{{ o.outTradeNo }}</div>
              </div>
              <div class="text-right shrink-0">
                <div class="text-sm font-semibold tabular-nums">
                  {{ formatMinorMoney(o.payableAmountMinor, o.settlementCurrency) }}
                </div>
                <span
                  class="inline-block mt-1 px-2 py-0.5 rounded-full text-[11px] font-medium"
                  :class="
                    o.status === 'paid'
                      ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300'
                      : o.status === 'pending'
                        ? 'bg-zinc-100 text-zinc-700 dark:bg-zinc-800 dark:text-zinc-300'
                        : 'bg-red-100 text-red-700 dark:bg-red-950 dark:text-red-300'
                  "
                >
                  {{ ORDER_STATUS_LABELS[o.status] || o.status }}
                </span>
              </div>
            </div>
            <div class="flex items-center justify-between gap-2 text-xs text-zinc-500 dark:text-zinc-400">
              <span class="truncate">{{ o.merchantName }}</span>
              <span class="tabular-nums shrink-0">{{ new Date(o.createdAt).toLocaleString('zh-CN') }}</span>
            </div>
          </div>
        </div>

        <!-- Desktop table -->
        <div class="hidden md:block overflow-x-auto">
          <table class="w-full text-sm text-left">
            <thead class="text-xs text-zinc-500 border-b border-zinc-100 dark:border-zinc-800">
              <tr>
                <th class="px-5 py-2.5 font-medium">订单号 / 商品</th>
                <th class="px-4 py-2.5 font-medium">商户</th>
                <th class="px-4 py-2.5 font-medium">实付</th>
                <th class="px-4 py-2.5 font-medium">状态</th>
                <th class="px-5 py-2.5 font-medium text-right">时间</th>
              </tr>
            </thead>
            <tbody class="divide-y divide-zinc-100 dark:divide-zinc-800">
              <tr v-if="data.recentOrders.length === 0">
                <td colspan="5" class="px-5 py-8 text-center text-zinc-400">暂无订单</td>
              </tr>
              <tr v-for="o in data.recentOrders" :key="o.id" class="hover:bg-zinc-50/70 dark:hover:bg-zinc-800/40">
                <td class="px-5 py-3">
                  <div class="font-medium">{{ o.name }}</div>
                  <div class="text-xs font-mono text-zinc-400">{{ o.outTradeNo }}</div>
                </td>
                <td class="px-4 py-3 text-zinc-600 dark:text-zinc-300">{{ o.merchantName }}</td>
                <td class="px-4 py-3 tabular-nums font-medium whitespace-nowrap">
                  {{ formatMinorMoney(o.payableAmountMinor, o.settlementCurrency) }}
                </td>
                <td class="px-4 py-3 whitespace-nowrap">
                  <span
                    class="px-2 py-0.5 rounded-full text-xs font-medium"
                    :class="
                      o.status === 'paid'
                        ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300'
                        : o.status === 'pending'
                          ? 'bg-zinc-100 text-zinc-700 dark:bg-zinc-800 dark:text-zinc-300'
                          : 'bg-red-100 text-red-700 dark:bg-red-950 dark:text-red-300'
                    "
                  >
                    {{ ORDER_STATUS_LABELS[o.status] || o.status }}
                  </span>
                </td>
                <td class="px-5 py-3 text-right text-xs text-zinc-400 tabular-nums whitespace-nowrap">
                  {{ new Date(o.createdAt).toLocaleString('zh-CN') }}
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>
    </template>
  </div>
</template>
