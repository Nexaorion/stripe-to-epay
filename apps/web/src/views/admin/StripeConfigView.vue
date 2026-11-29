<script setup lang="ts">
import { TabsContent, TabsList, TabsRoot, TabsTrigger } from 'reka-ui';
import { onMounted, reactive, ref } from 'vue';
import {
  STRIPE_PAYMENT_METHOD_CATALOG,
  SUPPORTED_CURRENCIES,
  type StripeCardBrandBlock,
  type StripeCardFundingType,
  type StripeSettingsInput,
} from '@stripe-to-epay/shared';
import { api } from '../../api/client';
import { useToast } from '../../composables/useToast';
import FieldLabel from '../../components/ui/FieldLabel.vue';
import UiDialog from '../../components/ui/UiDialog.vue';
import UiInfoBox from '../../components/ui/UiInfoBox.vue';
import UiSelect from '../../components/ui/UiSelect.vue';
import UiSwitch from '../../components/ui/UiSwitch.vue';

interface PmcItem {
  id: string;
  name: string;
  active: boolean;
  isDefault: boolean;
  enabledMethods: string[];
}

interface ChannelItem {
  id: string;
  epayType: string;
  displayName: string;
  icon: string;
  enabled: boolean;
  sortOrder: number;
  stripePaymentMethodKey: string;
  stripePmcId: string | null;
  excludedMethods: string[];
}

const toast = useToast();
const loading = ref(true);
const saving = ref(false);
const testing = ref(false);
const loadingPmcs = ref(false);
const pmcs = ref<PmcItem[]>([]);
const channels = ref<ChannelItem[]>([]);
const liveRateInfo = ref<{ rate: number; source: string } | null>(null);
const webhookUrl = ref('');
const guideDialogOpen = ref(false);

const channelDialogOpen = ref(false);
const editingChannelId = ref<string | null>(null);
const channelForm = reactive({
  epayType: '',
  displayName: '',
  icon: 'i-lucide-credit-card',
  enabled: true,
  sortOrder: 50,
  stripePaymentMethodKey: 'card',
  stripePmcId: '',
});

const form = reactive<StripeSettingsInput>({
  mode: 'test',
  testPublishableKey: '',
  testSecretKey: '',
  testWebhookSecret: '',
  livePublishableKey: '',
  liveSecretKey: '',
  liveWebhookSecret: '',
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
});

const customerCreationOptions = [
  { value: 'if_required', label: '按需创建（默认，兼容最小受限密钥）' },
  { value: 'always', label: '始终创建 Customer（推荐，增强跨订单关联风控）' },
];
const threeDsOptions = [
  { value: 'automatic', label: '自动（Stripe SCA 与 Radar 智能决策，推荐）' },
  { value: 'any', label: '始终请求 3DS（优先无感 Frictionless）' },
  { value: 'challenge', label: '强制 3DS 挑战（高风控，要求持卡人验证）' },
];
const fundingBlockOptions: Array<{ key: StripeCardFundingType; label: string; desc: string }> = [
  { key: 'prepaid', label: '屏蔽预付卡 (Prepaid)', desc: '常见高拒付/一次性虚拟卡来源' },
  { key: 'debit', label: '屏蔽借记卡 (Debit)', desc: '仅特殊业务需要时启用' },
  { key: 'credit', label: '屏蔽信用卡 (Credit)', desc: '仅特殊业务需要时启用' },
];
const brandBlockOptions: Array<{ key: StripeCardBrandBlock; label: string }> = [
  { key: 'visa', label: 'Visa' },
  { key: 'mastercard', label: 'Mastercard' },
  { key: 'american_express', label: 'American Express' },
  { key: 'discover_global_network', label: 'Discover / 银联 / JCB / Diners' },
];

function isFundingBlocked(key: StripeCardFundingType) {
  return form.cardFundingTypesBlocked.includes(key);
}

function toggleFundingBlocked(key: StripeCardFundingType, blocked: boolean) {
  if (blocked) {
    if (!form.cardFundingTypesBlocked.includes(key)) {
      if (form.cardFundingTypesBlocked.length >= 2) {
        toast.error('不能同时屏蔽全部银行卡类型');
        return;
      }
      form.cardFundingTypesBlocked = [...form.cardFundingTypesBlocked, key];
    }
  } else {
    form.cardFundingTypesBlocked = form.cardFundingTypesBlocked.filter((k) => k !== key);
  }
}

function isBrandBlocked(key: StripeCardBrandBlock) {
  return form.cardBrandsBlocked.includes(key);
}

function toggleBrandBlocked(key: StripeCardBrandBlock, blocked: boolean) {
  if (blocked) {
    if (!form.cardBrandsBlocked.includes(key)) {
      if (form.cardBrandsBlocked.length >= 3) {
        toast.error('不能同时屏蔽全部卡组织');
        return;
      }
      form.cardBrandsBlocked = [...form.cardBrandsBlocked, key];
    }
  } else {
    form.cardBrandsBlocked = form.cardBrandsBlocked.filter((k) => k !== key);
  }
}

