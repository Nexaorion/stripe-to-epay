<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue';
import {
  calculateFees,
  formatMoney,
  formatRuleCondition,
  formatRuleFormula,
  STRIPE_PAYMENT_METHOD_CATALOG,
  type FeeBearer,
  type FeeComparisonOp,
  type FeeRuleInput,
} from '@stripe-to-epay/shared';
import { api } from '../../api/client';
import { useToast } from '../../composables/useToast';
import FieldLabel from '../../components/ui/FieldLabel.vue';
import UiDialog from '../../components/ui/UiDialog.vue';
import UiSelect from '../../components/ui/UiSelect.vue';
import UiSwitch from '../../components/ui/UiSwitch.vue';

interface MerchantBrief {
  id: string;
  pid: string;
  name: string;
}

const toast = useToast();
const rules = ref<FeeRuleInput[]>([]);
const merchants = ref<MerchantBrief[]>([]);
const currency = ref('usd');
const loading = ref(true);
const dialogOpen = ref(false);
const editingId = ref<string | null>(null);
const saving = ref(false);

const simAmount = ref(40);
const simMerchantId = ref('__all__');
const simPaymentMethod = ref('__all__');

const form = reactive({
  name: '',
  enabled: true,
  priority: 100,
  scopeMerchantId: '__all__',
  scopePaymentMethod: '__all__',
  conditionOperator: 'all' as FeeComparisonOp,
  conditionAmount: '' as string | number,
  conditionAmountMax: '' as string | number,
  percentRate: '' as string | number,
  fixedAmount: '' as string | number,
  minFee: '' as string | number,
  maxFee: '' as string | number,
  bearer: 'buyer' as FeeBearer,
  lineItemLabel: '交易手续费',
  stackable: false,
});

const opOptions = [
  { value: 'all', label: '所有订单' },
  { value: 'lte', label: '订单金额 ≤ 阈值' },
  { value: 'lt', label: '订单金额 < 阈值' },
  { value: 'gte', label: '订单金额 ≥ 阈值' },
  { value: 'gt', label: '订单金额 > 阈值' },
  { value: 'eq', label: '订单金额 = 阈值' },
  { value: 'between', label: '订单金额在区间内' },
];

const bearerOptions = [
  { value: 'buyer', label: '买家支付（Stripe 附加费用项）' },
  { value: 'merchant', label: '商户承担（仅后台记账）' },
];

const merchantOptions = computed(() => [
  { value: '__all__', label: '全部商户' },
  ...merchants.value.map((m) => ({ value: m.id, label: `${m.name} (${m.pid})` })),
]);

const methodOptions = computed(() => [
  { value: '__all__', label: '全部支付方式' },
  ...STRIPE_PAYMENT_METHOD_CATALOG.map((m) => ({ value: m.key, label: m.label })),
]);

const simResult = computed(() =>
  calculateFees({
    amount: Number(simAmount.value) || 0,
    currency: currency.value,
    merchantId: simMerchantId.value === '__all__' ? null : simMerchantId.value,
    paymentMethod: simPaymentMethod.value === '__all__' ? null : simPaymentMethod.value,
    rules: rules.value,
  }),
);

