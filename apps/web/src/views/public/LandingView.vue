<script setup lang="ts">
import { computed, onMounted, ref, watch, watchEffect } from 'vue';
import BrandMark from '../../components/ui/BrandMark.vue';
import { useSiteBranding } from '../../composables/useSiteBranding';
import { useTheme } from '../../composables/useTheme';
import NotFoundView from './NotFoundView.vue';

const { isDark, toggleTheme } = useTheme();
const { branding, brandingLoaded } = useSiteBranding();

const siteName = computed(() => branding.value.siteName || 'Stripe Epay Gateway');
const currentYear = new Date().getFullYear();

type GatewayStatus = 'checking' | 'online' | 'degraded';
const gatewayStatus = ref<GatewayStatus>('checking');
const redirecting = ref(false);

const highlights = [
  {
    icon: 'i-lucide-shield-check',
    title: '端到端加密传输',
    desc: '全程采用 TLS 安全通道通信与签名校验，确保每笔订单数据完整可信。',
  },
  {
    icon: 'i-lucide-credit-card',
    title: '合规支付结算',
    desc: '依托国际合规支付基础设施处理收单，支持多币种结算与常见支付方式。',
  },
  {
    icon: 'i-lucide-zap',
    title: '实时状态同步',
    desc: '支付完成后自动回传确认结果至合作商户，保障订单状态及时更新。',
  },
];

watchEffect(() => {
  if (
    brandingLoaded.value &&
    branding.value.rootPageMode === 'redirect' &&
    branding.value.rootRedirectUrl.trim() &&
    typeof window !== 'undefined'
  ) {
    redirecting.value = true;
    window.location.replace(branding.value.rootRedirectUrl.trim());
  }
});

let healthCheckStarted = false;
let mounted = false;

async function checkGatewayHealth() {
  if (healthCheckStarted) return;
  healthCheckStarted = true;
  try {
    const res = await fetch('/healthz', { cache: 'no-store' });
    if (res.ok) {
      const data = (await res.json().catch(() => ({}))) as { ok?: boolean };
      gatewayStatus.value = data.ok ? 'online' : 'degraded';
    } else {
      gatewayStatus.value = 'degraded';
    }
  } catch {
    gatewayStatus.value = 'degraded';
  }
}

watch(
  () => branding.value.rootPageMode,
  (mode) => {
    if (mounted && mode === 'landing') {
      void checkGatewayHealth();
    }
  },
);

onMounted(() => {
  mounted = true;
  if (branding.value.rootPageMode === 'landing') {
    void checkGatewayHealth();
  }
});
</script>

