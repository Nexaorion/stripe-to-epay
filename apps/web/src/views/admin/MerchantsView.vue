<script setup lang="ts">
import { onMounted, reactive, ref } from 'vue';
import { api } from '../../api/client';
import { useToast } from '../../composables/useToast';
import FieldLabel from '../../components/ui/FieldLabel.vue';
import UiDialog from '../../components/ui/UiDialog.vue';
import UiSelect from '../../components/ui/UiSelect.vue';

interface MerchantItem {
  id: string;
  pid: string;
  name: string;
  md5Key?: string;
  md5KeyMasked: string;
  rsaPublicKey: string;
  platformPublicKey: string;
  status: 'active' | 'disabled';
  epayVersion: 'both' | 'v1' | 'v2';
  allowedDomains: string;
  remark: string;
  createdAt: string;
}

const toast = useToast();
const list = ref<MerchantItem[]>([]);
const loading = ref(true);
const dialogOpen = ref(false);
const keyDialogOpen = ref(false);
const activeMerchant = ref<MerchantItem | null>(null);
const revealedMd5Key = ref('');
const revealingMd5 = ref(false);
const editingId = ref<string | null>(null);
const saving = ref(false);

const form = reactive({
  pid: '',
  name: '',
  status: 'active' as 'active' | 'disabled',
  epayVersion: 'both' as 'both' | 'v1' | 'v2',
  md5Key: '',
  rsaPublicKey: '',
  allowedDomains: '',
  remark: '',
});

const statusOpts = [
  { value: 'active', label: '启用' },
  { value: 'disabled', label: '禁用' },
];
const versionOpts = [
  { value: 'both', label: '同时兼容 V1 (MD5) 和 V2 (RSA2)' },
  { value: 'v1', label: '仅 V1 (MD5)' },
  { value: 'v2', label: '仅 V2 (RSA2)' },
];

async function load() {
  loading.value = true;
  try {
    list.value = await api.get<MerchantItem[]>('/api/admin/merchants');
  } catch (err) {
    toast.error(err instanceof Error ? err.message : '加载商户失败');
  } finally {
    loading.value = false;
  }
}

function openCreate() {
  editingId.value = null;
  Object.assign(form, {
    pid: String(1001 + list.value.length),
    name: '',
    status: 'active',
    epayVersion: 'both',
    md5Key: '',
    rsaPublicKey: '',
    allowedDomains: '',
    remark: '',
  });
  dialogOpen.value = true;
}

function openEdit(m: MerchantItem) {
  editingId.value = m.id;
  Object.assign(form, {
    pid: m.pid,
    name: m.name,
    status: m.status,
    epayVersion: m.epayVersion,
    md5Key: '',
    rsaPublicKey: m.rsaPublicKey,
    allowedDomains: m.allowedDomains,
    remark: m.remark,
  });
  dialogOpen.value = true;
}

function openKeys(m: MerchantItem) {
  activeMerchant.value = m;
  revealedMd5Key.value = m.md5Key ?? '';
  keyDialogOpen.value = true;
}

async function revealMd5Key(m: MerchantItem): Promise<string | null> {
  if (revealingMd5.value) return null;
  revealingMd5.value = true;
  try {
    const res = await api.post<{ md5Key: string }>(`/api/admin/merchants/${m.id}/reveal-md5`);
    if (activeMerchant.value?.id === m.id) {
      revealedMd5Key.value = res.md5Key;
    }
    return res.md5Key;
  } catch (err) {
    toast.error(err instanceof Error ? err.message : '查看密钥失败');
    return null;
  } finally {
    revealingMd5.value = false;
  }
}

async function copyMerchantMd5(m: MerchantItem) {
  const key =
    (activeMerchant.value?.id === m.id && revealedMd5Key.value) ||
    m.md5Key ||
    (await revealMd5Key(m));
  if (key) {
    await copyText(key, ' MD5 密钥');
  }
}

