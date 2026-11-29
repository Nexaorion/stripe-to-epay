<script setup lang="ts">
import { onMounted, ref, watch } from 'vue';
import { useRoute } from 'vue-router';
import {
  formatMinorMoney,
  fromMinorUnits,
  NOTIFY_STATUS_LABELS,
  ORDER_STATUS_LABELS,
  RADAR_RISK_LEVEL_LABELS,
  type NotifyStatus,
  type OrderRadarSnapshot,
  type OrderStatus,
  type RadarRiskLevel,
} from '@stripe-to-epay/shared';
import { api } from '../../api/client';
import { useToast } from '../../composables/useToast';
import FieldLabel from '../../components/ui/FieldLabel.vue';
import UiDialog from '../../components/ui/UiDialog.vue';
import UiSelect from '../../components/ui/UiSelect.vue';
import UiSwitch from '../../components/ui/UiSwitch.vue';

interface OrderItem {
  id: string;
  tradeNo: string;
  outTradeNo: string;
  merchantName: string;
  merchantPid: string;
  protocol: string;
  name: string;
  customerEmail?: string;
  param?: string;
  originalAmountMinor: number;
  originalCurrency: string;
  settlementCurrency: string;
  exchangeRate: string;
  convertedAmountMinor: number;
  buyerFeeMinor: number;
  merchantFeeMinor: number;
  payableAmountMinor: number;
  refundedAmountMinor: number;
  stripeSessionId: string | null;
  stripePaymentIntentId: string | null;
  stripePaymentMethodType: string | null;
  adaptiveCurrency: string | null;
  adaptiveAmountMinor: number | null;
  clientIp?: string;
  radarRiskLevel: RadarRiskLevel | string | null;
  radarRiskScore: number | null;
  radarReviewStatus: string | null;
  radarEarlyFraudWarning: boolean;
  disputeStatus: string | null;
  radarSnapshot?: OrderRadarSnapshot;
  status: OrderStatus;
  notifyStatus: NotifyStatus;
  notifyAttempts: number;
  createdAt: string;
  paidAt: string | null;
}

interface OrderDetailRes {
  order: OrderItem;
  notifyLogs: Array<{
    id: string;
    attempt: number;
    httpStatus: number | null;
    succeeded: boolean;
    responseBody: string;
    errorMessage: string | null;
    createdAt: string;
  }>;
  refunds: Array<{
    id: string;
    refundNo: string;
    stripeRefundId: string | null;
    amountMinor: number;
    currency: string;
    status: string;
    createdAt: string;
  }>;
}

const route = useRoute();
const toast = useToast();
const loading = ref(true);
const items = ref<OrderItem[]>([]);
const total = ref(0);
const page = ref(1);
const statusFilter = ref('all');
const riskFilter = ref(typeof route.query.risk === 'string' && route.query.risk ? route.query.risk : 'all');
const search = ref('');

const detailOpen = ref(false);
const detail = ref<OrderDetailRes | null>(null);
const actionBusy = ref(false);

const refundOpen = ref(false);
const refundAmount = ref('');
const refundIncludeFee = ref(false);
const refundReason = ref<'requested_by_customer' | 'duplicate' | 'fraudulent'>('requested_by_customer');

const statusOptions = [
  { value: 'all', label: '全部状态' },
  { value: 'pending', label: '待支付' },
  { value: 'paid', label: '已支付' },
  { value: 'partial_refunded', label: '部分退款' },
  { value: 'refunded', label: '已全额退款' },
  { value: 'expired', label: '已过期' },
  { value: 'failed', label: '支付失败' },
];

const riskOptions = [
  { value: 'all', label: '全部风控' },
  { value: 'alerts', label: '有风控预警' },
  { value: 'review_open', label: '人工审核中' },
  { value: 'efw', label: '早期欺诈预警' },
  { value: 'disputed', label: '争议 / 拒付' },
  { value: 'high_risk', label: '中高风险' },
];

const refundReasonOptions = [
  { value: 'requested_by_customer', label: '买家申请退款 (requested_by_customer)' },
  { value: 'duplicate', label: '重复付款 (duplicate)' },
  { value: 'fraudulent', label: '欺诈交易 (fraudulent)' },
];

function formatRiskLabel(level: string | null | undefined): string {
  if (!level) return '';
  return RADAR_RISK_LEVEL_LABELS[level as RadarRiskLevel] || level;
}