function parseOptionalNumber(v: string | number): number | null {
  if (v === '' || v === null || v === undefined) return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

async function load() {
  loading.value = true;
  try {
    const [ruleList, merchantList, stripeCfg] = await Promise.all([
      api.get<FeeRuleInput[]>('/api/admin/fee-rules'),
      api.get<MerchantBrief[]>('/api/admin/merchants'),
      api.get<{ settlementCurrency: string }>('/api/admin/stripe/settings'),
    ]);
    rules.value = ruleList;
    merchants.value = merchantList;
    currency.value = stripeCfg.settlementCurrency || 'usd';
  } catch (err) {
    toast.error(err instanceof Error ? err.message : '加载规则失败');
  } finally {
    loading.value = false;
  }
}

function openCreate() {
  editingId.value = null;
  Object.assign(form, {
    name: '',
    enabled: true,
    priority: (rules.value.length + 1) * 10,
    scopeMerchantId: '__all__',
    scopePaymentMethod: '__all__',
    conditionOperator: 'all',
    conditionAmount: '',
    conditionAmountMax: '',
    percentRate: '',
    fixedAmount: '',
    minFee: '',
    maxFee: '',
    bearer: 'buyer',
    lineItemLabel: '交易手续费',
    stackable: false,
  });
  dialogOpen.value = true;
}

function openEdit(r: FeeRuleInput) {
  editingId.value = r.id;
  Object.assign(form, {
    name: r.name,
    enabled: r.enabled,
    priority: r.priority,
    scopeMerchantId: r.scopeMerchantId || '__all__',
    scopePaymentMethod: r.scopePaymentMethod || '__all__',
    conditionOperator: r.conditionOperator,
    conditionAmount: r.conditionAmount ?? '',
    conditionAmountMax: r.conditionAmountMax ?? '',
    percentRate: r.percentRate ?? '',
    fixedAmount: r.fixedAmount ?? '',
    minFee: r.minFee ?? '',
    maxFee: r.maxFee ?? '',
    bearer: r.bearer,
    lineItemLabel: r.lineItemLabel || '交易手续费',
    stackable: r.stackable,
  });
  dialogOpen.value = true;
}

async function save() {
  saving.value = true;
  try {
    const payload = {
      name: form.name,
      enabled: form.enabled,
      priority: Number(form.priority),
      scopeMerchantId: form.scopeMerchantId === '__all__' ? null : form.scopeMerchantId,
      scopePaymentMethod: form.scopePaymentMethod === '__all__' ? null : form.scopePaymentMethod,
      conditionOperator: form.conditionOperator,
      conditionAmount: form.conditionOperator === 'all' ? null : parseOptionalNumber(form.conditionAmount),
      conditionAmountMax:
        form.conditionOperator === 'between' ? parseOptionalNumber(form.conditionAmountMax) : null,
      percentRate: parseOptionalNumber(form.percentRate),
      fixedAmount: parseOptionalNumber(form.fixedAmount),
      minFee: parseOptionalNumber(form.minFee),
      maxFee: parseOptionalNumber(form.maxFee),
      bearer: form.bearer,
      lineItemLabel: form.lineItemLabel || '交易手续费',
      stackable: form.stackable,
    };

    if (editingId.value) {
      await api.put(`/api/admin/fee-rules/${editingId.value}`, payload);
      toast.success('规则已更新');
    } else {
      await api.post('/api/admin/fee-rules', payload);
      toast.success('规则已添加');
    }
    dialogOpen.value = false;
    await load();
  } catch (err) {
    toast.error(err instanceof Error ? err.message : '保存失败');
  } finally {
    saving.value = false;
  }
}

async function toggleEnabled(r: FeeRuleInput, next: boolean) {
  try {
    await api.put(`/api/admin/fee-rules/${r.id}`, { ...r, enabled: next });
    r.enabled = next;
  } catch (err) {
    toast.error(err instanceof Error ? err.message : '更新失败');
  }
}

async function removeRule(id: string) {
  try {
    await api.delete(`/api/admin/fee-rules/${id}`);
    toast.success('已删除规则');
    await load();
  } catch (err) {
    toast.error(err instanceof Error ? err.message : '删除失败');
  }
}

onMounted(load);
</script>

<template>
  <div class="space-y-5 sm:space-y-6">
    <div class="flex flex-wrap items-center justify-between gap-3">
      <h1 class="text-xl font-semibold">手续费规则</h1>
      <button type="button" class="btn-primary" @click="openCreate">
        <span class="i-lucide-plus" />
        <span>新增规则</span>
      </button>
    </div>

    <div class="card-surface overflow-hidden">
      <!-- Mobile card list -->
      <div class="md:hidden divide-y divide-zinc-100 dark:divide-zinc-800">
        <div v-if="loading" class="px-4 py-8 text-center text-sm text-zinc-400">加载中...</div>
        <div v-else-if="rules.length === 0" class="px-4 py-8 text-center text-sm text-zinc-400">
          暂未设置手续费规则，当前默认 0 手续费
        </div>
        <div v-for="r in rules" :key="r.id" class="p-4 space-y-2.5">
          <div class="flex items-start justify-between gap-3">
            <div class="min-w-0">
              <div class="flex items-center gap-1.5 flex-wrap">
                <span class="font-medium text-sm">{{ r.name }}</span>
                <span class="text-[11px] tabular-nums text-zinc-400">#{{ r.priority }}</span>
                <span v-if="r.stackable" class="px-1.5 py-0.5 text-[10px] rounded bg-zinc-100 dark:bg-zinc-800 text-zinc-600 dark:text-zinc-300">
                  叠加
                </span>
              </div>
              <div class="text-xs text-zinc-500 dark:text-zinc-400 mt-1">{{ formatRuleCondition(r) }}</div>
            </div>
            <UiSwitch :model-value="r.enabled" @update:model-value="(v) => toggleEnabled(r, v)" />
          </div>

          <div class="flex flex-wrap items-center justify-between gap-2 text-xs">
            <div class="flex items-center gap-2 flex-wrap">
              <span class="tabular-nums font-semibold text-sm text-zinc-900 dark:text-zinc-100">
                {{ formatRuleFormula(r, currency) }}
              </span>
              <span
                class="px-2 py-0.5 rounded-full text-[11px]"
                :class="
                  r.bearer === 'buyer'
                    ? 'bg-zinc-900 text-white dark:bg-zinc-100 dark:text-zinc-900'
                    : 'bg-zinc-100 text-zinc-600 dark:bg-zinc-800 dark:text-zinc-300'
                "
              >
                {{ r.bearer === 'buyer' ? '买家支付' : '商户承担' }}
              </span>
            </div>
            <div class="flex items-center gap-1">
              <button type="button" class="btn-secondary h-7 px-2.5 text-xs" @click="openEdit(r)">编辑</button>
              <button
                type="button"
                class="btn-ghost h-7 px-2 text-xs text-red-600 dark:text-red-400 hover:text-red-700 dark:hover:text-red-300 hover:bg-red-50 dark:hover:bg-red-950/40"
                @click="removeRule(r.id)"
              >
                删除
              </button>
            </div>
          </div>
        </div>
      </div>

      <!-- Desktop table -->
      <div class="hidden md:block overflow-x-auto">
        <table class="w-full text-sm text-left">
          <thead class="text-xs text-zinc-500 border-b border-zinc-100 dark:border-zinc-800">
            <tr>
              <th class="px-4 py-2.5 font-medium">优先级</th>
              <th class="px-4 py-2.5 font-medium">名称</th>
              <th class="px-4 py-2.5 font-medium">触发条件</th>
              <th class="px-4 py-2.5 font-medium">收费标准</th>
              <th class="px-4 py-2.5 font-medium">承担方</th>
              <th class="px-4 py-2.5 font-medium">启用</th>
              <th class="px-4 py-2.5 font-medium text-right">操作</th>
            </tr>
          </thead>
          <tbody class="divide-y divide-zinc-100 dark:divide-zinc-800">
            <tr v-if="loading">
              <td colspan="7" class="px-4 py-8 text-center text-zinc-400">加载中...</td>
            </tr>
            <tr v-else-if="rules.length === 0">
              <td colspan="7" class="px-4 py-8 text-center text-zinc-400">暂未设置手续费规则，当前默认 0 手续费</td>
            </tr>
            <tr v-for="r in rules" :key="r.id" class="hover:bg-zinc-50/70 dark:hover:bg-zinc-800/40">
              <td class="px-4 py-3 tabular-nums text-zinc-500 whitespace-nowrap">
                {{ r.priority }}
                <span v-if="r.stackable" class="ml-1 px-1.5 py-0.5 text-[10px] rounded bg-zinc-100 dark:bg-zinc-800">
                  叠加
                </span>
              </td>
              <td class="px-4 py-3 font-medium">{{ r.name }}</td>
              <td class="px-4 py-3 text-zinc-600 dark:text-zinc-300">{{ formatRuleCondition(r) }}</td>
              <td class="px-4 py-3 tabular-nums font-medium whitespace-nowrap">{{ formatRuleFormula(r, currency) }}</td>
              <td class="px-4 py-3 whitespace-nowrap">
                <span
                  class="px-2 py-0.5 rounded-full text-xs"
                  :class="
                    r.bearer === 'buyer'
                      ? 'bg-zinc-900 text-white dark:bg-zinc-100 dark:text-zinc-900'
                      : 'bg-zinc-100 text-zinc-600 dark:bg-zinc-800 dark:text-zinc-300'
                  "
                >
                  {{ r.bearer === 'buyer' ? '买家支付' : '商户承担' }}
                </span>
              </td>
              <td class="px-4 py-3">
                <UiSwitch :model-value="r.enabled" @update:model-value="(v) => toggleEnabled(r, v)" />
              </td>
              <td class="px-4 py-3 text-right space-x-1 whitespace-nowrap">
                <button type="button" class="btn-ghost text-xs" @click="openEdit(r)">编辑</button>
                <button
                  type="button"
                  class="btn-ghost text-xs text-red-600 dark:text-red-400 hover:text-red-700 dark:hover:text-red-300 hover:bg-red-50 dark:hover:bg-red-950/40"
                  @click="removeRule(r.id)"
                >
                  删除
                </button>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </div>

    <div class="card-surface p-4 sm:p-5 space-y-4">
      <h2 class="text-sm font-semibold">实时试算</h2>
      <div class="grid grid-cols-1 md:grid-cols-3 gap-3">
        <div class="min-w-0">
          <FieldLabel :label="`订单金额 (${currency.toUpperCase()})`" />
          <input v-model.number="simAmount" type="number" step="0.01" min="0" class="input-base tabular-nums" />
        </div>
        <div class="min-w-0">
          <FieldLabel label="商户" />
          <UiSelect v-model="simMerchantId" :options="merchantOptions" />
        </div>
        <div class="min-w-0">
          <FieldLabel label="支付方式" />
          <UiSelect v-model="simPaymentMethod" :options="methodOptions" />
        </div>
      </div>

      <div class="grid grid-cols-2 md:grid-cols-4 gap-3 pt-2">
        <div class="p-3 rounded-lg bg-zinc-50 dark:bg-zinc-950 border border-zinc-200/70 dark:border-zinc-800 min-w-0">
          <div class="text-xs text-zinc-500 dark:text-zinc-400">商品金额</div>
          <div class="text-base sm:text-lg font-semibold tabular-nums break-words mt-0.5">{{ formatMoney(simResult.originalAmount, currency) }}</div>
        </div>
        <div class="p-3 rounded-lg bg-zinc-50 dark:bg-zinc-950 border border-zinc-200/70 dark:border-zinc-800 min-w-0">
          <div class="text-xs text-zinc-500 dark:text-zinc-400">买家手续费</div>
          <div class="text-base sm:text-lg font-semibold tabular-nums break-words mt-0.5">{{ formatMoney(simResult.buyerFeeAmount, currency) }}</div>
        </div>
        <div class="p-3 rounded-lg bg-zinc-50 dark:bg-zinc-950 border border-zinc-200/70 dark:border-zinc-800 min-w-0">
          <div class="text-xs text-zinc-500 dark:text-zinc-400">商户承担</div>
          <div class="text-base sm:text-lg font-semibold tabular-nums break-words mt-0.5">{{ formatMoney(simResult.merchantFeeAmount, currency) }}</div>
        </div>
        <div class="p-3 rounded-lg bg-zinc-900 text-white dark:bg-zinc-100 dark:text-zinc-950 min-w-0">
          <div class="text-xs opacity-70">买家实付</div>
          <div class="text-base sm:text-lg font-bold tabular-nums break-words mt-0.5">{{ formatMoney(simResult.totalPayableAmount, currency) }}</div>
        </div>
      </div>

      <div v-if="simResult.matchedRules.length > 0" class="text-xs text-zinc-500 flex flex-wrap gap-2">
        <span
          v-for="m in simResult.matchedRules"
          :key="m.ruleId"
          class="px-2.5 py-1 rounded-md bg-zinc-100 dark:bg-zinc-800 break-words"
        >
          命中「{{ m.ruleName }}」：{{ m.formulaText }} = {{ formatMoney(m.feeAmount, currency) }}
        </span>
      </div>
    </div>

    <UiDialog v-model:open="dialogOpen" :title="editingId ? '编辑手续费规则' : '新增手续费规则'" max-width-class="max-w-xl">
      <form class="space-y-4" @submit.prevent="save">
        <div class="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div class="sm:col-span-2 min-w-0">
            <FieldLabel label="规则名称" required />
            <input v-model="form.name" type="text" required placeholder="例如：小额固定费" class="input-base" />
          </div>
          <div class="min-w-0">
            <FieldLabel label="优先级" tip="数字越小越先匹配。" />
            <input v-model.number="form.priority" type="number" min="0" class="input-base tabular-nums" />
          </div>
        </div>

        <div class="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div class="min-w-0">
            <FieldLabel label="触发条件" />
            <UiSelect v-model="form.conditionOperator" :options="opOptions" />
          </div>
          <div v-if="form.conditionOperator !== 'all'" class="min-w-0">
            <FieldLabel
              :label="form.conditionOperator === 'between' ? '下限金额' : '阈值金额'"
              :tip="`按当前结算币种 (${currency.toUpperCase()}) 的商品金额比较。`"
              required
            />
            <input v-model="form.conditionAmount" type="number" step="0.01" min="0" required class="input-base tabular-nums" />
          </div>
          <div v-if="form.conditionOperator === 'between'" class="min-w-0">
            <FieldLabel label="上限金额" required />
            <input v-model="form.conditionAmountMax" type="number" step="0.01" min="0" required class="input-base tabular-nums" />
          </div>
        </div>

        <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div class="min-w-0">
            <FieldLabel label="比例费率 (%)" tip="可与固定金额同时填写，也可只填其中一项。例如填 2.9 表示 2.9%。" />
            <input v-model="form.percentRate" type="number" step="0.01" min="0" max="100" placeholder="可选" class="input-base tabular-nums" />
          </div>
          <div class="min-w-0">
            <FieldLabel :label="`固定金额 (${currency.toUpperCase()})`" tip="每笔固定加收的金额，可单独填写或与比例叠加。" />
            <input v-model="form.fixedAmount" type="number" step="0.01" min="0" placeholder="可选" class="input-base tabular-nums" />
          </div>
        </div>

        <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div class="min-w-0">
            <FieldLabel label="最低收费" tip="算出的手续费低于此值时按此值收取，留空不限制。" />
            <input v-model="form.minFee" type="number" step="0.01" min="0" placeholder="不限" class="input-base tabular-nums" />
          </div>
          <div class="min-w-0">
            <FieldLabel label="最高封顶" tip="算出的手续费超过此值时按此值封顶，留空不限制。" />
            <input v-model="form.maxFee" type="number" step="0.01" min="0" placeholder="不限" class="input-base tabular-nums" />
          </div>
        </div>

        <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div class="min-w-0">
            <FieldLabel
              label="手续费承担方"
              tip="买家支付会在 Stripe 中作为独立附加费用项收取，回调给下游商户仍保持原商品金额。"
            />
            <UiSelect v-model="form.bearer" :options="bearerOptions" />
          </div>
          <div class="min-w-0">
            <FieldLabel label="Stripe 费用项名称" tip="买家在 Stripe 账单与收据中看到的手续费条目名称。" />
            <input v-model="form.lineItemLabel" type="text" class="input-base" />
          </div>
        </div>

        <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div class="min-w-0">
            <FieldLabel label="限定商户" />
            <UiSelect v-model="form.scopeMerchantId" :options="merchantOptions" />
          </div>
          <div class="min-w-0">
            <FieldLabel label="限定支付方式" />
            <UiSelect v-model="form.scopePaymentMethod" :options="methodOptions" />
          </div>
        </div>

        <div class="flex flex-wrap items-center gap-x-6 gap-y-3 pt-1">
          <label class="flex items-center gap-2 text-sm cursor-pointer">
            <UiSwitch v-model="form.enabled" />
            <span>启用规则</span>
          </label>
          <div class="flex items-center gap-2">
            <UiSwitch v-model="form.stackable" />
            <FieldLabel
              label="允许继续叠加"
              tip="开启后，命中本规则仍会继续往下匹配后续规则并累加手续费；关闭则命中即停止。"
              class="mb-0!"
            />
          </div>
        </div>

        <div class="flex justify-end gap-2 pt-2">
          <button type="button" class="btn-secondary" @click="dialogOpen = false">取消</button>
          <button type="submit" class="btn-primary" :disabled="saving">保存</button>
        </div>
      </form>
    </UiDialog>
  </div>
</template>
