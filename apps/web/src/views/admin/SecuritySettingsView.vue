<script setup lang="ts">
import {
  startRegistration,
  type PublicKeyCredentialCreationOptionsJSON,
} from '@simplewebauthn/browser';
import { computed, onMounted, ref } from 'vue';
import type { SiteSettingsInput } from '@stripe-to-epay/shared';
import { api } from '../../api/client';
import { useSiteBranding } from '../../composables/useSiteBranding';
import { useToast } from '../../composables/useToast';
import BrandMark from '../../components/ui/BrandMark.vue';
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
const { refreshSiteBranding } = useSiteBranding();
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
  siteTitle: '',
  siteIconLight: '',
  siteIconDark: '',
  publicUrl: 'http://localhost:3000',
  orderExpireMinutes: 30,
  feeLineItemDefaultLabel: '交易手续费',
});
const savingSite = ref(false);
const lightFileInput = ref<HTMLInputElement | null>(null);
const darkFileInput = ref<HTMLInputElement | null>(null);

const MAX_ICON_FILE_BYTES = 512 * 1024;
const ALLOWED_ICON_MIMES = new Set([
  'image/png',
  'image/jpeg',
  'image/webp',
  'image/gif',
  'image/svg+xml',
  'image/x-icon',
  'image/vnd.microsoft.icon',
]);

const previewTitle = computed(
  () => siteForm.value.siteTitle.trim() || siteForm.value.siteName.trim() || 'Stripe Epay Gateway',
);
const previewLightIcon = computed(() => siteForm.value.siteIconLight.trim() || siteForm.value.siteIconDark.trim() || null);
const previewDarkIcon = computed(() => siteForm.value.siteIconDark.trim() || siteForm.value.siteIconLight.trim() || null);

function isDataIconUrl(value: string): boolean {
  return value.trim().startsWith('data:image/');
}

function describeDataIcon(value: string): string {
  const match = /^data:image\/([a-z0-9.+-]+);base64,(.+)$/i.exec(value.trim());
  if (!match) return '已上传本地图片';
  const rawSubtype = match[1]!.toLowerCase();
  const label =
    rawSubtype === 'svg+xml'
      ? 'SVG'
      : rawSubtype === 'x-icon' || rawSubtype === 'vnd.microsoft.icon'
        ? 'ICO'
        : rawSubtype.toUpperCase();
  const approxKb = Math.max(1, Math.round((match[2]!.length * 3) / 4 / 1024));
  return `${label} · 约 ${approxKb} KB`;
}

function triggerIconUpload(mode: 'light' | 'dark') {
  if (mode === 'light') {
    lightFileInput.value?.click();
  } else {
    darkFileInput.value?.click();
  }
}

function handleIconFileChange(mode: 'light' | 'dark', ev: Event) {
  const input = ev.target as HTMLInputElement;
  const file = input.files?.[0];
  input.value = '';
  if (!file) return;

  if (file.size > MAX_ICON_FILE_BYTES) {
    toast.error('图标文件不能超过 512 KB');
    return;
  }

  let mimeType = file.type;
  if (!mimeType && file.name.toLowerCase().endsWith('.ico')) {
    mimeType = 'image/x-icon';
  }
  if (!ALLOWED_ICON_MIMES.has(mimeType)) {
    toast.error('仅支持 PNG、SVG、WebP、ICO、JPEG 或 GIF 格式图片');
    return;
  }

  const reader = new FileReader();
  reader.onload = () => {
    let result = typeof reader.result === 'string' ? reader.result : '';
    if (!result) {
      toast.error('读取图标文件失败');
      return;
    }
    if (result.startsWith('data:application/octet-stream;base64,') && mimeType) {
      result = `data:${mimeType};base64,${result.slice('data:application/octet-stream;base64,'.length)}`;
    }
    if (mode === 'light') {
      siteForm.value.siteIconLight = result;
    } else {
      siteForm.value.siteIconDark = result;
    }
  };
  reader.onerror = () => {
    toast.error('读取图标文件失败');
  };
  reader.readAsDataURL(file);
}