const currencyOptions = SUPPORTED_CURRENCIES.map((c) => ({ value: c.code, label: c.name }));
const modeOptions = [
  { value: 'test', label: '测试模式 (Test)' },
  { value: 'live', label: '生产模式 (Live)' },
];
const rateModeOptions = [
  { value: 'auto', label: '自动汇率（每 30 分钟缓存）' },
  { value: 'fixed', label: '固定汇率' },
  { value: 'passthrough', label: '不换算（1:1 透传）' },
];
const billingOptions = [
  { value: 'auto', label: '按需收集' },
  { value: 'required', label: '强制填写账单地址' },
];
const themeOptions = [
  { value: 'stripe', label: 'Stripe 默认' },
  { value: 'flat', label: '扁平风格 (Flat)' },
  { value: 'night', label: '暗夜风格 (Night)' },
];
const stripeMethodOptions = STRIPE_PAYMENT_METHOD_CATALOG.map((m) => ({
  value: m.key,
  label: `${m.label} (${m.key})`,
}));

const excludableMethods = STRIPE_PAYMENT_METHOD_CATALOG.filter((m) => m.excludable);

function isMethodEnabled(key: string) {
  return !form.excludedPaymentMethodTypes.includes(key);
}

function toggleMethodEnabled(key: string, enabled: boolean) {
  if (enabled) {
    form.excludedPaymentMethodTypes = form.excludedPaymentMethodTypes.filter((k) => k !== key);
  } else if (!form.excludedPaymentMethodTypes.includes(key)) {
    form.excludedPaymentMethodTypes = [...form.excludedPaymentMethodTypes, key];
  }
}

async function loadAll() {
  loading.value = true;
  try {
    const [settings, channelList, site] = await Promise.all([
      api.get<StripeSettingsInput>('/api/admin/stripe/settings'),
      api.get<ChannelItem[]>('/api/admin/stripe/channels'),
      api.get<{ publicUrl: string }>('/api/admin/settings/site'),
    ]);
    Object.assign(form, settings);
    channels.value = channelList;
    webhookUrl.value = `${site.publicUrl}/api/webhooks/stripe`;
    await fetchRate(false);
  } catch (err) {
    toast.error(err instanceof Error ? err.message : '加载 Stripe 设置失败');
  } finally {
    loading.value = false;
  }
}

async function saveSettings() {
  saving.value = true;
  try {
    const saved = await api.put<StripeSettingsInput>('/api/admin/stripe/settings', {
      ...form,
      defaultPmcId: form.defaultPmcId || null,
      statementDescriptorSuffix: form.statementDescriptorSuffix || null,
    });
    Object.assign(form, saved);
    toast.success('Stripe 设置已保存');
    await fetchRate(false);
  } catch (err) {
    toast.error(err instanceof Error ? err.message : '保存失败');
  } finally {
    saving.value = false;
  }
}

async function testConn() {
  testing.value = true;
  try {
    const res = await api.post<{ ok: boolean; mode: string; defaultCurrency: string }>('/api/admin/stripe/test-connection');
    toast.success(`连接正常 (${res.mode}${res.defaultCurrency ? ` · ${res.defaultCurrency.toUpperCase()}` : ''})`);
  } catch (err) {
    toast.error(err instanceof Error ? err.message : '连接失败');
  } finally {
    testing.value = false;
  }
}

async function fetchPmcs() {
  loadingPmcs.value = true;
  try {
    pmcs.value = await api.get<PmcItem[]>('/api/admin/stripe/pmcs');
    toast.success(`已拉取 ${pmcs.value.length} 个支付方式配置`);
  } catch (err) {
    toast.error(err instanceof Error ? err.message : '拉取失败');
  } finally {
    loadingPmcs.value = false;
  }
}

async function fetchRate(refresh: boolean) {
  try {
    const res = await api.get<{ rate: number; source: string }>(
      `/api/admin/stripe/exchange-rate${refresh ? '?refresh=1' : ''}`,
    );
    liveRateInfo.value = res;
  } catch {
    // Non-blocking.
  }
}

function openCreateChannel() {
  editingChannelId.value = null;
  Object.assign(channelForm, {
    epayType: '',
    displayName: '',
    icon: 'i-lucide-credit-card',
    enabled: true,
    sortOrder: (channels.value.length + 1) * 10,
    stripePaymentMethodKey: 'card',
    stripePmcId: '',
  });
  channelDialogOpen.value = true;
}

function openEditChannel(ch: ChannelItem) {
  editingChannelId.value = ch.id;
  Object.assign(channelForm, {
    epayType: ch.epayType,
    displayName: ch.displayName,
    icon: ch.icon,
    enabled: ch.enabled,
    sortOrder: ch.sortOrder,
    stripePaymentMethodKey: ch.stripePaymentMethodKey,
    stripePmcId: ch.stripePmcId || '',
  });
  channelDialogOpen.value = true;
}

async function saveChannel() {
  try {
    const payload = {
      ...channelForm,
      stripePmcId: channelForm.stripePmcId || null,
      excludedMethods: [],
    };
    if (editingChannelId.value) {
      await api.put(`/api/admin/stripe/channels/${editingChannelId.value}`, payload);
    } else {
      await api.post('/api/admin/stripe/channels', payload);
    }
    channelDialogOpen.value = false;
    toast.success('通道映射已保存');
    channels.value = await api.get<ChannelItem[]>('/api/admin/stripe/channels');
  } catch (err) {
    toast.error(err instanceof Error ? err.message : '保存通道失败');
  }
}

async function deleteChannel(id: string) {
  try {
    await api.delete(`/api/admin/stripe/channels/${id}`);
    channels.value = channels.value.filter((c) => c.id !== id);
    toast.success('已删除通道');
  } catch (err) {
    toast.error(err instanceof Error ? err.message : '删除失败');
  }
}

async function copyWebhookUrl() {
  if (!webhookUrl.value) return;
  await navigator.clipboard.writeText(webhookUrl.value);
  toast.success('已复制 Webhook 地址');
}