async function save() {
  saving.value = true;
  try {
    const payload = {
      pid: form.pid,
      name: form.name,
      status: form.status,
      epayVersion: form.epayVersion,
      md5Key: form.md5Key || undefined,
      rsaPublicKey: form.rsaPublicKey || null,
      allowedDomains: form.allowedDomains || null,
      remark: form.remark || null,
    };
    if (editingId.value) {
      await api.put(`/api/admin/merchants/${editingId.value}`, payload);
      toast.success('商户已更新');
    } else {
      await api.post('/api/admin/merchants', payload);
      toast.success('商户已创建');
    }
    dialogOpen.value = false;
    await load();
  } catch (err) {
    toast.error(err instanceof Error ? err.message : '保存失败');
  } finally {
    saving.value = false;
  }
}

async function resetKey(m: MerchantItem, kind: 'md5' | 'rsa') {
  try {
    const updated = await api.post<MerchantItem>(`/api/admin/merchants/${m.id}/reset-${kind}`);
    activeMerchant.value = updated;
    if (kind === 'md5' && updated.md5Key) {
      revealedMd5Key.value = updated.md5Key;
    }
    toast.success(kind === 'md5' ? 'MD5 密钥已重置' : '平台 RSA2 密钥已重置');
    await load();
  } catch (err) {
    toast.error(err instanceof Error ? err.message : '重置失败');
  }
}

async function removeMerchant(m: MerchantItem) {
  try {
    await api.delete(`/api/admin/merchants/${m.id}`);
    toast.success('已删除商户');
    await load();
  } catch (err) {
    toast.error(err instanceof Error ? err.message : '删除失败');
  }
}

async function copyText(text: string, label: string) {
  await navigator.clipboard.writeText(text);
  toast.success(`已复制${label}`);
}

onMounted(load);
</script>