function clearIcon(mode: 'light' | 'dark') {
  if (mode === 'light') {
    siteForm.value.siteIconLight = '';
  } else {
    siteForm.value.siteIconDark = '';
  }
}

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
    siteForm.value = {
      ...site,
      siteTitle: site.siteTitle ?? '',
      siteIconLight: site.siteIconLight ?? '',
      siteIconDark: site.siteIconDark ?? '',
    };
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
    const saved = await api.put<SiteSettingsInput>('/api/admin/settings/site', siteForm.value);
    siteForm.value = {
      ...saved,
      siteTitle: saved.siteTitle ?? '',
      siteIconLight: saved.siteIconLight ?? '',
      siteIconDark: saved.siteIconDark ?? '',
    };
    await refreshSiteBranding();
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
  <div class="space-y-5 sm:space-y-6">
    <h1 class="text-xl font-semibold">安全与设置</h1>

    <div class="grid grid-cols-1 lg:grid-cols-2 gap-4 sm:gap-5">
      <div class="card-surface p-4 sm:p-5 space-y-4 min-w-0">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <h2 class="text-sm font-semibold">Passkey 与 OTP</h2>
          <button type="button" class="btn-secondary h-8 text-xs shrink-0" @click="showTotpQr">
            <span class="i-lucide-qr-code" />
            <span>OTP 二维码</span>
          </button>
        </div>

        <div class="flex flex-col sm:flex-row gap-2">
          <input v-model="newDeviceName" type="text" placeholder="设备名称（如 MacBook Touch ID）" class="input-base sm:flex-1 min-w-0" />
          <button type="button" class="btn-primary shrink-0 w-full sm:w-auto" :disabled="registering" @click="registerPasskey">
            <span :class="registering ? 'i-lucide-loader-2 animate-spin' : 'i-lucide-fingerprint'" />
            <span>绑定 Passkey</span>
          </button>
        </div>

        <div class="divide-y divide-zinc-100 dark:divide-zinc-800">
          <div v-if="passkeys.length === 0" class="py-5 text-center text-xs text-zinc-400">
            暂未绑定 Passkey
          </div>
          <div v-for="pk in passkeys" :key="pk.id" class="py-2.5 flex items-center justify-between gap-2 text-sm">
            <div class="min-w-0">
              <div class="font-medium truncate">{{ pk.deviceName }}</div>
              <div class="text-xs text-zinc-400">
                {{ pk.lastUsedAt ? `最近使用 ${new Date(pk.lastUsedAt).toLocaleString('zh-CN')}` : '尚未使用' }}
              </div>
            </div>
            <button
              type="button"
              class="btn-ghost text-xs shrink-0 text-red-600 dark:text-red-400 hover:text-red-700 dark:hover:text-red-300 hover:bg-red-50 dark:hover:bg-red-950/40"
              @click="deletePasskey(pk.id)"
            >
              移除
            </button>
          </div>
        </div>
      </div>

      <div class="card-surface p-4 sm:p-5 space-y-4 min-w-0">
        <h2 class="text-sm font-semibold">站点设置</h2>
        <div class="space-y-3">
          <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div class="min-w-0">
              <FieldLabel label="网关名称" tip="显示在后台侧边栏、收银台顶部及验证器账户名称中。" />
              <input v-model="siteForm.siteName" type="text" maxlength="60" class="input-base" />
            </div>
            <div class="min-w-0">
              <FieldLabel label="网站标题" tip="自定义浏览器标签页标题，留空时默认使用网关名称。" />
              <input
                v-model="siteForm.siteTitle"
                type="text"
                maxlength="80"
                :placeholder="siteForm.siteName || 'Stripe Epay Gateway'"
                class="input-base"
              />
            </div>
          </div>

          <div>
            <FieldLabel
              label="网站图标（日间 / 暗黑）"
              tip="可分别上传不超过 512KB 的 PNG/SVG/WebP/ICO/JPEG 图片或填写图标 URL；留空使用默认图标，仅设置其一时自动共用。"
            />
            <input
              ref="lightFileInput"
              type="file"
              accept="image/png,image/svg+xml,image/webp,image/x-icon,image/vnd.microsoft.icon,image/jpeg,image/gif,.ico,.svg,.png,.webp,.jpg,.jpeg,.gif"
              class="hidden"
              @change="handleIconFileChange('light', $event)"
            />
            <input
              ref="darkFileInput"
              type="file"
              accept="image/png,image/svg+xml,image/webp,image/x-icon,image/vnd.microsoft.icon,image/jpeg,image/gif,.ico,.svg,.png,.webp,.jpg,.jpeg,.gif"
              class="hidden"
              @change="handleIconFileChange('dark', $event)"
            />

            <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div class="rounded-lg border border-zinc-200 dark:border-zinc-800 p-3 space-y-2.5 min-w-0">
                <div class="flex items-center justify-between text-xs">
                  <span class="inline-flex items-center gap-1.5 font-medium text-zinc-700 dark:text-zinc-200">
                    <span class="i-lucide-sun text-3.5 text-amber-500" />
                    <span>日间图标</span>
                  </span>
                  <button
                    v-if="siteForm.siteIconLight"
                    type="button"
                    class="text-xs text-zinc-400 hover:text-red-500 bg-transparent border-0 p-0 cursor-pointer transition"
                    @click="clearIcon('light')"
                  >
                    恢复默认
                  </button>
                </div>

                <div class="rounded-lg border border-zinc-200 bg-zinc-50 px-2.5 py-2 flex items-center gap-2 text-zinc-900 min-w-0">
                  <BrandMark size="sm" :icon-url="previewLightIcon" surface="light" />
                  <span class="text-xs font-medium truncate flex-1 min-w-0">{{ previewTitle }}</span>
                </div>

                <div v-if="isDataIconUrl(siteForm.siteIconLight)" class="flex items-center justify-between gap-2">
                  <span class="text-xs text-zinc-500 dark:text-zinc-400 truncate min-w-0">
                    已上传（{{ describeDataIcon(siteForm.siteIconLight) }}）
                  </span>
                  <button
                    type="button"
                    class="btn-secondary h-8 px-2.5 text-xs shrink-0"
                    @click="triggerIconUpload('light')"
                  >
                    <span class="i-lucide-upload text-3.5" />
                    <span>更换</span>
                  </button>
                </div>
                <div v-else class="flex items-center gap-1.5">
                  <input
                    v-model="siteForm.siteIconLight"
                    type="text"
                    placeholder="https://... 或 /icon-light.svg"
                    class="input-base flex-1 min-w-0 h-8 text-xs font-mono"
                  />
                  <button
                    type="button"
                    class="btn-secondary h-8 px-2.5 text-xs shrink-0"
                    @click="triggerIconUpload('light')"
                  >
                    <span class="i-lucide-upload text-3.5" />
                    <span>上传</span>
                  </button>
                </div>
              </div>

              <div class="rounded-lg border border-zinc-200 dark:border-zinc-800 p-3 space-y-2.5 min-w-0">
                <div class="flex items-center justify-between text-xs">
                  <span class="inline-flex items-center gap-1.5 font-medium text-zinc-700 dark:text-zinc-200">
                    <span class="i-lucide-moon text-3.5 text-indigo-400" />
                    <span>暗黑图标</span>
                  </span>
                  <button
                    v-if="siteForm.siteIconDark"
                    type="button"
                    class="text-xs text-zinc-400 hover:text-red-500 bg-transparent border-0 p-0 cursor-pointer transition"
                    @click="clearIcon('dark')"
                  >
                    恢复默认
                  </button>
                </div>

                <div class="rounded-lg border border-zinc-800 bg-zinc-950 px-2.5 py-2 flex items-center gap-2 text-zinc-100 min-w-0">
                  <BrandMark size="sm" :icon-url="previewDarkIcon" surface="dark" />
                  <span class="text-xs font-medium truncate flex-1 min-w-0">{{ previewTitle }}</span>
                </div>

                <div v-if="isDataIconUrl(siteForm.siteIconDark)" class="flex items-center justify-between gap-2">
                  <span class="text-xs text-zinc-500 dark:text-zinc-400 truncate min-w-0">
                    已上传（{{ describeDataIcon(siteForm.siteIconDark) }}）
                  </span>
                  <button
                    type="button"
                    class="btn-secondary h-8 px-2.5 text-xs shrink-0"
                    @click="triggerIconUpload('dark')"
                  >
                    <span class="i-lucide-upload text-3.5" />
                    <span>更换</span>
                  </button>
                </div>
                <div v-else class="flex items-center gap-1.5">
                  <input
                    v-model="siteForm.siteIconDark"
                    type="text"
                    placeholder="https://... 或 /icon-dark.svg"
                    class="input-base flex-1 min-w-0 h-8 text-xs font-mono"
                  />
                  <button
                    type="button"
                    class="btn-secondary h-8 px-2.5 text-xs shrink-0"
                    @click="triggerIconUpload('dark')"
                  >
                    <span class="i-lucide-upload text-3.5" />
                    <span>上传</span>
                  </button>
                </div>
              </div>
            </div>
          </div>

          <div>
            <FieldLabel
              label="公网访问地址"
              tip="用于生成收银台链接与 Stripe 回跳地址，末尾不要加斜杠，如 https://pay.example.com。"
            />
            <input v-model="siteForm.publicUrl" type="url" class="input-base font-mono text-xs" />
          </div>
          <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div class="min-w-0">
              <FieldLabel label="订单超时 (分钟)" />
              <input v-model.number="siteForm.orderExpireMinutes" type="number" min="5" max="1440" class="input-base" />
            </div>
            <div class="min-w-0">
              <FieldLabel label="默认手续费项名" />
              <input v-model="siteForm.feeLineItemDefaultLabel" type="text" class="input-base" />
            </div>
          </div>
          <div class="flex justify-end pt-1">
            <button type="button" class="btn-primary w-full sm:w-auto" :disabled="savingSite" @click="saveSite">保存</button>
          </div>
        </div>
      </div>
    </div>

    <div class="card-surface p-4 sm:p-5 space-y-4">
      <h2 class="text-sm font-semibold">模拟下单测试</h2>
      <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 items-end">
        <div class="min-w-0">
          <FieldLabel label="测试商户" />
          <UiSelect
            v-model="simForm.merchantId"
            :options="merchants.map((m) => ({ value: m.id, label: `${m.name} (${m.pid})` }))"
          />
        </div>
        <div class="min-w-0">
          <FieldLabel label="商品名称" />
          <input v-model="simForm.name" type="text" class="input-base" />
        </div>
        <div class="min-w-0">
          <FieldLabel label="金额" />
          <input v-model.number="simForm.money" type="number" step="0.01" min="0.01" class="input-base tabular-nums" />
        </div>
        <button type="button" class="btn-primary w-full" :disabled="creatingSim" @click="createSimOrder">
          <span class="i-lucide-external-link" />
          <span>打开收银台</span>
        </button>
      </div>
    </div>

    <div class="card-surface p-4 sm:p-5 space-y-3">
      <h2 class="text-sm font-semibold">登录会话</h2>
      <div class="divide-y divide-zinc-100 dark:divide-zinc-800 text-sm">
        <div v-for="s in sessions" :key="s.id" class="py-2.5 flex items-center justify-between gap-3">
          <div class="min-w-0 flex-1">
            <div class="flex flex-wrap items-center gap-x-2 gap-y-1">
              <span class="font-medium uppercase text-xs">{{ s.authMethod }}</span>
              <span v-if="s.current" class="px-1.5 py-0.5 text-[10px] rounded bg-emerald-100 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300">
                当前
              </span>
              <span class="text-xs font-mono text-zinc-400 break-all">{{ s.ipAddress || '-' }}</span>
            </div>
            <div class="text-xs text-zinc-400 truncate mt-0.5">{{ s.userAgent }}</div>
          </div>
          <button
            v-if="!s.current"
            type="button"
            class="btn-ghost text-xs shrink-0 text-red-600 dark:text-red-400 hover:text-red-700 dark:hover:text-red-300 hover:bg-red-50 dark:hover:bg-red-950/40"
            @click="revokeSession(s.id)"
          >
            下线
          </button>
        </div>
      </div>
    </div>

    <UiDialog v-model:open="qrDialogOpen" title="TOTP 验证器二维码" max-width-class="max-w-xs">
      <div class="flex flex-col items-center gap-3 text-center">
        <img v-if="qrDataUrl" :src="qrDataUrl" alt="TOTP QR" class="w-52 max-w-full aspect-square rounded-xl border border-zinc-200 dark:border-zinc-800" />
        <input readonly :value="qrUri" class="input-base text-[11px] font-mono" />
      </div>
    </UiDialog>
  </div>
</template>