onMounted(loadAll);
</script>

<template>
  <div class="space-y-5">
    <div class="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
      <h1 class="text-xl font-semibold">Stripe 设置</h1>
      <div class="flex flex-wrap items-center gap-2">
        <button type="button" class="btn-secondary h-8.5 sm:h-9 px-2.5 sm:px-3.5 text-xs sm:text-sm" @click="guideDialogOpen = true">
          <span class="i-lucide-help-circle" />
          <span>配置说明</span>
        </button>
        <button type="button" class="btn-secondary h-8.5 sm:h-9 px-2.5 sm:px-3.5 text-xs sm:text-sm" :disabled="testing" @click="testConn">
          <span :class="testing ? 'i-lucide-loader-2 animate-spin' : 'i-lucide-plug'" />
          <span>测试连接</span>
        </button>
        <button type="button" class="btn-primary h-8.5 sm:h-9 px-3 sm:px-4 text-xs sm:text-sm" :disabled="saving" @click="saveSettings">
          <span v-if="saving" class="i-lucide-loader-2 animate-spin" />
          <span>保存设置</span>
        </button>
      </div>
    </div>

    <div v-if="loading" class="text-sm text-zinc-500">加载中...</div>

    <TabsRoot v-else default-value="keys" class="space-y-4 sm:space-y-5">
      <TabsList
        class="flex flex-wrap sm:inline-flex w-full sm:w-auto p-1 rounded-xl bg-zinc-100 dark:bg-zinc-900 border border-zinc-200/70 dark:border-zinc-800 gap-1"
      >
        <TabsTrigger
          value="keys"
          class="px-2.5 sm:px-3.5 py-1.5 rounded-lg text-xs sm:text-sm font-medium border-0 bg-transparent cursor-pointer text-zinc-600 dark:text-zinc-400 data-[state=active]:bg-white dark:data-[state=active]:bg-zinc-800 data-[state=active]:text-zinc-900 dark:data-[state=active]:text-zinc-100 data-[state=active]:shadow-sm whitespace-nowrap"
        >
          密钥与环境
        </TabsTrigger>
        <TabsTrigger
          value="currency"
          class="px-2.5 sm:px-3.5 py-1.5 rounded-lg text-xs sm:text-sm font-medium border-0 bg-transparent cursor-pointer text-zinc-600 dark:text-zinc-400 data-[state=active]:bg-white dark:data-[state=active]:bg-zinc-800 data-[state=active]:text-zinc-900 dark:data-[state=active]:text-zinc-100 data-[state=active]:shadow-sm whitespace-nowrap"
        >
          货币与动态货币
        </TabsTrigger>
        <TabsTrigger
          value="methods"
          class="px-2.5 sm:px-3.5 py-1.5 rounded-lg text-xs sm:text-sm font-medium border-0 bg-transparent cursor-pointer text-zinc-600 dark:text-zinc-400 data-[state=active]:bg-white dark:data-[state=active]:bg-zinc-800 data-[state=active]:text-zinc-900 dark:data-[state=active]:text-zinc-100 data-[state=active]:shadow-sm whitespace-nowrap"
        >
          支付方式与通道
        </TabsTrigger>
        <TabsTrigger
          value="checkout"
          class="px-2.5 sm:px-3.5 py-1.5 rounded-lg text-xs sm:text-sm font-medium border-0 bg-transparent cursor-pointer text-zinc-600 dark:text-zinc-400 data-[state=active]:bg-white dark:data-[state=active]:bg-zinc-800 data-[state=active]:text-zinc-900 dark:data-[state=active]:text-zinc-100 data-[state=active]:shadow-sm whitespace-nowrap"
        >
          收银台与高级
        </TabsTrigger>
        <TabsTrigger
          value="radar"
          class="px-2.5 sm:px-3.5 py-1.5 rounded-lg text-xs sm:text-sm font-medium border-0 bg-transparent cursor-pointer text-zinc-600 dark:text-zinc-400 data-[state=active]:bg-white dark:data-[state=active]:bg-zinc-800 data-[state=active]:text-zinc-900 dark:data-[state=active]:text-zinc-100 data-[state=active]:shadow-sm whitespace-nowrap"
        >
          Radar 风控
        </TabsTrigger>
      </TabsList>

      <TabsContent value="keys" class="card-surface p-4 sm:p-5 space-y-5">
        <div class="grid grid-cols-1 md:grid-cols-2 gap-4 items-end">
          <div class="min-w-0">
            <FieldLabel label="当前运行环境" />
            <UiSelect v-model="form.mode" :options="modeOptions" />
          </div>
          <div class="min-w-0">
            <FieldLabel
              label="Webhook 回调地址"
              tip="在 Stripe Dashboard → Developers → Webhooks 添加此地址，并订阅 5 个结账/退款事件（点右上角「配置说明」查看清单）。"
            />
            <div class="flex gap-1.5">
              <input readonly :value="webhookUrl" class="input-base flex-1 min-w-0 font-mono text-xs" />
              <button type="button" class="btn-secondary px-2.5 shrink-0" aria-label="复制 Webhook 地址" @click="copyWebhookUrl">
                <span class="i-lucide-copy text-3.5" />
              </button>
            </div>
          </div>
        </div>

        <div class="grid grid-cols-1 md:grid-cols-2 gap-6 pt-2 border-t border-zinc-100 dark:border-zinc-800">
          <div class="space-y-3.5 min-w-0">
            <div class="text-sm font-semibold">测试环境 (Test)</div>
            <div>
              <FieldLabel label="Publishable Key" />
              <input v-model="form.testPublishableKey" type="text" placeholder="pk_test_..." class="input-base font-mono text-xs" />
            </div>
            <div>
              <FieldLabel
                label="API 密钥 (推荐受限密钥 rk_)"
                tip="推荐在 Stripe 后台创建仅含 Checkout Sessions、PaymentIntents、Refunds、Payment Method Configurations 权限的受限密钥 (rk_test_...)，也兼容 sk_test_...。保存后将加密存储。"
              />
              <input v-model="form.testSecretKey" type="password" placeholder="rk_test_... 或 sk_test_..." class="input-base font-mono text-xs" />
            </div>
            <div>
              <FieldLabel
                label="Webhook 签名密钥"
                tip="用于验证 Stripe 推送的支付成功事件，必填。在 Stripe Webhook 详情页或 stripe listen 输出中获取。"
              />
              <input v-model="form.testWebhookSecret" type="password" placeholder="whsec_..." class="input-base font-mono text-xs" />
            </div>
          </div>

          <div class="space-y-3.5 min-w-0">
            <div class="text-sm font-semibold">生产环境 (Live)</div>
            <div>
              <FieldLabel label="Publishable Key" />
              <input v-model="form.livePublishableKey" type="text" placeholder="pk_live_..." class="input-base font-mono text-xs" />
            </div>
            <div>
              <FieldLabel
                label="API 密钥 (推荐受限密钥 rk_)"
                tip="生产环境强烈建议使用最小权限的受限密钥 (rk_live_...)。"
              />
              <input v-model="form.liveSecretKey" type="password" placeholder="rk_live_... 或 sk_live_..." class="input-base font-mono text-xs" />
            </div>
            <div>
              <FieldLabel label="Webhook 签名密钥" />
              <input v-model="form.liveWebhookSecret" type="password" placeholder="whsec_..." class="input-base font-mono text-xs" />
            </div>
          </div>
        </div>
      </TabsContent>

      <TabsContent value="currency" class="card-surface p-4 sm:p-5 space-y-5">
        <div class="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div class="min-w-0">
            <FieldLabel
              label="易支付来单币种"
              tip="下游易支付商城传过来的 money 字段默认代表什么币种，通常国内发卡/商城为 CNY。"
            />
            <UiSelect v-model="form.inputCurrency" :options="currencyOptions" />
          </div>
          <div class="min-w-0">
            <FieldLabel
              label="Stripe 交易币种"
              tip="提交给 Stripe 结算的基准货币。若开启了动态货币，该币种同时作为换算基准。"
            />
            <UiSelect v-model="form.settlementCurrency" :options="currencyOptions" />
          </div>
        </div>

        <div class="grid grid-cols-1 md:grid-cols-3 gap-4 pt-2 border-t border-zinc-100 dark:border-zinc-800">
          <div class="min-w-0">
            <FieldLabel label="汇率换算方式" />
            <UiSelect v-model="form.exchangeRateMode" :options="rateModeOptions" />
          </div>
          <div class="min-w-0">
            <FieldLabel
              label="固定 / 兜底汇率"
              :tip="`1 ${form.inputCurrency.toUpperCase()} 兑换多少 ${form.settlementCurrency.toUpperCase()}。自动汇率拉取失败时也会回退到此汇率。`"
            />
            <input v-model.number="form.fixedExchangeRate" type="number" step="0.0001" min="0.0001" class="input-base tabular-nums" />
          </div>
          <div class="min-w-0">
            <FieldLabel label="汇率上浮 (%)" tip="在基础汇率上额外上浮的比例，用于覆盖汇损，填 0 表示不上浮。" />
            <input v-model.number="form.rateMarkupPercent" type="number" step="0.1" min="0" max="50" class="input-base tabular-nums" />
          </div>
        </div>

        <div v-if="liveRateInfo" class="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5 rounded-lg bg-zinc-50 dark:bg-zinc-950 text-xs">
          <span class="tabular-nums break-words">
            当前生效汇率：1 {{ form.inputCurrency.toUpperCase() }} = {{ liveRateInfo.rate }} {{ form.settlementCurrency.toUpperCase() }}
            <span class="text-zinc-400 ml-1">({{ liveRateInfo.source }})</span>
          </span>
          <button type="button" class="btn-ghost h-7 text-xs shrink-0" @click="fetchRate(true)">
            <span class="i-lucide-refresh-cw text-3" />
            <span>刷新汇率</span>
          </button>
        </div>

        <div class="flex items-center justify-between gap-3 pt-3 border-t border-zinc-100 dark:border-zinc-800">
          <FieldLabel
            label="开启 Stripe 动态货币 (Adaptive Pricing)"
            tip="开启后收银台会自动显示币种选择器，买家可按本地货币支付，结算仍自动回到你的 Stripe 结算币种。需同时在 Stripe 后台开启 Adaptive Pricing。"
            class="mb-0! min-w-0"
          />
          <UiSwitch v-model="form.adaptivePricingEnabled" />
        </div>
      </TabsContent>

      <TabsContent value="methods" class="space-y-5">
        <div class="card-surface p-4 sm:p-5 space-y-4">
          <div class="flex flex-wrap items-center justify-between gap-2">
            <FieldLabel
              label="Stripe 支付方式配置 (PMC)"
              tip="Stripe 官方推荐通过 Payment Method Configuration 动态控制可用支付方式。留空则使用你在 Stripe 后台设置的默认配置。"
              class="mb-0!"
            />
            <button type="button" class="btn-secondary h-8 text-xs shrink-0" :disabled="loadingPmcs" @click="fetchPmcs">
              <span :class="loadingPmcs ? 'i-lucide-loader-2 animate-spin' : 'i-lucide-download'" />
              <span>从 Stripe 拉取</span>
            </button>
          </div>

          <div>
            <input
              v-model="form.defaultPmcId"
              type="text"
              placeholder="留空使用默认配置，或填入 pmc_..."
              class="input-base w-full sm:max-w-md font-mono text-xs"
            />
          </div>

          <div v-if="pmcs.length > 0" class="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <button
              v-for="p in pmcs"
              :key="p.id"
              type="button"
              class="text-left p-3 rounded-xl border transition cursor-pointer bg-white dark:bg-zinc-950 min-w-0"
              :class="
                form.defaultPmcId === p.id
                  ? 'border-zinc-900 dark:border-zinc-100'
                  : 'border-zinc-200 dark:border-zinc-800 hover:border-zinc-400'
              "
              @click="form.defaultPmcId = form.defaultPmcId === p.id ? null : p.id"
            >
              <div class="flex flex-wrap items-center justify-between gap-1 text-sm font-medium">
                <span class="truncate">{{ p.name }}</span>
                <span class="font-mono text-[11px] text-zinc-400 break-all">{{ p.id }}</span>
              </div>
              <div class="text-xs text-zinc-500 mt-1 truncate">
                已启用：{{ p.enabledMethods.join(', ') || '默认' }}
              </div>
            </button>
          </div>

          <div class="pt-4 border-t border-zinc-100 dark:border-zinc-800 space-y-3">
            <FieldLabel
              label="逐项启用 / 屏蔽支付方式"
              tip="关闭某一项会通过 Stripe 的 excluded_payment_method_types 在本次结账中屏蔽它。实际能否展示仍以你在 Stripe 后台已激活为准。"
            />
            <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
              <div
                v-for="m in excludableMethods"
                :key="m.key"
                class="flex items-center justify-between gap-2 px-3 py-2 rounded-lg border border-zinc-200/80 dark:border-zinc-800 min-w-0"
              >
                <div class="flex items-center gap-2 text-sm min-w-0">
                  <span :class="[m.icon, 'text-zinc-500 shrink-0']" />
                  <span class="truncate">{{ m.label }}</span>
                </div>
                <UiSwitch :model-value="isMethodEnabled(m.key)" @update:model-value="(v) => toggleMethodEnabled(m.key, v)" />
              </div>
            </div>
          </div>
        </div>

        <div class="card-surface overflow-hidden">
          <div class="flex flex-wrap items-center justify-between gap-2 px-4 sm:px-5 py-3.5 border-b border-zinc-100 dark:border-zinc-800">
            <FieldLabel
              label="易支付通道映射"
              tip="将易支付参数 type（如 alipay、wxpay、card）映射到对应的 Stripe 支付方式；收银台会自动优先展示对应方式，并可单独指定该方式的 PMC。"
              class="mb-0!"
            />
            <button type="button" class="btn-secondary h-8 text-xs shrink-0" @click="openCreateChannel">
              <span class="i-lucide-plus" />
              <span>新增映射</span>
            </button>
          </div>

          <!-- Mobile card list -->
          <div class="md:hidden divide-y divide-zinc-100 dark:divide-zinc-800">
            <div v-if="channels.length === 0" class="px-4 py-8 text-center text-sm text-zinc-400">暂无通道映射</div>
            <div v-for="ch in channels" :key="ch.id" class="p-4 space-y-2">
              <div class="flex items-start justify-between gap-3">
                <div class="min-w-0">
                  <div class="font-medium text-sm">{{ ch.displayName }}</div>
                  <div class="text-xs font-mono text-zinc-400 mt-0.5 break-all">
                    {{ ch.epayType }} → {{ ch.stripePaymentMethodKey }}
                  </div>
                </div>
                <span
                  class="px-2 py-0.5 rounded-full text-[11px] font-medium shrink-0"
                  :class="
                    ch.enabled
                      ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950/70 dark:text-emerald-300'
                      : 'bg-zinc-100 text-zinc-500 dark:bg-zinc-800 dark:text-zinc-400'
                  "
                >
                  {{ ch.enabled ? '启用' : '关闭' }}
                </span>
              </div>
              <div class="flex justify-end gap-1.5 pt-1">
                <button type="button" class="btn-secondary h-7 px-2.5 text-xs" @click="openEditChannel(ch)">编辑</button>
                <button
                  type="button"
                  class="btn-ghost h-7 px-2 text-xs text-red-600 dark:text-red-400 hover:text-red-700 dark:hover:text-red-300 hover:bg-red-50 dark:hover:bg-red-950/40"
                  @click="deleteChannel(ch.id)"
                >
                  删除
                </button>
              </div>
            </div>
          </div>

          <!-- Desktop table -->
          <div class="hidden md:block overflow-x-auto">
            <table class="w-full text-sm text-left">
              <thead class="text-xs text-zinc-500 border-b border-zinc-100 dark:border-zinc-800">
                <tr>
                  <th class="px-4 py-2.5 font-medium">易支付 type</th>
                  <th class="px-4 py-2.5 font-medium">显示名称</th>
                  <th class="px-4 py-2.5 font-medium">Stripe 方式</th>
                  <th class="px-4 py-2.5 font-medium">状态</th>
                  <th class="px-4 py-2.5 font-medium text-right">操作</th>
                </tr>
              </thead>
              <tbody class="divide-y divide-zinc-100 dark:divide-zinc-800">
                <tr v-for="ch in channels" :key="ch.id">
                  <td class="px-4 py-2.5 font-mono text-xs">{{ ch.epayType }}</td>
                  <td class="px-4 py-2.5">{{ ch.displayName }}</td>
                  <td class="px-4 py-2.5 font-mono text-xs text-zinc-500">{{ ch.stripePaymentMethodKey }}</td>
                  <td class="px-4 py-2.5 text-xs">{{ ch.enabled ? '启用' : '关闭' }}</td>
                  <td class="px-4 py-2.5 text-right space-x-1 whitespace-nowrap">
                    <button type="button" class="btn-ghost text-xs" @click="openEditChannel(ch)">编辑</button>
                    <button
                      type="button"
                      class="btn-ghost text-xs text-red-600 dark:text-red-400 hover:text-red-700 dark:hover:text-red-300 hover:bg-red-50 dark:hover:bg-red-950/40"
                      @click="deleteChannel(ch.id)"
                    >
                      删除
                    </button>
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        </div>
      </TabsContent>

      <TabsContent value="checkout" class="card-surface p-4 sm:p-5 space-y-4">
        <div class="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div class="min-w-0">
            <FieldLabel
              label="Elements 外观主题"
              tip="用于浅色模式下的表单风格；当买家使用深色模式时，收银台与 Stripe 表单会自动切换为匹配的深色外观，避免黑白撞色。"
            />
            <UiSelect v-model="form.appearanceTheme" :options="themeOptions" />
          </div>
          <div class="min-w-0">
            <FieldLabel label="主色调" />
            <div class="flex items-center gap-2">
              <input v-model="form.accentColor" type="color" class="h-9 w-11 shrink-0 rounded border border-zinc-200 dark:border-zinc-800 cursor-pointer" />
              <input v-model="form.accentColor" type="text" class="input-base flex-1 min-w-0 font-mono text-xs" />
            </div>
          </div>
          <div class="min-w-0">
            <FieldLabel label="账单地址采集" />
            <UiSelect v-model="form.billingAddressCollection" :options="billingOptions" />
          </div>
          <div class="min-w-0">
            <FieldLabel label="对账单后缀" tip="买家信用卡账单上显示的简短英文备注（最多 22 位字母数字）。" />
            <input v-model="form.statementDescriptorSuffix" type="text" maxlength="22" placeholder="可选" class="input-base" />
          </div>
        </div>

        <div class="space-y-3 pt-3 border-t border-zinc-100 dark:border-zinc-800">
          <div class="flex items-center justify-between gap-3">
            <FieldLabel
              label="显示快捷钱包按钮 (Express Checkout)"
              tip="在支付表单上方直接展示 Apple Pay、Google Pay、Link 一键支付按钮。"
              class="mb-0! min-w-0"
            />
            <UiSwitch v-model="form.expressCheckoutEnabled" />
          </div>
          <div class="flex items-center justify-between gap-3">
            <FieldLabel
              label="启用 Stripe 自动算税 (Stripe Tax)"
              tip="开启前请确保已在 Stripe Dashboard 的 Tax Registrations 中完成对应地区税务注册，否则不会计税。"
              class="mb-0! min-w-0"
            />
            <UiSwitch v-model="form.automaticTaxEnabled" />
          </div>
          <UiInfoBox v-if="form.automaticTaxEnabled" tone="warn">
            请确认你的 Stripe 账户已启用 Stripe Tax 并配置了有效税务注册，否则不会向买家计税。
          </UiInfoBox>
        </div>
      </TabsContent>

      <TabsContent value="radar" class="space-y-5">
        <div class="card-surface p-4 sm:p-5 space-y-4">
          <div class="text-sm font-semibold">1. 高级欺诈检测（Stripe.js / hCaptcha）</div>
          <UiInfoBox tone="info">
            本网关采用 Stripe 官方推荐的 Checkout Sessions + Elements 架构，开启后将在收银台与入口页自动加载 Stripe.js 采集设备指纹、交互行为与内置 hCaptcha 风控信号（已位于 Stripe 风险因子最高完整度层级，无需再单独调用 Radar Sessions API）。
          </UiInfoBox>
          <div class="flex items-center justify-between gap-3 pt-1">
            <FieldLabel
              label="启用 Stripe.js 高级欺诈检测信号 (advancedFraudSignals)"
              tip="开启后允许 Stripe.js 与 m.stripe.com / m.stripe.network / hCaptcha 通信以大幅提升卡测试与盗刷识别率。"
              class="mb-0! min-w-0"
            />
            <UiSwitch v-model="form.advancedFraudSignalsEnabled" />
          </div>
          <div class="flex items-center justify-between gap-3">
            <FieldLabel
              label="收银台底部展示防欺诈隐私说明"
              tip="按 Stripe 合规建议向买家告知设备防欺诈信号采集并附带 Stripe 隐私政策链接。"
              class="mb-0! min-w-0"
            />
            <UiSwitch v-model="form.showFraudPrivacyNotice" />
          </div>
        </div>

        <div class="card-surface p-4 sm:p-5 space-y-4">
          <div class="text-sm font-semibold">2. 客户风险因子采集</div>
          <div class="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div class="min-w-0">
              <FieldLabel
                label="Stripe Customer 创建策略"
                tip="开启「始终创建」后 Radar 可关联同一客户的跨订单与跨支付方式历史行为；请先确保受限密钥 (rk_) 具备 Customers: Write 权限。"
              />
              <UiSelect v-model="form.customerCreation" :options="customerCreationOptions" />
            </div>
            <div class="min-w-0">
              <FieldLabel
                label="账单地址采集 (AVS)"
                tip="设为强制收集时，收银台会自动挂载 BillingAddress Element 采集完整账单地址用于 AVS 核验。"
              />
              <UiSelect v-model="form.billingAddressCollection" :options="billingOptions" />
            </div>
          </div>
          <UiInfoBox v-if="form.customerCreation === 'always'" tone="warn">
            若使用受限密钥 (rk_)，请确保已授予 <span class="font-mono">Customers: Write</span> 权限，否则创建结账会话会失败。
          </UiInfoBox>
          <div class="space-y-3 pt-2 border-t border-zinc-100 dark:border-zinc-800">
            <div class="flex items-center justify-between gap-3">
              <FieldLabel
                label="采集买家姓名 (Name Collection)"
                tip="在收银台要求填写个人姓名并传给 Checkout Session，提升 Radar 身份特征匹配率。"
                class="mb-0! min-w-0"
              />
              <UiSwitch v-model="form.nameCollectionEnabled" />
            </div>
            <div class="flex items-center justify-between gap-3">
              <FieldLabel
                label="采集买家联系电话 (Phone Collection)"
                tip="在收银台要求填写手机号并传给 Checkout Session，增强争议证据与风控模型输入。"
                class="mb-0! min-w-0"
              />
              <UiSwitch v-model="form.phoneNumberCollectionEnabled" />
            </div>
          </div>
        </div>

        <div class="card-surface p-4 sm:p-5 space-y-4">
          <div class="text-sm font-semibold">3. 银行卡 3D Secure 与高风险卡种限制</div>
          <div class="max-w-lg">
            <FieldLabel
              label="3D Secure (3DS) 验证策略"
              tip="推荐保留「自动」，由 Stripe SCA 引擎结合 Radar 风险分动态触发；高拒付风险场景可切换为 any 或 challenge。"
            />
            <UiSelect v-model="form.cardRequestThreeDSecure" :options="threeDsOptions" />
          </div>
          <div class="pt-2 border-t border-zinc-100 dark:border-zinc-800 space-y-2.5">
            <FieldLabel
              label="按银行卡资金类型屏蔽"
              tip="通过 payment_method_options.card.restrictions 实时拦截特定卡种（不影响 Link 钱包）。"
            />
            <div class="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
              <div
                v-for="item in fundingBlockOptions"
                :key="item.key"
                class="flex items-center justify-between gap-2 px-3 py-2.5 rounded-lg border border-zinc-200/80 dark:border-zinc-800 min-w-0"
              >
                <div class="min-w-0">
                  <div class="text-xs font-medium truncate">{{ item.label }}</div>
                  <div class="text-[11px] text-zinc-400 truncate">{{ item.desc }}</div>
                </div>
                <UiSwitch
                  :model-value="isFundingBlocked(item.key)"
                  @update:model-value="(v) => toggleFundingBlocked(item.key, v)"
                />
              </div>
            </div>
          </div>
          <div class="pt-2 border-t border-zinc-100 dark:border-zinc-800 space-y-2.5">
            <FieldLabel label="按卡组织屏蔽" />
            <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
              <div
                v-for="item in brandBlockOptions"
                :key="item.key"
                class="flex items-center justify-between gap-2 px-3 py-2 rounded-lg border border-zinc-200/80 dark:border-zinc-800 min-w-0"
              >
                <span class="text-xs font-medium truncate">{{ item.label }}</span>
                <UiSwitch
                  :model-value="isBrandBlocked(item.key)"
                  @update:model-value="(v) => toggleBrandBlocked(item.key, v)"
                />
              </div>
            </div>
          </div>
        </div>

        <div class="card-surface p-4 sm:p-5 space-y-3.5">
          <div class="text-sm font-semibold">4. 审核与早期欺诈预警 (EFW) 自动化</div>
          <div class="flex items-center justify-between gap-3">
            <FieldLabel
              label="Radar 人工审核期间暂缓下发商户回调"
              tip="开启后，若支付触发 Stripe Radar Review（人工审核），网关将先标记为「风控暂缓」，待你在 Stripe Dashboard 或本后台批准放行后再向商户发货回调。"
              class="mb-0! min-w-0"
            />
            <UiSwitch v-model="form.holdNotifyOnRadarReview" />
          </div>
          <UiInfoBox v-if="form.holdNotifyOnRadarReview" tone="warn">
            请务必在 Stripe Webhook 订阅 <span class="font-mono">review.opened</span> 与 <span class="font-mono">review.closed</span> 事件，并在受限密钥中授予 <span class="font-mono">Reviews: Write</span> 与 <span class="font-mono">Charges: Read</span>，以便审核通过后自动放行发货。
          </UiInfoBox>
          <div class="flex items-center justify-between gap-3 pt-2 border-t border-zinc-100 dark:border-zinc-800">
            <FieldLabel
              label="收到早期欺诈预警 (EFW) 时自动欺诈退款"
              tip="开启后，收到 actionable=true 的 radar.early_fraud_warning.created 事件时，自动以 fraudulent 原因发起全额原路退款，尽量避免演变为正式拒付 (Chargeback) 与罚金。"
              class="mb-0! min-w-0"
            />
            <UiSwitch v-model="form.autoRefundOnEarlyFraudWarning" />
          </div>
          <UiInfoBox v-if="form.autoRefundOnEarlyFraudWarning" tone="warn">
            请确保在 Stripe Webhook 中订阅 <span class="font-mono">radar.early_fraud_warning.created</span>；开启后将自动向高危预警订单全额退款（含买家手续费）。
          </UiInfoBox>
        </div>
      </TabsContent>
    </TabsRoot>

    <UiDialog v-model:open="channelDialogOpen" :title="editingChannelId ? '编辑通道映射' : '新增通道映射'">
      <form class="space-y-4" @submit.prevent="saveChannel">
        <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div class="min-w-0">
            <FieldLabel label="易支付 type" required />
            <input v-model="channelForm.epayType" type="text" required placeholder="例如 alipay" class="input-base font-mono" />
          </div>
          <div class="min-w-0">
            <FieldLabel label="收银台显示名称" required />
            <input v-model="channelForm.displayName" type="text" required placeholder="例如 支付宝" class="input-base" />
          </div>
        </div>
        <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div class="min-w-0">
            <FieldLabel label="对应 Stripe 方式" />
            <UiSelect v-model="channelForm.stripePaymentMethodKey" :options="stripeMethodOptions" />
          </div>
          <div class="min-w-0">
            <FieldLabel label="排序" />
            <input v-model.number="channelForm.sortOrder" type="number" class="input-base" />
          </div>
        </div>
        <div>
          <FieldLabel label="专属 PMC ID" tip="可选，留空则沿用全局默认 PMC。" />
          <input v-model="channelForm.stripePmcId" type="text" placeholder="可选 pmc_..." class="input-base font-mono text-xs" />
        </div>
        <div class="flex items-center justify-between gap-3">
          <span class="text-sm">启用</span>
          <UiSwitch v-model="channelForm.enabled" />
        </div>
        <div class="flex justify-end gap-2 pt-2">
          <button type="button" class="btn-secondary" @click="channelDialogOpen = false">取消</button>
          <button type="submit" class="btn-primary">保存</button>
        </div>
      </form>
    </UiDialog>

    <UiDialog v-model:open="guideDialogOpen" title="Stripe 密钥与 Webhook 配置清单" max-width-class="max-w-xl">
      <div class="space-y-4 text-sm">
        <div class="space-y-1.5">
          <div class="font-semibold">1. 受限密钥 (rk_) 权限</div>
          <div class="text-xs text-zinc-600 dark:text-zinc-300 space-y-1 font-mono bg-zinc-50 dark:bg-zinc-950 p-3 rounded-lg border border-zinc-200/70 dark:border-zinc-800 overflow-x-auto">
            <div class="whitespace-nowrap">Checkout Sessions ............... Write</div>
            <div class="whitespace-nowrap">PaymentIntents .................. Read</div>
            <div class="whitespace-nowrap">Payment Method Configurations ... Read</div>
            <div class="whitespace-nowrap">Charges (含 Refunds/Radar) ...... Write (含 Read 可读取 Radar 评分)</div>
            <div class="whitespace-nowrap">Customers (始终创建客户时) ...... Write (可选)</div>
            <div class="whitespace-nowrap">Reviews (后台审核放行时) ........ Write (可选)</div>
            <div class="whitespace-nowrap">Balance (可选) .................. Read</div>
          </div>
        </div>

        <div class="space-y-1.5">
          <div class="font-semibold">2. Webhook 地址与订阅事件</div>
          <div class="flex gap-1.5">
            <input readonly :value="webhookUrl" class="input-base flex-1 min-w-0 font-mono text-xs" />
            <button type="button" class="btn-secondary px-2.5 shrink-0" aria-label="复制 Webhook 地址" @click="copyWebhookUrl">
              <span class="i-lucide-copy text-3.5" />
            </button>
          </div>
          <div class="text-xs text-zinc-500 dark:text-zinc-400">必选核心事件（5 个）：</div>
          <div class="text-xs text-zinc-600 dark:text-zinc-300 space-y-1 font-mono bg-zinc-50 dark:bg-zinc-950 p-3 rounded-lg border border-zinc-200/70 dark:border-zinc-800 break-all">
            <div>checkout.session.completed</div>
            <div>checkout.session.async_payment_succeeded</div>
            <div>checkout.session.async_payment_failed</div>
            <div>checkout.session.expired</div>
            <div>charge.refunded</div>
          </div>
          <div class="text-xs text-zinc-500 dark:text-zinc-400 pt-1">推荐 Radar 风控与争议事件（8 个）：</div>
          <div class="text-xs text-zinc-600 dark:text-zinc-300 space-y-1 font-mono bg-zinc-50 dark:bg-zinc-950 p-3 rounded-lg border border-zinc-200/70 dark:border-zinc-800 break-all">
            <div>payment_intent.payment_failed</div>
            <div>review.opened</div>
            <div>review.closed</div>
            <div>radar.early_fraud_warning.created</div>
            <div>radar.early_fraud_warning.updated</div>
            <div>charge.dispute.created</div>
            <div>charge.dispute.updated</div>
            <div>charge.dispute.closed</div>
          </div>
        </div>

        <div class="space-y-1.5">
          <div class="font-semibold">3. 本地无公网调试命令</div>
          <div class="text-xs font-mono bg-zinc-50 dark:bg-zinc-950 p-3 rounded-lg border border-zinc-200/70 dark:border-zinc-800 select-all break-all">
            stripe listen --forward-to http://localhost:3000/api/webhooks/stripe
          </div>
        </div>
      </div>
    </UiDialog>
  </div>
</template>