function hasRadarCardInfo(o: OrderItem): boolean {
  const s = o.radarSnapshot;
  return Boolean(
    o.radarRiskLevel ||
      o.radarRiskScore != null ||
      o.radarReviewStatus ||
      o.radarEarlyFraudWarning ||
      o.disputeStatus ||
      s?.card ||
      s?.outcome ||
      s?.review ||
      s?.earlyFraudWarning ||
      s?.dispute ||
      s?.lastFailure,
  );
}

async function fetchOrders() {
  loading.value = true;
  try {
    const qs = new URLSearchParams({
      page: String(page.value),
      pageSize: '20',
      status: statusFilter.value,
      risk: riskFilter.value,
      search: search.value,
    });
    const res = await api.get<{ total: number; items: OrderItem[] }>(`/api/admin/orders?${qs}`);
    items.value = res.items;
    total.value = res.total;
  } catch (err) {
    toast.error(err instanceof Error ? err.message : '获取订单失败');
  } finally {
    loading.value = false;
  }
}

async function openDetail(id: string) {
  try {
    detail.value = await api.get<OrderDetailRes>(`/api/admin/orders/${id}`);
    detailOpen.value = true;
  } catch (err) {
    toast.error(err instanceof Error ? err.message : '加载详情失败');
  }
}

async function runOrderAction(action: 'sync' | 'notify' | 'mark-paid') {
  if (!detail.value || actionBusy.value) return;
  actionBusy.value = true;
  try {
    await api.post(`/api/admin/orders/${detail.value.order.id}/${action}`);
    toast.success(
      action === 'sync' ? '已同步 Stripe 状态' : action === 'notify' ? '已重发回调' : '已完成补单并发送回调',
    );
    await Promise.all([openDetail(detail.value.order.id), fetchOrders()]);
  } catch (err) {
    toast.error(err instanceof Error ? err.message : '操作失败');
  } finally {
    actionBusy.value = false;
  }
}

function openRefundDialog() {
  if (!detail.value) return;
  const remain = detail.value.order.payableAmountMinor - detail.value.order.refundedAmountMinor;
  refundAmount.value = String(fromMinorUnits(remain, detail.value.order.settlementCurrency));
  refundIncludeFee.value = true;
  refundReason.value = 'requested_by_customer';
  refundOpen.value = true;
}

async function submitRefund() {
  if (!detail.value || actionBusy.value) return;
  actionBusy.value = true;
  try {
    await api.post(`/api/admin/orders/${detail.value.order.id}/refund`, {
      amount: refundAmount.value ? Number(refundAmount.value) : undefined,
      includeFee: refundIncludeFee.value,
      reason: refundReason.value,
    });
    toast.success('退款已提交');
    refundOpen.value = false;
    await Promise.all([openDetail(detail.value.order.id), fetchOrders()]);
  } catch (err) {
    toast.error(err instanceof Error ? err.message : '退款失败');
  } finally {
    actionBusy.value = false;
  }
}

async function approveRadarReview() {
  if (!detail.value || actionBusy.value) return;
  actionBusy.value = true;
  try {
    const res = await api.post<{ ok: boolean; releasedNotify: boolean }>(
      `/api/admin/orders/${detail.value.order.id}/radar/approve-review`,
    );
    toast.success(res.releasedNotify ? '已批准审核并发送商户回调' : '已批准 Radar 审核');
    await Promise.all([openDetail(detail.value.order.id), fetchOrders()]);
  } catch (err) {
    toast.error(err instanceof Error ? err.message : '批准审核失败');
  } finally {
    actionBusy.value = false;
  }
}

async function refundAsFraud() {
  if (!detail.value || actionBusy.value) return;
  if (!window.confirm('确认将该订单标记为欺诈并全额原路退款？此操作不可撤销。')) {
    return;
  }
  actionBusy.value = true;
  try {
    await api.post(`/api/admin/orders/${detail.value.order.id}/radar/refund-fraud`);
    toast.success('已标记欺诈并提交全额退款');
    await Promise.all([openDetail(detail.value.order.id), fetchOrders()]);
  } catch (err) {
    toast.error(err instanceof Error ? err.message : '欺诈退款失败');
  } finally {
    actionBusy.value = false;
  }
}

watch([statusFilter, riskFilter], () => {
  page.value = 1;
  void fetchOrders();
});

onMounted(fetchOrders);
</script>

