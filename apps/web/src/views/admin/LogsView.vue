<script setup lang="ts">
import { TabsContent, TabsList, TabsRoot, TabsTrigger } from 'reka-ui';
import { onMounted, ref } from 'vue';
import { api } from '../../api/client';
import { useToast } from '../../composables/useToast';

interface NotifyLogItem {
  id: string;
  orderId: string;
  tradeNo: string;
  outTradeNo: string;
  attempt: number;
  httpStatus: number | null;
  responseBody: string;
  durationMs: number;
  succeeded: boolean;
  errorMessage: string | null;
  createdAt: string;
}

interface WebhookLogItem {
  id: string;
  stripeEventId: string;
  eventType: string;
  verified: boolean;
  processed: boolean;
  error: string | null;
  createdAt: string;
}

interface AuditLogItem {
  id: string;
  action: string;
  targetType: string;
  targetId: string | null;
  ipAddress: string;
  createdAt: string;
}

const toast = useToast();
const notifyLogs = ref<NotifyLogItem[]>([]);
const webhookLogs = ref<WebhookLogItem[]>([]);
const auditLogs = ref<AuditLogItem[]>([]);
const loading = ref(true);

async function load() {
  loading.value = true;
  try {
    const [n, w, a] = await Promise.all([
      api.get<NotifyLogItem[]>('/api/admin/logs/notify'),
      api.get<WebhookLogItem[]>('/api/admin/logs/webhooks'),
      api.get<AuditLogItem[]>('/api/admin/logs/audit'),
    ]);
    notifyLogs.value = n;
    webhookLogs.value = w;
    auditLogs.value = a;
  } catch (err) {
    toast.error(err instanceof Error ? err.message : '加载日志失败');
  } finally {
    loading.value = false;
  }
}

async function resend(orderId: string) {
  try {
    const res = await api.post<{ succeeded: boolean }>(`/api/admin/orders/${orderId}/notify`);
    if (res.succeeded) toast.success('回调发送成功');
    else toast.error('商户未返回 success');
    await load();
  } catch (err) {
    toast.error(err instanceof Error ? err.message : '重发失败');
  }
}

onMounted(load);
</script>