<template>
  <NotFoundView v-if="branding.rootPageMode === 'not_found'" :show-home-link="false" />

  <div
    v-else-if="branding.rootPageMode === 'redirect' || redirecting"
    class="min-h-screen bg-zinc-50 dark:bg-zinc-950 text-zinc-900 dark:text-zinc-100 grid place-items-center p-4"
  >
    <div class="flex items-center gap-2.5 text-sm text-zinc-500 dark:text-zinc-400">
      <span class="i-lucide-loader-2 animate-spin text-4" />
      <span>正在跳转...</span>
    </div>
  </div>

  <div v-else class="min-h-screen bg-zinc-50 dark:bg-zinc-950 text-zinc-900 dark:text-zinc-100 flex flex-col">
    <header class="w-full max-w-4xl mx-auto px-5 h-16 flex items-center justify-between gap-3">
      <div class="flex items-center gap-2.5 min-w-0">
        <BrandMark size="sm" />
        <span class="font-semibold text-sm tracking-tight truncate">{{ siteName }}</span>
      </div>
      <button
        type="button"
        class="btn-ghost h-8 px-2.5 text-xs shrink-0"
        :aria-label="isDark ? '切换到浅色模式' : '切换到深色模式'"
        @click="toggleTheme"
      >
        <span :class="isDark ? 'i-lucide-sun text-3.5' : 'i-lucide-moon text-3.5'" />
        <span>{{ isDark ? '浅色' : '深色' }}</span>
      </button>
    </header>

    <main class="flex-1 flex items-center justify-center px-5 py-8 sm:py-12">
      <div class="w-full max-w-4xl space-y-6">
        <section class="card-surface p-6 sm:p-10">
          <div class="flex flex-wrap items-center gap-2 mb-5">
            <span
              class="inline-flex items-center gap-2 px-2.5 py-1 rounded-full text-xs font-medium border"
              :class="
                gatewayStatus === 'online'
                  ? 'border-emerald-200/90 dark:border-emerald-900/70 bg-emerald-50/80 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300'
                  : gatewayStatus === 'degraded'
                    ? 'border-amber-200/90 dark:border-amber-900/70 bg-amber-50/80 dark:bg-amber-950/40 text-amber-700 dark:text-amber-300'
                    : 'border-zinc-200 dark:border-zinc-800 bg-zinc-100/80 dark:bg-zinc-800/50 text-zinc-600 dark:text-zinc-400'
              "
            >
              <span
                class="w-1.5 h-1.5 rounded-full"
                :class="
                  gatewayStatus === 'online'
                    ? 'bg-emerald-500'
                    : gatewayStatus === 'degraded'
                      ? 'bg-amber-500'
                      : 'bg-zinc-400 animate-pulse'
                "
              />
              <span>
                {{
                  gatewayStatus === 'online'
                    ? '支付通道运行正常'
                    : gatewayStatus === 'degraded'
                      ? '网关状态检测异常'
                      : '正在检测通道状态'
                }}
              </span>
            </span>
          </div>

          <div class="max-w-2xl">
            <h1 class="text-2xl sm:text-3xl font-semibold tracking-tight text-zinc-900 dark:text-zinc-50">
              {{ siteName }}
            </h1>
            <p class="mt-3 text-sm sm:text-base leading-relaxed text-zinc-600 dark:text-zinc-400">
              本站点为合作商户提供安全、稳定的在线支付结算通道。请通过商户订单页面发起支付请求，系统将自动为您引导至专属收银台完成付款。
            </p>
          </div>

          <div class="mt-8 grid grid-cols-1 md:grid-cols-3 gap-4">
            <div
              v-for="item in highlights"
              :key="item.title"
              class="rounded-xl border border-zinc-200/80 dark:border-zinc-800/90 bg-zinc-50/70 dark:bg-zinc-950/60 p-4 space-y-2"
            >
              <div
                class="w-8 h-8 rounded-lg bg-white dark:bg-zinc-900 border border-zinc-200/90 dark:border-zinc-800 grid place-items-center text-zinc-700 dark:text-zinc-300"
              >
                <span :class="[item.icon, 'text-4']" />
              </div>
              <h2 class="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                {{ item.title }}
              </h2>
              <p class="text-xs leading-relaxed text-zinc-500 dark:text-zinc-400">
                {{ item.desc }}
              </p>
            </div>
          </div>

          <div
            class="mt-6 rounded-xl border border-zinc-200/80 dark:border-zinc-800 bg-zinc-50/60 dark:bg-zinc-950/50 px-4 py-3 flex items-start gap-2.5 text-xs leading-relaxed text-zinc-500 dark:text-zinc-400"
          >
            <span class="i-lucide-info text-4 shrink-0 mt-0.5 text-zinc-400 dark:text-zinc-500" />
            <span>
              本页面仅用于支付网关服务说明，不提供直接下单入口。如果您正在付款，请返回原下单商户重新进入收银台或通过商户订单链接访问。
            </span>
          </div>
        </section>
      </div>
    </main>

    <footer class="w-full max-w-4xl mx-auto px-5 py-6 text-center text-xs text-zinc-400 dark:text-zinc-500">
      <span>© {{ currentYear }} {{ siteName }} · Online Payment Gateway</span>
    </footer>
  </div>
</template>