<template>
  <div class="space-y-5">
    <div class="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
      <h1 class="text-xl font-semibold">订单</h1>
      <div class="w-full sm:w-auto flex flex-col sm:flex-row sm:items-center gap-2">
        <input
          v-model="search"
          type="text"
          placeholder="单号 / 商品名 / 邮箱 / PaymentIntent"
          class="input-base w-full sm:w-64"
          @keyup.enter="page = 1; fetchOrders()"
        />
        <div class="flex flex-wrap items-center gap-2 w-full sm:w-auto">
          <div class="flex-1 sm:flex-none sm:w-32 min-w-0">
            <UiSelect v-model="statusFilter" :options="statusOptions" />
          </div>
          <div class="flex-1 sm:flex-none sm:w-34 min-w-0">
            <UiSelect v-model="riskFilter" :options="riskOptions" />
          </div>
          <button type="button" class="btn-secondary shrink-0" @click="page = 1; fetchOrders()">查询</button>
        </div>
      </div>
    </div>

    <div class="card-surface overflow-hidden">
      <!-- Mobile card list -->
      <div class="md:hidden divide-y divide-zinc-100 dark:divide-zinc-800">
        <div v-if="loading" class="px-4 py-8 text-center text-sm text-zinc-400">加载中...</div>
        <div v-else-if="items.length === 0" class="px-4 py-8 text-center text-sm text-zinc-400">暂无订单</div>
        <div v-for="o in items" :key="o.id" class="p-4 space-y-2.5">
          <div class="flex items-start justify-between gap-3">
            <div class="min-w-0">
              <div class="font-medium text-sm truncate">{{ o.name }}</div>
              <div v-if="o.customerEmail" class="text-xs text-zinc-500 dark:text-zinc-400 break-all mt-0.5">
                {{ o.customerEmail }}
              </div>
              <div class="text-xs font-mono text-zinc-400 break-all mt-0.5">{{ o.outTradeNo }}</div>
            </div>
            <div class="text-right shrink-0 tabular-nums">
              <div class="font-semibold text-sm">
                {{ formatMinorMoney(o.payableAmountMinor, o.settlementCurrency) }}
              </div>
              <div v-if="o.buyerFeeMinor > 0 || o.merchantFeeMinor > 0" class="text-[11px] text-zinc-400">
                费 {{ formatMinorMoney(o.buyerFeeMinor + o.merchantFeeMinor, o.settlementCurrency) }}
              </div>
            </div>
          </div>

          <div class="flex flex-wrap items-center justify-between gap-2 text-xs">
            <div class="flex flex-wrap items-center gap-1.5 min-w-0">
              <span
                class="px-2 py-0.5 rounded-full text-[11px] font-medium"
                :class="
                  o.status === 'paid'
                    ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950/70 dark:text-emerald-300'
                    : o.status === 'pending'
                      ? 'bg-zinc-100 text-zinc-700 dark:bg-zinc-800 dark:text-zinc-300'
                      : o.status === 'partial_refunded' || o.status === 'refunded'
                        ? 'bg-amber-100 text-amber-700 dark:bg-amber-950/70 dark:text-amber-300'
                        : 'bg-red-100 text-red-700 dark:bg-red-950/70 dark:text-red-300'
                "
              >
                {{ ORDER_STATUS_LABELS[o.status] || o.status }}
              </span>
              <span
                class="text-[11px]"
                :class="
                  o.notifyStatus === 'success'
                    ? 'text-emerald-600 dark:text-emerald-400'
                    : o.notifyStatus === 'failed'
                      ? 'text-red-600 dark:text-red-400'
                      : o.notifyStatus === 'held'
                        ? 'text-amber-600 dark:text-amber-400 font-medium'
                        : 'text-zinc-400 dark:text-zinc-500'
                "
              >
                回调{{ NOTIFY_STATUS_LABELS[o.notifyStatus] || o.notifyStatus }}
              </span>
              <span
                v-if="o.radarReviewStatus === 'open'"
                class="px-1.5 py-0.5 rounded bg-amber-100 text-amber-800 dark:bg-amber-950/70 dark:text-amber-300 text-[10px] font-medium"
              >
                审核中
              </span>
              <span
                v-if="o.radarEarlyFraudWarning"
                class="px-1.5 py-0.5 rounded bg-red-100 text-red-700 dark:bg-red-950/70 dark:text-red-300 text-[10px] font-medium"
              >
                EFW
              </span>
              <span
                v-if="o.disputeStatus"
                class="px-1.5 py-0.5 rounded bg-red-100 text-red-700 dark:bg-red-950/70 dark:text-red-300 text-[10px] font-medium"
              >
                争议
              </span>
              <span
                v-if="o.radarRiskLevel === 'elevated' || o.radarRiskLevel === 'highest'"
                class="px-1.5 py-0.5 rounded text-[10px] font-medium"
                :class="
                  o.radarRiskLevel === 'highest'
                    ? 'bg-red-100 text-red-700 dark:bg-red-950/70 dark:text-red-300'
                    : 'bg-amber-100 text-amber-800 dark:bg-amber-950/70 dark:text-amber-300'
                "
              >
                {{ formatRiskLabel(o.radarRiskLevel) }}{{ o.radarRiskScore != null ? ` ${o.radarRiskScore}` : '' }}
              </span>
              <span class="text-zinc-400 truncate">· {{ o.merchantName }}</span>
            </div>
            <button type="button" class="btn-secondary h-7 px-2.5 text-xs shrink-0" @click="openDetail(o.id)">
              详情
            </button>
          </div>
        </div>
      </div>

      <!-- Desktop table -->
      <div class="hidden md:block overflow-x-auto">
        <table class="w-full text-sm text-left">
          <thead class="text-xs text-zinc-500 border-b border-zinc-100 dark:border-zinc-800">
            <tr>
              <th class="px-4 py-2.5 font-medium">订单号 / 商品</th>
              <th class="px-4 py-2.5 font-medium">商户</th>
              <th class="px-4 py-2.5 font-medium">实付 / 手续费</th>
              <th class="px-4 py-2.5 font-medium">状态</th>
              <th class="px-4 py-2.5 font-medium">回调</th>
              <th class="px-4 py-2.5 font-medium text-right">操作</th>
            </tr>
          </thead>
          <tbody class="divide-y divide-zinc-100 dark:divide-zinc-800">
            <tr v-if="loading">
              <td colspan="6" class="px-4 py-8 text-center text-zinc-400">加载中...</td>
            </tr>
            <tr v-else-if="items.length === 0">
              <td colspan="6" class="px-4 py-8 text-center text-zinc-400">暂无订单</td>
            </tr>
            <tr v-for="o in items" :key="o.id" class="hover:bg-zinc-50/70 dark:hover:bg-zinc-800/40">
              <td class="px-4 py-3">
                <div class="font-medium">{{ o.name }}</div>
                <div v-if="o.customerEmail" class="text-xs text-zinc-500 dark:text-zinc-400 break-all">
                  {{ o.customerEmail }}
                </div>
                <div class="text-xs font-mono text-zinc-400">{{ o.outTradeNo }} · {{ o.tradeNo }}</div>
              </td>
              <td class="px-4 py-3">
                <div>{{ o.merchantName }}</div>
                <div class="text-xs text-zinc-400 uppercase">{{ o.protocol }} · {{ o.merchantPid }}</div>
              </td>
              <td class="px-4 py-3 tabular-nums whitespace-nowrap">
                <div class="font-medium">{{ formatMinorMoney(o.payableAmountMinor, o.settlementCurrency) }}</div>
                <div v-if="o.buyerFeeMinor > 0 || o.merchantFeeMinor > 0" class="text-xs text-zinc-400">
                  费 {{ formatMinorMoney(o.buyerFeeMinor + o.merchantFeeMinor, o.settlementCurrency) }}
                </div>
              </td>
              <td class="px-4 py-3 whitespace-nowrap">
                <span
                  class="px-2 py-0.5 rounded-full text-xs font-medium"
                  :class="
                    o.status === 'paid'
                      ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950/70 dark:text-emerald-300'
                      : o.status === 'pending'
                        ? 'bg-zinc-100 text-zinc-700 dark:bg-zinc-800 dark:text-zinc-300'
                        : o.status === 'partial_refunded' || o.status === 'refunded'
                          ? 'bg-amber-100 text-amber-700 dark:bg-amber-950/70 dark:text-amber-300'
                          : 'bg-red-100 text-red-700 dark:bg-red-950/70 dark:text-red-300'
                  "
                >
                  {{ ORDER_STATUS_LABELS[o.status] || o.status }}
                </span>
                <div v-if="o.radarRiskLevel || o.radarReviewStatus === 'open' || o.radarEarlyFraudWarning || o.disputeStatus" class="flex flex-wrap gap-1 mt-1">
                  <span
                    v-if="o.radarReviewStatus === 'open'"
                    class="px-1.5 py-0.5 rounded bg-amber-100 text-amber-800 dark:bg-amber-950/70 dark:text-amber-300 text-[10px] font-medium"
                  >
                    审核中
                  </span>
                  <span
                    v-if="o.radarEarlyFraudWarning"
                    class="px-1.5 py-0.5 rounded bg-red-100 text-red-700 dark:bg-red-950/70 dark:text-red-300 text-[10px] font-medium"
                  >
                    EFW
                  </span>
                  <span
                    v-if="o.disputeStatus"
                    class="px-1.5 py-0.5 rounded bg-red-100 text-red-700 dark:bg-red-950/70 dark:text-red-300 text-[10px] font-medium"
                  >
                    争议
                  </span>
                  <span
                    v-if="o.radarRiskLevel === 'elevated' || o.radarRiskLevel === 'highest'"
                    class="px-1.5 py-0.5 rounded text-[10px] font-medium"
                    :class="
                      o.radarRiskLevel === 'highest'
                        ? 'bg-red-100 text-red-700 dark:bg-red-950/70 dark:text-red-300'
                        : 'bg-amber-100 text-amber-800 dark:bg-amber-950/70 dark:text-amber-300'
                    "
                  >
                    {{ formatRiskLabel(o.radarRiskLevel) }}{{ o.radarRiskScore != null ? ` · ${o.radarRiskScore}` : '' }}
                  </span>
                </div>
              </td>
              <td class="px-4 py-3 text-xs whitespace-nowrap">
                <span
                  :class="
                    o.notifyStatus === 'success'
                      ? 'text-emerald-600 dark:text-emerald-400'
                      : o.notifyStatus === 'failed'
                        ? 'text-red-600 dark:text-red-400'
                        : o.notifyStatus === 'held'
                          ? 'text-amber-600 dark:text-amber-400 font-medium'
                          : 'text-zinc-400 dark:text-zinc-500'
                  "
                >
                  {{ NOTIFY_STATUS_LABELS[o.notifyStatus] || o.notifyStatus }}
                </span>
              </td>
              <td class="px-4 py-3 text-right whitespace-nowrap">
                <button type="button" class="btn-ghost text-xs" @click="openDetail(o.id)">详情</button>
              </td>
            </tr>
          </tbody>
        </table>
      </div>

      <div class="flex items-center justify-between px-4 py-3 border-t border-zinc-100 dark:border-zinc-800 text-xs text-zinc-500">
        <span>共 {{ total }} 条</span>
        <div class="flex gap-2">
          <button type="button" class="btn-secondary h-7 px-2.5 text-xs" :disabled="page <= 1" @click="page--; fetchOrders()">
            上一页
          </button>
          <button
            type="button"
            class="btn-secondary h-7 px-2.5 text-xs"
            :disabled="page * 20 >= total"
            @click="page++; fetchOrders()"
          >
            下一页
          </button>
        </div>
      </div>
    </div>

    <UiDialog v-model:open="detailOpen" title="订单详情" max-width-class="max-w-2xl">
      <div v-if="detail" class="space-y-4 text-sm">
        <div class="grid grid-cols-1 sm:grid-cols-2 gap-3 p-3.5 rounded-xl bg-zinc-50 dark:bg-zinc-950 border border-zinc-100 dark:border-zinc-800">
          <div class="sm:col-span-2 min-w-0">
            <div class="text-xs text-zinc-400">商品名称</div>
            <div class="font-medium text-sm mt-0.5 break-all">{{ detail.order.name }}</div>
          </div>
          <div v-if="detail.order.customerEmail" class="sm:col-span-2 min-w-0">
            <div class="text-xs text-zinc-400">用户邮箱</div>
            <div class="text-xs mt-0.5 break-all">{{ detail.order.customerEmail }}</div>
          </div>
          <div v-if="detail.order.param" class="sm:col-span-2 min-w-0">
            <div class="text-xs text-zinc-400">附加参数</div>
            <div class="font-mono text-xs mt-0.5 break-all">{{ detail.order.param }}</div>
          </div>
          <div class="min-w-0">
            <div class="text-xs text-zinc-400">网关单号</div>
            <div class="font-mono text-xs mt-0.5 break-all">{{ detail.order.tradeNo }}</div>
          </div>
          <div class="min-w-0">
            <div class="text-xs text-zinc-400">商户单号</div>
            <div class="font-mono text-xs mt-0.5 break-all">{{ detail.order.outTradeNo }}</div>
          </div>
          <div class="min-w-0">
            <div class="text-xs text-zinc-400">原单金额</div>
            <div class="font-medium tabular-nums mt-0.5">
              {{ formatMinorMoney(detail.order.originalAmountMinor, detail.order.originalCurrency) }}
            </div>
          </div>
          <div class="min-w-0">
            <div class="text-xs text-zinc-400">Stripe 实付</div>
            <div class="font-medium tabular-nums mt-0.5">
              {{ formatMinorMoney(detail.order.payableAmountMinor, detail.order.settlementCurrency) }}
              <span v-if="detail.order.buyerFeeMinor > 0" class="text-xs text-zinc-400">
                (含手续费 {{ formatMinorMoney(detail.order.buyerFeeMinor, detail.order.settlementCurrency) }})
              </span>
            </div>
          </div>
          <div v-if="detail.order.adaptiveCurrency" class="min-w-0">
            <div class="text-xs text-zinc-400">动态货币实付</div>
            <div class="font-medium tabular-nums mt-0.5">
              {{ formatMinorMoney(detail.order.adaptiveAmountMinor ?? 0, detail.order.adaptiveCurrency) }}
            </div>
          </div>
          <div v-if="detail.order.stripePaymentIntentId" class="min-w-0">
            <div class="text-xs text-zinc-400">PaymentIntent</div>
            <div class="font-mono text-xs mt-0.5 break-all">{{ detail.order.stripePaymentIntentId }}</div>
          </div>
          <div v-if="detail.order.clientIp" class="min-w-0">
            <div class="text-xs text-zinc-400">下单 IP</div>
            <div class="font-mono text-xs mt-0.5 break-all">{{ detail.order.clientIp }}</div>
          </div>
        </div>

        <div
          v-if="hasRadarCardInfo(detail.order)"
          class="p-3.5 rounded-xl bg-zinc-50 dark:bg-zinc-950 border border-zinc-200/70 dark:border-zinc-800 space-y-2.5"
        >
          <div class="flex flex-wrap items-center justify-between gap-2">
            <div class="text-xs font-semibold text-zinc-600 dark:text-zinc-300">Stripe Radar 风控与校验</div>
            <div class="flex flex-wrap items-center gap-1.5">
              <span
                v-if="detail.order.radarRiskLevel"
                class="px-2 py-0.5 rounded-full text-[11px] font-medium"
                :class="
                  detail.order.radarRiskLevel === 'highest'
                    ? 'bg-red-100 text-red-700 dark:bg-red-950/70 dark:text-red-300'
                    : detail.order.radarRiskLevel === 'elevated'
                      ? 'bg-amber-100 text-amber-800 dark:bg-amber-950/70 dark:text-amber-300'
                      : 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950/70 dark:text-emerald-300'
                "
              >
                {{ formatRiskLabel(detail.order.radarRiskLevel) }}
                <template v-if="detail.order.radarRiskScore != null"> ({{ detail.order.radarRiskScore }}/100)</template>
              </span>
              <span
                v-if="detail.order.radarReviewStatus"
                class="px-2 py-0.5 rounded-full text-[11px] font-medium"
                :class="
                  detail.order.radarReviewStatus === 'open'
                    ? 'bg-amber-100 text-amber-800 dark:bg-amber-950/70 dark:text-amber-300'
                    : 'bg-zinc-200/80 text-zinc-700 dark:bg-zinc-800 dark:text-zinc-300'
                "
              >
                审核: {{ detail.order.radarReviewStatus }}
              </span>
              <span
                v-if="detail.order.radarEarlyFraudWarning"
                class="px-2 py-0.5 rounded-full text-[11px] font-medium bg-red-100 text-red-700 dark:bg-red-950/70 dark:text-red-300"
              >
                早期欺诈预警
              </span>
              <span
                v-if="detail.order.disputeStatus"
                class="px-2 py-0.5 rounded-full text-[11px] font-medium bg-red-100 text-red-700 dark:bg-red-950/70 dark:text-red-300"
              >
                争议: {{ detail.order.disputeStatus }}
              </span>
            </div>
          </div>

          <div class="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
            <div v-if="detail.order.radarSnapshot?.card" class="min-w-0">
              <span class="text-zinc-400">银行卡：</span>
              <span class="font-mono">
                {{ detail.order.radarSnapshot.card.brand || '-' }}
                <template v-if="detail.order.radarSnapshot.card.last4">
                  •••• {{ detail.order.radarSnapshot.card.last4 }}
                </template>
                <template v-if="detail.order.radarSnapshot.card.funding">
                  · {{ detail.order.radarSnapshot.card.funding }}
                </template>
                <template v-if="detail.order.radarSnapshot.card.country">
                  · {{ detail.order.radarSnapshot.card.country }}
                </template>
              </span>
            </div>
            <div v-if="detail.order.radarSnapshot?.card" class="min-w-0">
              <span class="text-zinc-400">校验：</span>
              <span class="font-mono">
                CVC={{ detail.order.radarSnapshot.card.cvcCheck || '-' }} /
                AVS={{ detail.order.radarSnapshot.card.addressPostalCodeCheck || detail.order.radarSnapshot.card.addressLine1Check || '-' }}
              </span>
            </div>
            <div v-if="detail.order.radarSnapshot?.card?.threeDSecure" class="min-w-0">
              <span class="text-zinc-400">3D Secure：</span>
              <span class="font-mono">
                {{ detail.order.radarSnapshot.card.threeDSecure.result || '-' }}
                <template v-if="detail.order.radarSnapshot.card.threeDSecure.authenticationFlow">
                  ({{ detail.order.radarSnapshot.card.threeDSecure.authenticationFlow }})
                </template>
                <template v-if="detail.order.radarSnapshot.card.threeDSecure.eci">
                  · ECI {{ detail.order.radarSnapshot.card.threeDSecure.eci }}
                </template>
              </span>
            </div>
            <div v-if="detail.order.radarSnapshot?.outcome?.reason || detail.order.radarSnapshot?.outcome?.sellerMessage" class="sm:col-span-2 min-w-0">
              <span class="text-zinc-400">风控结论：</span>
              <span>
                {{ detail.order.radarSnapshot.outcome?.sellerMessage || detail.order.radarSnapshot.outcome?.reason }}
              </span>
            </div>
            <div v-if="detail.order.radarSnapshot?.earlyFraudWarning" class="sm:col-span-2 min-w-0 text-red-600 dark:text-red-400">
              EFW 类型：{{ detail.order.radarSnapshot.earlyFraudWarning.fraudType }}
              <template v-if="detail.order.radarSnapshot.earlyFraudWarning.autoRefunded">（已自动欺诈退款）</template>
            </div>
            <div v-if="detail.order.radarSnapshot?.dispute" class="sm:col-span-2 min-w-0 text-red-600 dark:text-red-400">
              争议原因：{{ detail.order.radarSnapshot.dispute.reason }} · 状态 {{ detail.order.radarSnapshot.dispute.status }}
              <template v-if="detail.order.radarSnapshot.dispute.evidenceDueBy">
                · 举证截止 {{ new Date(detail.order.radarSnapshot.dispute.evidenceDueBy).toLocaleString('zh-CN') }}
              </template>
            </div>
            <div v-if="detail.order.radarSnapshot?.lastFailure" class="sm:col-span-2 min-w-0 text-amber-700 dark:text-amber-300">
              最近失败：{{ detail.order.radarSnapshot.lastFailure.declineCode || '-' }} —
              {{ detail.order.radarSnapshot.lastFailure.message || '-' }}
            </div>
          </div>
        </div>

        <div class="flex flex-wrap gap-2">
          <a
            v-if="detail.order.status === 'pending'"
            :href="`/pay/${detail.order.tradeNo}`"
            target="_blank"
            class="btn-secondary text-xs h-8 no-underline"
          >
            打开收银台
          </a>
          <button type="button" class="btn-secondary text-xs h-8" :disabled="actionBusy" @click="runOrderAction('sync')">
            同步 Stripe 状态
          </button>
          <button
            v-if="detail.order.status === 'pending'"
            type="button"
            class="btn-secondary text-xs h-8"
            :disabled="actionBusy"
            @click="runOrderAction('mark-paid')"
          >
            手动补单
          </button>
          <button
            v-if="detail.order.status === 'paid' || detail.order.status === 'partial_refunded'"
            type="button"
            class="btn-secondary text-xs h-8"
            :disabled="actionBusy"
            @click="runOrderAction('notify')"
          >
            重发回调
          </button>
          <button
            v-if="detail.order.radarReviewStatus === 'open' || detail.order.notifyStatus === 'held'"
            type="button"
            class="btn-secondary text-xs h-8"
            :disabled="actionBusy"
            @click="approveRadarReview"
          >
            通过审核并放行
          </button>
          <button
            v-if="(detail.order.status === 'paid' || detail.order.status === 'partial_refunded') && detail.order.stripePaymentIntentId"
            type="button"
            class="btn-danger text-xs h-8"
            :disabled="actionBusy"
            @click="openRefundDialog"
          >
            原路退款
          </button>
          <button
            v-if="(detail.order.status === 'paid' || detail.order.status === 'partial_refunded') && detail.order.stripePaymentIntentId && (detail.order.radarReviewStatus === 'open' || detail.order.radarEarlyFraudWarning || detail.order.radarRiskLevel === 'elevated' || detail.order.radarRiskLevel === 'highest')"
            type="button"
            class="btn-danger text-xs h-8"
            :disabled="actionBusy"
            @click="refundAsFraud"
          >
            标记欺诈并全额退款
          </button>
        </div>

        <div v-if="detail.refunds.length > 0" class="space-y-1.5">
          <div class="text-xs font-semibold text-zinc-500">退款记录</div>
          <div
            v-for="r in detail.refunds"
            :key="r.id"
            class="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-xs px-3 py-2 rounded-lg bg-zinc-50 dark:bg-zinc-950"
          >
            <span class="font-mono break-all">{{ r.refundNo }}</span>
            <span class="tabular-nums font-medium">{{ formatMinorMoney(r.amountMinor, r.currency) }}</span>
            <span class="text-zinc-500">{{ r.status }}</span>
          </div>
        </div>

        <div v-if="detail.notifyLogs.length > 0" class="space-y-1.5">
          <div class="text-xs font-semibold text-zinc-500">回调记录</div>
          <div
            v-for="log in detail.notifyLogs"
            :key="log.id"
            class="text-xs px-3 py-2 rounded-lg bg-zinc-50 dark:bg-zinc-950 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-1 sm:gap-2"
          >
            <div class="flex items-center justify-between gap-2">
              <span class="shrink-0">第 {{ log.attempt }} 次 · HTTP {{ log.httpStatus ?? 'ERR' }}</span>
              <span
                class="sm:hidden shrink-0"
                :class="log.succeeded ? 'text-emerald-600 dark:text-emerald-400' : 'text-red-600 dark:text-red-400'"
              >
                {{ log.succeeded ? '成功' : '失败' }}
              </span>
            </div>
            <span class="break-all sm:truncate sm:max-w-60 text-zinc-400 min-w-0">
              {{ log.errorMessage || log.responseBody || '-' }}
            </span>
            <span
              class="hidden sm:inline shrink-0"
              :class="log.succeeded ? 'text-emerald-600 dark:text-emerald-400' : 'text-red-600 dark:text-red-400'"
            >
              {{ log.succeeded ? '成功' : '失败' }}
            </span>
          </div>
        </div>
      </div>
    </UiDialog>

    <UiDialog v-model:open="refundOpen" title="发起原路退款" max-width-class="max-w-sm">
      <div v-if="detail" class="space-y-4">
        <div>
          <FieldLabel
            :label="`退款金额 (${detail.order.settlementCurrency.toUpperCase()})`"
            tip="留空按默认规则全额退，可填写小于等于剩余可退金额的部分退款数额。"
          />
          <input v-model="refundAmount" type="number" step="0.01" class="input-base" />
        </div>
        <div class="flex items-center justify-between gap-3">
          <FieldLabel label="同时退还手续费" tip="关闭时默认只退商品金额，不退买家已付手续费。" class="mb-0!" />
          <UiSwitch v-model="refundIncludeFee" />
        </div>
        <div>
          <FieldLabel label="退款原因" tip="欺诈订单选择 fraudulent 会向 Stripe Radar 反馈欺诈样本。" />
          <UiSelect v-model="refundReason" :options="refundReasonOptions" />
        </div>
        <div class="flex justify-end gap-2 pt-2">
          <button type="button" class="btn-secondary" @click="refundOpen = false">取消</button>
          <button type="button" class="btn-danger" :disabled="actionBusy" @click="submitRefund">确认退款</button>
        </div>
      </div>
    </UiDialog>
  </div>
</template>
