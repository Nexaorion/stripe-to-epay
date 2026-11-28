<script setup lang="ts">
import {
  startRegistration,
  type PublicKeyCredentialCreationOptionsJSON,
} from '@simplewebauthn/browser';
import { onMounted, ref } from 'vue';
import type { SiteSettingsInput } from '@stripe-to-epay/shared';
import { api } from '../../api/client';
import { useToast } from '../../composables/useToast';
import FieldLabel from '../../components/ui/FieldLabel.vue';
import UiDialog from '../../components/ui/UiDialog.vue';
import UiSelect from '../../components/ui/UiSelect.vue';

interface PasskeyItem {
  id: string;
  deviceName: string;
  lastUsedAt: string | null;
  createdAt: string;
}

interface SessionItem {
  id: string;
  authMethod: string;
  ipAddress: string;
  userAgent: string;
  current: boolean;
  createdAt: string;
}

interface MerchantBrief {
  id: string;
  pid: string;
  name: string;
}

const toast = useToast();
const passkeys = ref<PasskeyItem[]>([]);
const sessions = ref<SessionItem[]>([]);
const merchants = ref<MerchantBrief[]>([]);
const newDeviceName = ref('');
const registering = ref(false);

const qrDialogOpen = ref(false);
const qrDataUrl = ref('');
const qrUri = ref('');

const siteForm = ref<SiteSettingsInput>({
  siteName: 'Stripe Epay Gateway',
  publicUrl: 'http://localhost:3000',
  orderExpireMinutes: 30,
  feeLineItemDefaultLabel: '交易手续费',
});
const savingSite = ref(false);

const simForm = ref({
  merchantId: '',
  name: '测试商品',
  money: 10,
  type: '',
  protocol: 'v1' as 'v1' | 'v2',
});
const creatingSim = ref(false);

async function load() {
  try {
    const [pk, sess, site, mList] = await Promise.all([
      api.get<PasskeyItem[]>('/api/admin/auth/passkeys'),
      api.get<SessionItem[]>('/api/admin/auth/sessions'),
      api.get<SiteSettingsInput>('/api/admin/settings/site'),
      api.get<MerchantBrief[]>('/api/admin/merchants'),
    ]);
    passkeys.value = pk;
    sessions.value = sess;
    siteForm.value = site;
    merchants.value = mList;
    if (!simForm.value.merchantId && mList[0]) {
      simForm.value.merchantId = mList[0].id;
    }
  } catch (err) {
    toast.error(err instanceof Error ? err.message : '加载设置失败');
  }
}

async function registerPasskey() {
  if (registering.value) return;
  registering.value = true;
  try {
    const { challengeId, options } = await api.post<{
      challengeId: string;
      options: PublicKeyCredentialCreationOptionsJSON;
    }>('/api/admin/auth/passkeys/register/options');

    const attestation = await startRegistration({ optionsJSON: options });
    await api.post('/api/admin/auth/passkeys/register/verify', {
      challengeId,
      deviceName: newDeviceName.value.trim() || '本机 Passkey',
      response: attestation,
    });
    newDeviceName.value = '';
    toast.success('Passkey 已绑定');
    await load();
  } catch (err) {
    toast.error(err instanceof Error ? err.message : '绑定 Passkey 失败');
  } finally {
    registering.value = false;
  }
}

async function deletePasskey(id: string) {
  try {
    await api.delete(`/api/admin/auth/passkeys/${id}`);
    passkeys.value = passkeys.value.filter((p) => p.id !== id);
    toast.success('已移除 Passkey');
  } catch (err) {
    toast.error(err instanceof Error ? err.message : '移除失败');
  }
}

async function showTotpQr() {
  try {
    const res = await api.get<{ uri: string; qrDataUrl: string }>('/api/admin/auth/totp/qr');
    qrDataUrl.value = res.qrDataUrl;
    qrUri.value = res.uri;
    qrDialogOpen.value = true;
  } catch (err) {
    toast.error(err instanceof Error ? err.message : '获取二维码失败');
  }
}

async function revokeSession(id: string) {
  await api.delete(`/api/admin/auth/sessions/${id}`);
  sessions.value = sessions.value.filter((s) => s.id !== id);
  toast.success('会话已下线');
}

async function saveSite() {
  savingSite.value = true;
  try {
    await api.put('/api/admin/settings/site', siteForm.value);
    toast.success('站点设置已保存');
  } catch (err) {
    toast.error(err instanceof Error ? err.message : '保存失败');
  } finally {
    savingSite.value = false;
  }
}

async function createSimOrder() {
  if (!simForm.value.merchantId) return;
  creatingSim.value = true;
  try {
    const res = await api.post<{ payPath: string }>('/api/admin/simulate-order', simForm.value);
    window.open(res.payPath, '_blank');
  } catch (err) {
    toast.error(err instanceof Error ? err.message : '创建测试单失败');
  } finally {
    creatingSim.value = false;
  }
}

onMounted(load);
</script>