<template>
  <div class="space-y-5">
    <div class="flex items-center justify-between">
      <h1 class="text-xl font-semibold">通知与日志</h1>
      <button type="button" class="btn-secondary text-xs h-8" @click="load">刷新</button>
    </div>

    <TabsRoot default-value="notify" class="space-y-4">
      <TabsList class="inline-flex p-1 rounded-xl bg-zinc-100 dark:bg-zinc-900 border border-zinc-200/70 dark:border-zinc-800 gap-1">
        <TabsTrigger
          value="notify"
          class="px-3.5 py-1.5 rounded-lg text-sm font-medium border-0 bg-transparent cursor-pointer text-zinc-600 dark:text-zinc-400 data-[state=active]:bg-white dark:data-[state=active]:bg-zinc-800 data-[state=active]:text-zinc-900 dark:data-[state=active]:text-zinc-100"
        >
          商户回调
        </TabsTrigger>
        <TabsTrigger
          value="webhooks"
          class="px-3.5 py-1.5 rounded-lg text-sm font-medium border-0 bg-transparent cursor-pointer text-zinc-600 dark:text-zinc-400 data-[state=active]:bg-white dark:data-[state=active]:bg-zinc-800 data-[state=active]:text-zinc-900 dark:data-[state=active]:text-zinc-100"
        >
          Stripe Webhook
        </TabsTrigger>
        <TabsTrigger
          value="audit"
          class="px-3.5 py-1.5 rounded-lg text-sm font-medium border-0 bg-transparent cursor-pointer text-zinc-600 dark:text-zinc-400 data-[state=active]:bg-white dark:data-[state=active]:bg-zinc-800 data-[state=active]:text-zinc-900 dark:data-[state=active]:text-zinc-100"
        >
          操作记录
        </TabsTrigger>
      </TabsList>

      <TabsContent value="notify" class="card-surface overflow-hidden">
        <div class="overflow-x-auto">
          <table class="w-full text-sm text-left">
            <thead class="text-xs text-zinc-500 border-b border-zinc-100 dark:border-zinc-800">
              <tr>
                <th class="px-4 py-2.5 font-medium">订单号</th>
                <th class="px-4 py-2.5 font-medium">次数 / 状态</th>
                <th class="px-4 py-2.5 font-medium">响应</th>
                <th class="px-4 py-2.5 font-medium">时间</th>
                <th class="px-4 py-2.5 font-medium text-right">操作</th>
              </tr>
            </thead>
            <tbody class="divide-y divide-zinc-100 dark:divide-zinc-800">
              <tr v-if="!loading && notifyLogs.length === 0">
                <td colspan="5" class="px-4 py-8 text-center text-zinc-400">暂无回调记录</td>
              </tr>
              <tr v-for="l in notifyLogs" :key="l.id">
                <td class="px-4 py-2.5 font-mono text-xs">{{ l.outTradeNo || l.tradeNo }}</td>
                <td class="px-4 py-2.5 text-xs">
                  第 {{ l.attempt }} 次 ·
                  <span :class="l.succeeded ? 'text-emerald-600 dark:text-emerald-400' : 'text-red-600 dark:text-red-400'">
                    HTTP {{ l.httpStatus ?? 'ERR' }}
                  </span>
                </td>
                <td class="px-4 py-2.5 text-xs text-zinc-500 max-w-64 truncate">
                  {{ l.errorMessage || l.responseBody || '-' }}
                </td>
                <td class="px-4 py-2.5 text-xs text-zinc-400 tabular-nums">
                  {{ new Date(l.createdAt).toLocaleString('zh-CN') }}
                </td>
                <td class="px-4 py-2.5 text-right">
                  <button type="button" class="btn-ghost text-xs" @click="resend(l.orderId)">重发</button>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </TabsContent>

      <TabsContent value="webhooks" class="card-surface overflow-hidden">
        <div class="overflow-x-auto">
          <table class="w-full text-sm text-left">
            <thead class="text-xs text-zinc-500 border-b border-zinc-100 dark:border-zinc-800">
              <tr>
                <th class="px-4 py-2.5 font-medium">事件类型</th>
                <th class="px-4 py-2.5 font-medium">Event ID</th>
                <th class="px-4 py-2.5 font-medium">处理结果</th>
                <th class="px-4 py-2.5 font-medium text-right">时间</th>
              </tr>
            </thead>
            <tbody class="divide-y divide-zinc-100 dark:divide-zinc-800">
              <tr v-if="!loading && webhookLogs.length === 0">
                <td colspan="4" class="px-4 py-8 text-center text-zinc-400">暂未收到 Stripe Webhook</td>
              </tr>
              <tr v-for="w in webhookLogs" :key="w.id">
                <td class="px-4 py-2.5 font-mono text-xs">{{ w.eventType }}</td>
                <td class="px-4 py-2.5 font-mono text-xs text-zinc-500">{{ w.stripeEventId }}</td>
                <td class="px-4 py-2.5 text-xs">
                  <span :class="w.processed ? 'text-emerald-600 dark:text-emerald-400' : 'text-red-600 dark:text-red-400'">
                    {{ w.processed ? '已处理' : w.error || '失败' }}
                  </span>
                </td>
                <td class="px-4 py-2.5 text-right text-xs text-zinc-400 tabular-nums">
                  {{ new Date(w.createdAt).toLocaleString('zh-CN') }}
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </TabsContent>

      <TabsContent value="audit" class="card-surface overflow-hidden">
        <div class="overflow-x-auto">
          <table class="w-full text-sm text-left">
            <thead class="text-xs text-zinc-500 border-b border-zinc-100 dark:border-zinc-800">
              <tr>
                <th class="px-4 py-2.5 font-medium">动作</th>
                <th class="px-4 py-2.5 font-medium">对象</th>
                <th class="px-4 py-2.5 font-medium">IP</th>
                <th class="px-4 py-2.5 font-medium text-right">时间</th>
              </tr>
            </thead>
            <tbody class="divide-y divide-zinc-100 dark:divide-zinc-800">
              <tr v-for="a in auditLogs" :key="a.id">
                <td class="px-4 py-2.5 font-mono text-xs">{{ a.action }}</td>
                <td class="px-4 py-2.5 text-xs text-zinc-500">{{ a.targetType }} {{ a.targetId || '' }}</td>
                <td class="px-4 py-2.5 font-mono text-xs text-zinc-400">{{ a.ipAddress || '-' }}</td>
                <td class="px-4 py-2.5 text-right text-xs text-zinc-400 tabular-nums">
                  {{ new Date(a.createdAt).toLocaleString('zh-CN') }}
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </TabsContent>
    </TabsRoot>
  </div>
</template>