<template>
  <div class="space-y-5">
    <div class="flex flex-wrap items-center justify-between gap-3">
      <h1 class="text-xl font-semibold">商户</h1>
      <button type="button" class="btn-primary" @click="openCreate">
        <span class="i-lucide-plus" />
        <span>新增商户</span>
      </button>
    </div>

    <div class="card-surface overflow-hidden">
      <!-- Mobile card list -->
      <div class="md:hidden divide-y divide-zinc-100 dark:divide-zinc-800">
        <div v-if="loading" class="px-4 py-8 text-center text-sm text-zinc-400">加载中...</div>
        <div v-else-if="list.length === 0" class="px-4 py-8 text-center text-sm text-zinc-400">暂无商户</div>
        <div v-for="m in list" :key="m.id" class="p-4 space-y-2.5">
          <div class="flex items-start justify-between gap-3">
            <div class="min-w-0">
              <div class="font-medium text-sm truncate">{{ m.name }}</div>
              <div class="text-xs text-zinc-400 font-mono mt-0.5">
                PID {{ m.pid }} · <span class="uppercase">{{ m.epayVersion }}</span>
              </div>
            </div>
            <span
              class="px-2 py-0.5 rounded-full text-xs font-medium shrink-0"
              :class="
                m.status === 'active'
                  ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950/70 dark:text-emerald-300'
                  : 'bg-zinc-100 text-zinc-500 dark:bg-zinc-800 dark:text-zinc-400'
              "
            >
              {{ m.status === 'active' ? '启用' : '禁用' }}
            </span>
          </div>

          <div class="flex items-center justify-between gap-2 text-xs">
            <span class="text-zinc-500 shrink-0">MD5 密钥</span>
            <button
              type="button"
              class="font-mono text-xs text-zinc-600 dark:text-zinc-300 hover:underline bg-transparent border-0 p-0 cursor-pointer truncate"
              @click="copyMerchantMd5(m)"
            >
              {{ m.md5KeyMasked }}
            </button>
          </div>

          <div class="flex flex-wrap items-center justify-end gap-1.5 pt-1 border-t border-zinc-100 dark:border-zinc-800/80">
            <button type="button" class="btn-secondary h-7 px-2.5 text-xs" @click="openKeys(m)">对接信息</button>
            <button type="button" class="btn-secondary h-7 px-2.5 text-xs" @click="openEdit(m)">编辑</button>
            <button
              type="button"
              class="btn-ghost h-7 px-2.5 text-xs text-red-600 dark:text-red-400 hover:text-red-700 dark:hover:text-red-300 hover:bg-red-50 dark:hover:bg-red-950/40"
              @click="removeMerchant(m)"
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
              <th class="px-4 py-2.5 font-medium">PID</th>
              <th class="px-4 py-2.5 font-medium">名称</th>
              <th class="px-4 py-2.5 font-medium">协议</th>
              <th class="px-4 py-2.5 font-medium">MD5 密钥</th>
              <th class="px-4 py-2.5 font-medium">状态</th>
              <th class="px-4 py-2.5 font-medium text-right">操作</th>
            </tr>
          </thead>
          <tbody class="divide-y divide-zinc-100 dark:divide-zinc-800">
            <tr v-if="loading">
              <td colspan="6" class="px-4 py-8 text-center text-zinc-400">加载中...</td>
            </tr>
            <tr v-for="m in list" :key="m.id" class="hover:bg-zinc-50/70 dark:hover:bg-zinc-800/40">
              <td class="px-4 py-3 font-mono font-medium">{{ m.pid }}</td>
              <td class="px-4 py-3">{{ m.name }}</td>
              <td class="px-4 py-3 text-xs uppercase text-zinc-500">{{ m.epayVersion }}</td>
              <td class="px-4 py-3">
                <button
                  type="button"
                  class="font-mono text-xs text-zinc-600 dark:text-zinc-300 hover:underline bg-transparent border-0 p-0 cursor-pointer"
                  @click="copyMerchantMd5(m)"
                >
                  {{ m.md5KeyMasked }}
                </button>
              </td>
              <td class="px-4 py-3 whitespace-nowrap">
                <span
                  class="px-2 py-0.5 rounded-full text-xs font-medium"
                  :class="
                    m.status === 'active'
                      ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950/70 dark:text-emerald-300'
                      : 'bg-zinc-100 text-zinc-500 dark:bg-zinc-800 dark:text-zinc-400'
                  "
                >
                  {{ m.status === 'active' ? '启用' : '禁用' }}
                </span>
              </td>
              <td class="px-4 py-3 text-right space-x-1 whitespace-nowrap">
                <button type="button" class="btn-ghost text-xs" @click="openKeys(m)">对接信息</button>
                <button type="button" class="btn-ghost text-xs" @click="openEdit(m)">编辑</button>
                <button
                  type="button"
                  class="btn-ghost text-xs text-red-600 dark:text-red-400 hover:text-red-700 dark:hover:text-red-300 hover:bg-red-50 dark:hover:bg-red-950/40"
                  @click="removeMerchant(m)"
                >
                  删除
                </button>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </div>

    <UiDialog v-model:open="dialogOpen" :title="editingId ? '编辑商户' : '新增商户'">
      <form class="space-y-4" @submit.prevent="save">
        <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div class="min-w-0">
            <FieldLabel label="商户 PID" required />
            <input v-model="form.pid" type="text" required class="input-base font-mono" />
          </div>
          <div class="min-w-0">
            <FieldLabel label="商户名称" required />
            <input v-model="form.name" type="text" required class="input-base" />
          </div>
        </div>

        <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div class="min-w-0">
            <FieldLabel label="协议版本" />
            <UiSelect v-model="form.epayVersion" :options="versionOpts" />
          </div>
          <div class="min-w-0">
            <FieldLabel label="状态" />
            <UiSelect v-model="form.status" :options="statusOpts" />
          </div>
        </div>

        <div>
          <FieldLabel
            label="MD5 密钥"
            :tip="editingId ? '留空保持原有密钥不变；如需修改，长度需不少于 32 位。' : '留空将自动生成 32 位随机密钥，自定义需不少于 32 位。'"
          />
          <input
            v-model="form.md5Key"
            type="text"
            :placeholder="editingId ? '留空保持不变（修改需 ≥ 32 位）' : '留空自动生成'"
            class="input-base font-mono"
          />
        </div>

        <div>
          <FieldLabel
            label="回调域名白名单（可选）"
            tip="多个域名用逗号分隔，支持通配子域（如 shop.example.com, *.example.com）。留空不限制域名，仍自动拦截内网与私有地址。"
          />
          <input
            v-model="form.allowedDomains"
            type="text"
            placeholder="shop.example.com, *.example.com"
            class="input-base font-mono text-xs"
          />
        </div>

        <div>
          <FieldLabel
            label="商户 RSA2 公钥"
            tip="仅使用 V2 RSA2 接口时需要填写；网关会用它验证下游商户发来的请求签名。"
          />
          <textarea
            v-model="form.rsaPublicKey"
            rows="3"
            placeholder="-----BEGIN PUBLIC KEY-----"
            class="input-base h-auto py-2 font-mono text-xs"
          />
        </div>

        <div>
          <FieldLabel label="备注" />
          <input v-model="form.remark" type="text" class="input-base" />
        </div>

        <div class="flex justify-end gap-2 pt-2">
          <button type="button" class="btn-secondary" @click="dialogOpen = false">取消</button>
          <button type="submit" class="btn-primary" :disabled="saving">保存</button>
        </div>
      </form>
    </UiDialog>

    <UiDialog v-model:open="keyDialogOpen" title="对接密钥与接口" max-width-class="max-w-xl">
      <div v-if="activeMerchant" class="space-y-4 text-sm">
        <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div class="min-w-0">
            <FieldLabel label="PID" />
            <div class="flex gap-1.5">
              <input readonly :value="activeMerchant.pid" class="input-base flex-1 min-w-0 font-mono text-xs" />
              <button type="button" class="btn-secondary px-2.5 shrink-0" aria-label="复制 PID" @click="copyText(activeMerchant.pid, ' PID')">
                <span class="i-lucide-copy text-3.5" />
              </button>
            </div>
          </div>
          <div class="min-w-0">
            <FieldLabel label="V1 MD5 密钥" />
            <div class="flex gap-1.5">
              <input
                readonly
                :value="revealedMd5Key || activeMerchant.md5KeyMasked"
                class="input-base flex-1 min-w-0 font-mono text-xs"
              />
              <button
                v-if="!revealedMd5Key"
                type="button"
                class="btn-secondary px-2.5 shrink-0"
                title="查看完整密钥"
                aria-label="查看 MD5 密钥"
                :disabled="revealingMd5"
                @click="revealMd5Key(activeMerchant)"
              >
                <span class="i-lucide-eye text-3.5" />
              </button>
              <button
                type="button"
                class="btn-secondary px-2.5 shrink-0"
                aria-label="复制 MD5 密钥"
                @click="copyMerchantMd5(activeMerchant)"
              >
                <span class="i-lucide-copy text-3.5" />
              </button>
              <button type="button" class="btn-secondary px-2.5 shrink-0" title="重置密钥" aria-label="重置密钥" @click="resetKey(activeMerchant, 'md5')">
                <span class="i-lucide-refresh-cw text-3.5" />
              </button>
            </div>
          </div>
        </div>

        <div>
          <div class="flex flex-wrap items-center justify-between gap-2 mb-1.5">
            <FieldLabel
              label="平台 RSA2 公钥 (V2 验签用)"
              tip="将此公钥填到下游商户系统的「平台公钥」配置里，用于验证网关返回的异步回调签名。"
              class="mb-0!"
            />
            <div class="flex gap-1.5 shrink-0">
              <button
                type="button"
                class="btn-ghost text-xs h-7"
                @click="copyText(activeMerchant.platformPublicKey, '平台公钥')"
              >
                复制
              </button>
              <button
                type="button"
                class="btn-ghost text-xs h-7"
                @click="resetKey(activeMerchant, 'rsa')"
              >
                重置
              </button>
            </div>
          </div>
          <textarea
            readonly
            :value="activeMerchant.platformPublicKey"
            rows="4"
            class="input-base h-auto py-2 font-mono text-xs"
          />
        </div>

        <div class="p-3 rounded-lg bg-zinc-50 dark:bg-zinc-950 border border-zinc-200/70 dark:border-zinc-800 space-y-1 text-xs font-mono text-zinc-600 dark:text-zinc-300 break-all">
          <div>V1 跳转支付：/submit.php</div>
          <div>V1 API 下单：/mapi.php</div>
          <div>V1 查单/退款：POST /api.php (请求体传递 pid/key/act)</div>
          <div>V2 统一接口：/api/pay/create · /api/pay/query · /api/pay/refund</div>
        </div>
      </div>
    </UiDialog>
  </div>
</template>