<template>
  <div class="space-y-6">
    <h1 class="text-xl font-semibold">安全与设置</h1>

    <div class="grid grid-cols-1 lg:grid-cols-2 gap-5">
      <div class="card-surface p-5 space-y-4">
        <div class="flex items-center justify-between">
          <h2 class="text-sm font-semibold">Passkey 与 OTP</h2>
          <button type="button" class="btn-secondary h-8 text-xs" @click="showTotpQr">
            <span class="i-lucide-qr-code" />
            <span>OTP 二维码</span>
          </button>
        </div>

        <div class="flex gap-2">
          <input v-model="newDeviceName" type="text" placeholder="设备名称（如 MacBook Touch ID）" class="input-base" />
          <button type="button" class="btn-primary shrink-0" :disabled="registering" @click="registerPasskey">
            <span :class="registering ? 'i-lucide-loader-2 animate-spin' : 'i-lucide-fingerprint'" />
            <span>绑定 Passkey</span>
          </button>
        </div>

        <div class="divide-y divide-zinc-100 dark:divide-zinc-800">
          <div v-if="passkeys.length === 0" class="py-5 text-center text-xs text-zinc-400">
            暂未绑定 Passkey
          </div>
          <div v-for="pk in passkeys" :key="pk.id" class="py-2.5 flex items-center justify-between gap-2 text-sm">
            <div>
              <div class="font-medium">{{ pk.deviceName }}</div>
              <div class="text-xs text-zinc-400">
                {{ pk.lastUsedAt ? `最近使用 ${new Date(pk.lastUsedAt).toLocaleString('zh-CN')}` : '尚未使用' }}
              </div>
            </div>
            <button
              type="button"
              class="btn-ghost text-xs text-red-600 dark:text-red-400 hover:text-red-700 dark:hover:text-red-300 hover:bg-red-50 dark:hover:bg-red-950/40"
              @click="deletePasskey(pk.id)"
            >
              移除
            </button>
          </div>
        </div>
      </div>

      <div class="card-surface p-5 space-y-4">
        <h2 class="text-sm font-semibold">站点设置</h2>
        <div class="space-y-3">
          <div>
            <FieldLabel label="网关名称" />
            <input v-model="siteForm.siteName" type="text" class="input-base" />
          </div>
          <div>
            <FieldLabel
              label="公网访问地址"
              tip="用于生成收银台链接与 Stripe 回跳地址，末尾不要加斜杠，如 https://pay.example.com。"
            />
            <input v-model="siteForm.publicUrl" type="url" class="input-base font-mono text-xs" />
          </div>
          <div class="grid grid-cols-2 gap-3">
            <div>
              <FieldLabel label="订单超时 (分钟)" />
              <input v-model.number="siteForm.orderExpireMinutes" type="number" min="5" max="1440" class="input-base" />
            </div>
            <div>
              <FieldLabel label="默认手续费项名" />
              <input v-model="siteForm.feeLineItemDefaultLabel" type="text" class="input-base" />
            </div>
          </div>
          <div class="flex justify-end pt-1">
            <button type="button" class="btn-primary" :disabled="savingSite" @click="saveSite">保存</button>
          </div>
        </div>
      </div>
    </div>

    <div class="card-surface p-5 space-y-4">
      <h2 class="text-sm font-semibold">模拟下单测试</h2>
      <div class="grid grid-cols-1 sm:grid-cols-4 gap-3 items-end">
        <div>
          <FieldLabel label="测试商户" />
          <UiSelect
            v-model="simForm.merchantId"
            :options="merchants.map((m) => ({ value: m.id, label: `${m.name} (${m.pid})` }))"
          />
        </div>
        <div>
          <FieldLabel label="商品名称" />
          <input v-model="simForm.name" type="text" class="input-base" />
        </div>
        <div>
          <FieldLabel label="金额" />
          <input v-model.number="simForm.money" type="number" step="0.01" min="0.01" class="input-base tabular-nums" />
        </div>
        <button type="button" class="btn-primary" :disabled="creatingSim" @click="createSimOrder">
          <span class="i-lucide-external-link" />
          <span>打开收银台</span>
        </button>
      </div>
    </div>

    <div class="card-surface p-5 space-y-3">
      <h2 class="text-sm font-semibold">登录会话</h2>
      <div class="divide-y divide-zinc-100 dark:divide-zinc-800 text-sm">
        <div v-for="s in sessions" :key="s.id" class="py-2.5 flex items-center justify-between gap-3">
          <div class="min-w-0">
            <div class="flex items-center gap-2">
              <span class="font-medium uppercase text-xs">{{ s.authMethod }}</span>
              <span v-if="s.current" class="px-1.5 py-0.5 text-[10px] rounded bg-emerald-100 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300">
                当前
              </span>
              <span class="text-xs font-mono text-zinc-400">{{ s.ipAddress || '-' }}</span>
            </div>
            <div class="text-xs text-zinc-400 truncate max-w-xl">{{ s.userAgent }}</div>
          </div>
          <button
            v-if="!s.current"
            type="button"
            class="btn-ghost text-xs text-red-600 dark:text-red-400 hover:text-red-700 dark:hover:text-red-300 hover:bg-red-50 dark:hover:bg-red-950/40"
            @click="revokeSession(s.id)"
          >
            下线
          </button>
        </div>
      </div>
    </div>

    <UiDialog v-model:open="qrDialogOpen" title="TOTP 验证器二维码" max-width-class="max-w-xs">
      <div class="flex flex-col items-center gap-3 text-center">
        <img v-if="qrDataUrl" :src="qrDataUrl" alt="TOTP QR" class="w-52 h-52 rounded-xl border border-zinc-200 dark:border-zinc-800" />
        <input readonly :value="qrUri" class="input-base text-[11px] font-mono" />
      </div>
    </UiDialog>
  </div>
</template>
