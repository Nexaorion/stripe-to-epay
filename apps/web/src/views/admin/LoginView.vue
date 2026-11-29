<script setup lang="ts">
import { startAuthentication, type PublicKeyCredentialRequestOptionsJSON } from '@simplewebauthn/browser';
import { PinInputInput, PinInputRoot } from 'reka-ui';
import { computed, nextTick, onMounted, ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { api } from '../../api/client';
import BrandMark from '../../components/ui/BrandMark.vue';
import { useSiteBranding } from '../../composables/useSiteBranding';
import { useTheme } from '../../composables/useTheme';
import { adminBasePath, setAuthState } from '../../router';

const route = useRoute();
const router = useRouter();
const { isDark, toggleTheme } = useTheme();
const { branding } = useSiteBranding();

const siteName = computed(() => branding.value.siteName || 'Stripe Epay Gateway');
const hasPasskeys = ref(false);
const digits = ref<string[]>([]);
const loading = ref(false);
const passkeyLoading = ref(false);
const errorMsg = ref('');
const shaking = ref(false);
const pinContainer = ref<HTMLElement | null>(null);

const codeLength = computed(() => digits.value.filter(Boolean).length);
const isComplete = computed(() => codeLength.value === 6);

function focusFirstPin() {
  void nextTick(() => {
    const first = pinContainer.value?.querySelector('input');
    first?.focus();
  });
}

function clearCode() {
  digits.value = [];
  errorMsg.value = '';
  focusFirstPin();
}

function triggerShake() {
  shaking.value = false;
  void nextTick(() => {
    shaking.value = true;
    setTimeout(() => {
      shaking.value = false;
    }, 380);
  });
}

function redirectAfterLogin() {
  setAuthState(true);
  const rawRedirect = typeof route.query.redirect === 'string' ? route.query.redirect : '';
  const base = adminBasePath.value;
  const isSafeAdminRedirect =
    Boolean(base) &&
    (rawRedirect === base ||
      rawRedirect.startsWith(`${base}/`) ||
      rawRedirect.startsWith(`${base}?`));

  if (isSafeAdminRedirect) {
    void router.replace(rawRedirect);
  } else {
    void router.replace({ name: 'admin-dashboard' });
  }
}

async function submitTotp(value?: string[]) {
  const code = (value ?? digits.value).join('');
  if (code.length !== 6 || loading.value) return;

  loading.value = true;
  errorMsg.value = '';
  try {
    await api.post('/api/admin/auth/totp', { code });
    redirectAfterLogin();
  } catch (err) {
    errorMsg.value = err instanceof Error ? err.message : '验证码错误，请重试';
    digits.value = [];
    triggerShake();
    focusFirstPin();
  } finally {
    loading.value = false;
  }
}

async function loginWithPasskey() {
  if (passkeyLoading.value) return;
  passkeyLoading.value = true;
  errorMsg.value = '';
  try {
    const { challengeId, options } = await api.post<{
      challengeId: string;
      options: PublicKeyCredentialRequestOptionsJSON;
    }>('/api/admin/auth/passkey/login/options');

    const assertion = await startAuthentication({ optionsJSON: options });
    await api.post('/api/admin/auth/passkey/login/verify', { challengeId, response: assertion });
    redirectAfterLogin();
  } catch (err) {
    errorMsg.value = err instanceof Error ? err.message : 'Passkey 登录失败';
  } finally {
    passkeyLoading.value = false;
  }
}

onMounted(async () => {
  try {
    const res = await api.get<{ siteName: string; hasPasskeys: boolean }>('/api/admin/auth/status');
    if (res.siteName) {
      branding.value.siteName = res.siteName;
    }
    hasPasskeys.value = res.hasPasskeys;
  } catch {
    // Keep defaults.
  }
  if (!hasPasskeys.value) {
    focusFirstPin();
  }
});
</script>

<template>
  <div class="min-h-screen bg-zinc-50 dark:bg-zinc-950 text-zinc-900 dark:text-zinc-100 flex flex-col">
    <header class="w-full max-w-5xl mx-auto px-5 h-14 flex items-center justify-end">
      <button
        type="button"
        class="btn-ghost h-8 px-2.5 text-xs"
        :aria-label="isDark ? '切换到浅色模式' : '切换到深色模式'"
        @click="toggleTheme"
      >
        <span :class="isDark ? 'i-lucide-sun text-3.5' : 'i-lucide-moon text-3.5'" />
        <span>{{ isDark ? '浅色' : '深色' }}</span>
      </button>
    </header>

    <main class="flex-1 flex items-center justify-center px-4 pb-12 pt-2">
      <div class="w-full max-w-[396px]">
        <div class="card-surface p-5 sm:p-8">
          <div class="flex items-center gap-3 pb-6 mb-6 border-b border-zinc-100 dark:border-zinc-800/90">
            <BrandMark size="lg" />
            <div class="min-w-0">
              <div class="text-sm font-semibold tracking-tight text-zinc-900 dark:text-zinc-100 truncate">
                {{ siteName }}
              </div>
              <div class="text-xs text-zinc-500 dark:text-zinc-400">
                支付网关管理控制台
              </div>
            </div>
          </div>

          <div class="mb-6">
            <h1 class="text-lg font-semibold tracking-tight text-zinc-900 dark:text-zinc-50">
              管理员身份验证
            </h1>
            <p class="mt-1 text-xs leading-relaxed text-zinc-500 dark:text-zinc-400">
              {{
                hasPasskeys
                  ? '使用已绑定的通行密钥快速登录，或输入验证器中的 6 位动态码。'
                  : '打开你的身份验证器应用，输入当前 6 位动态验证码继续。'
              }}
            </p>
          </div>

          <div v-if="hasPasskeys" class="mb-6">
            <button
              type="button"
              class="btn-primary w-full h-10"
              :disabled="passkeyLoading"
              @click="loginWithPasskey"
            >
              <span :class="passkeyLoading ? 'i-lucide-loader-2 animate-spin text-4' : 'i-lucide-fingerprint text-4'" />
              <span>{{ passkeyLoading ? '正在验证通行密钥...' : '使用 Passkey 登录' }}</span>
            </button>

            <div class="relative my-6 flex items-center">
              <div class="flex-1 border-t border-zinc-200 dark:border-zinc-800" />
              <span class="px-3 text-xs text-zinc-400 dark:text-zinc-500">或输入动态验证码</span>
              <div class="flex-1 border-t border-zinc-200 dark:border-zinc-800" />
            </div>
          </div>

          <form @submit.prevent="submitTotp()">
            <div class="flex items-center justify-between mb-2.5">
              <label class="text-xs font-medium text-zinc-600 dark:text-zinc-400">
                动态验证码 (TOTP)
              </label>
              <button
                v-if="codeLength > 0 && !loading"
                type="button"
                class="text-xs text-zinc-400 hover:text-zinc-700 dark:text-zinc-500 dark:hover:text-zinc-300 bg-transparent border-0 p-0 transition cursor-pointer"
                @click="clearCode"
              >
                清空
              </button>
              <span v-else class="text-xs text-zinc-400 dark:text-zinc-500 tabular-nums">
                6 位数字
              </span>
            </div>

            <div ref="pinContainer" :class="shaking ? 'animate-se-shake' : ''">
              <PinInputRoot
                v-model="digits"
                otp
                type="text"
                placeholder=""
                class="flex items-center gap-1.5 sm:gap-2"
                @complete="submitTotp"
              >
                <template v-for="i in 6" :key="i">
                  <span
                    v-if="i === 4"
                    class="w-2 h-0.5 rounded-full bg-zinc-300 dark:bg-zinc-700 shrink-0 mx-0.5"
                    aria-hidden="true"
                  />
                  <PinInputInput
                    :index="i - 1"
                    inputmode="numeric"
                    autocomplete="one-time-code"
                    :disabled="loading"
                    class="flex-1 min-w-0 h-11 sm:h-12 text-center text-base sm:text-lg font-semibold tabular-nums rounded-lg border transition outline-none disabled:opacity-50"
                    :class="[
                      errorMsg
                        ? 'border-red-300 dark:border-red-800/80 bg-red-50/40 dark:bg-red-950/20 text-zinc-900 dark:text-zinc-100 focus:border-red-500 focus:ring-2 focus:ring-red-500/20'
                        : digits[i - 1]
                          ? 'border-zinc-400 dark:border-zinc-600 bg-white dark:bg-zinc-900 text-zinc-900 dark:text-zinc-50 focus:border-zinc-900 dark:focus:border-zinc-100 focus:ring-2 focus:ring-zinc-900/15 dark:focus:ring-zinc-100/20'
                          : 'border-zinc-200 dark:border-zinc-800 bg-zinc-50/70 dark:bg-zinc-950 text-zinc-900 dark:text-zinc-100 hover:border-zinc-300 dark:hover:border-zinc-700 focus:bg-white dark:focus:bg-zinc-900 focus:border-zinc-900 dark:focus:border-zinc-100 focus:ring-2 focus:ring-zinc-900/15 dark:focus:ring-zinc-100/20',
                    ]"
                  />
                </template>
              </PinInputRoot>
            </div>

            <div
              v-if="errorMsg"
              role="alert"
              class="mt-4 flex items-start gap-2 px-3 py-2.5 rounded-lg border border-red-200 dark:border-red-900/70 bg-red-50/80 dark:bg-red-950/40 text-xs text-red-700 dark:text-red-300"
            >
              <span class="i-lucide-alert-circle text-3.5 shrink-0 mt-0.5 text-red-500 dark:text-red-400" />
              <span>{{ errorMsg }}</span>
            </div>

            <button
              type="submit"
              class="w-full h-10 mt-5 inline-flex items-center justify-center gap-2 rounded-lg text-sm font-medium transition"
              :class="
                isComplete && !loading
                  ? hasPasskeys
                    ? 'btn-secondary h-10'
                    : 'btn-primary h-10'
                  : 'bg-zinc-100 dark:bg-zinc-800/70 text-zinc-400 dark:text-zinc-500 border border-zinc-200/90 dark:border-zinc-800 cursor-not-allowed'
              "
              :disabled="loading || !isComplete"
            >
              <span v-if="loading" class="i-lucide-loader-2 animate-spin text-4" />
              <span>{{ loading ? '正在验证...' : '验证并登录' }}</span>
            </button>
          </form>
        </div>

        <div class="mt-5 flex flex-wrap items-center justify-center gap-1.5 text-center text-xs text-zinc-400 dark:text-zinc-500">
          <span class="i-lucide-shield-check text-3.5 shrink-0" />
          <span>支持粘贴 6 位验证码自动提交 · 仅限管理员访问</span>
        </div>
      </div>
    </main>
  </div>
</template>
