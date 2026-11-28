<script setup lang="ts">
import { startAuthentication, type PublicKeyCredentialRequestOptionsJSON } from '@simplewebauthn/browser';
import { PinInputInput, PinInputRoot } from 'reka-ui';
import { onMounted, ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { api } from '../../api/client';
import { setAuthState } from '../../router';

const route = useRoute();
const router = useRouter();

const siteName = ref('Stripe Epay Gateway');
const hasPasskeys = ref(false);
const digits = ref<string[]>([]);
const loading = ref(false);
const passkeyLoading = ref(false);
const errorMsg = ref('');

function redirectAfterLogin() {
  setAuthState(true);
  const target = typeof route.query.redirect === 'string' ? route.query.redirect : '/admin';
  void router.replace(target);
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
    errorMsg.value = err instanceof Error ? err.message : '验证失败';
    digits.value = [];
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
    siteName.value = res.siteName;
    hasPasskeys.value = res.hasPasskeys;
  } catch {
    // Keep defaults.
  }
});
</script>

<template>
  <div class="min-h-screen bg-zinc-50 dark:bg-zinc-950 grid place-items-center p-4">
    <div class="card-surface w-full max-w-sm p-7">
      <div class="flex items-center gap-2.5 mb-6">
        <div class="w-9 h-9 rounded-xl bg-zinc-900 dark:bg-zinc-100 text-white dark:text-zinc-900 grid place-items-center font-bold">
          S
        </div>
        <h1 class="text-base font-semibold">{{ siteName }}</h1>
      </div>

      <div v-if="hasPasskeys" class="mb-5">
        <button
          type="button"
          class="btn-primary w-full h-10"
          :disabled="passkeyLoading"
          @click="loginWithPasskey"
        >
          <span :class="passkeyLoading ? 'i-lucide-loader-2 animate-spin' : 'i-lucide-fingerprint'" />
          <span>使用 Passkey 登录</span>
        </button>

        <div class="relative my-5 text-center">
          <div class="border-t border-zinc-200 dark:border-zinc-800" />
          <span class="relative -top-2.5 px-2.5 text-xs text-zinc-400 bg-white dark:bg-zinc-900">或输入动态验证码</span>
        </div>
      </div>

      <form @submit.prevent="submitTotp()">
        <div class="text-sm font-medium text-zinc-700 dark:text-zinc-300 mb-3">动态验证码 (OTP)</div>
        <PinInputRoot
          v-model="digits"
          otp
          type="text"
          placeholder="○"
          class="flex items-center justify-between gap-2"
          @complete="submitTotp"
        >
          <PinInputInput
            v-for="i in 6"
            :key="i"
            :index="i - 1"
            class="w-11 h-12 text-center text-lg font-semibold tabular-nums rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-950 focus:outline-none focus:ring-2 focus:ring-zinc-900/20 dark:focus:ring-zinc-100/20 focus:border-zinc-500"
          />
        </PinInputRoot>

        <div
          v-if="errorMsg"
          class="mt-4 px-3 py-2 rounded-lg bg-red-50 dark:bg-red-950/40 text-xs text-red-600 dark:text-red-300"
        >
          {{ errorMsg }}
        </div>

        <button
          type="submit"
          class="w-full h-10 mt-5"
          :class="hasPasskeys ? 'btn-secondary' : 'btn-primary'"
          :disabled="loading || digits.join('').length !== 6"
        >
          <span v-if="loading" class="i-lucide-loader-2 animate-spin" />
          <span>验证并登录</span>
        </button>
      </form>
    </div>
  </div>
</template>
