<script setup lang="ts">
import { onMounted, ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { api } from '../../api/client';
import { setAuthState } from '../../router';

const route = useRoute();
const router = useRouter();
const siteName = ref('Stripe Epay');
const mobileNavOpen = ref(false);
const isDark = ref(false);

const navItems = [
  { to: '/admin', name: 'admin-dashboard', label: '概览', icon: 'i-lucide-layout-dashboard' },
  { to: '/admin/orders', name: 'admin-orders', label: '订单', icon: 'i-lucide-receipt' },
  { to: '/admin/merchants', name: 'admin-merchants', label: '商户', icon: 'i-lucide-store' },
  { to: '/admin/fee-rules', name: 'admin-fee-rules', label: '手续费规则', icon: 'i-lucide-percent' },
  { to: '/admin/stripe', name: 'admin-stripe', label: 'Stripe 设置', icon: 'i-lucide-credit-card' },
  { to: '/admin/logs', name: 'admin-logs', label: '通知日志', icon: 'i-lucide-scroll-text' },
  { to: '/admin/settings', name: 'admin-settings', label: '安全与设置', icon: 'i-lucide-shield-check' },
];

function toggleTheme() {
  isDark.value = !isDark.value;
  document.documentElement.classList.toggle('dark', isDark.value);
  localStorage.setItem('se_theme', isDark.value ? 'dark' : 'light');
}

async function logout() {
  await api.post('/api/admin/auth/logout').catch(() => {});
  setAuthState(false);
  await router.replace('/admin/login');
}

onMounted(async () => {
  const saved = localStorage.getItem('se_theme');
  isDark.value = saved === 'dark';
  document.documentElement.classList.toggle('dark', isDark.value);

  try {
    const me = await api.get<{ siteName: string }>('/api/admin/auth/me');
    siteName.value = me.siteName;
  } catch {
    // Handled by router guard.
  }
});
</script>

<template>
  <div class="min-h-screen flex bg-zinc-50 dark:bg-zinc-950 text-zinc-900 dark:text-zinc-100">
    <aside class="hidden md:flex md:w-58 shrink-0 flex-col border-r border-zinc-200/80 dark:border-zinc-800 bg-white dark:bg-zinc-900/80 p-3">
      <div class="flex items-center gap-2.5 px-2.5 py-2 mb-4">
        <div class="w-7.5 h-7.5 rounded-lg bg-zinc-900 dark:bg-zinc-100 text-white dark:text-zinc-900 grid place-items-center font-bold text-xs">
          S
        </div>
        <span class="font-semibold text-sm truncate">{{ siteName }}</span>
      </div>

      <nav class="flex-1 flex flex-col gap-0.5">
        <RouterLink
          v-for="item in navItems"
          :key="item.to"
          :to="item.to"
          class="flex items-center gap-2.5 px-2.5 py-2 rounded-lg text-sm font-medium no-underline transition"
          :class="
            route.name === item.name
              ? 'bg-zinc-900 text-white dark:bg-zinc-100 dark:text-zinc-950'
              : 'text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100 hover:bg-zinc-100 dark:hover:bg-zinc-800/80'
          "
        >
          <span :class="[item.icon, 'text-4']" />
          <span>{{ item.label }}</span>
        </RouterLink>
      </nav>

      <div class="pt-3 mt-3 border-t border-zinc-100 dark:border-zinc-800 flex items-center justify-between gap-1">
        <button type="button" class="btn-ghost" @click="toggleTheme">
          <span :class="isDark ? 'i-lucide-sun' : 'i-lucide-moon'" />
          <span>{{ isDark ? '浅色' : '深色' }}</span>
        </button>
        <button type="button" class="btn-ghost text-red-600 dark:text-red-400" @click="logout">
          <span class="i-lucide-log-out" />
          <span>退出</span>
        </button>
      </div>
    </aside>

    <div class="flex-1 min-w-0 flex flex-col">
      <header class="md:hidden flex items-center justify-between px-4 h-13 border-b border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900">
        <span class="font-semibold text-sm">{{ siteName }}</span>
        <button type="button" class="btn-ghost" @click="mobileNavOpen = !mobileNavOpen">
          <span class="i-lucide-menu text-5" />
        </button>
      </header>

      <div
        v-if="mobileNavOpen"
        class="md:hidden border-b border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 p-2 flex flex-wrap gap-1"
      >
        <RouterLink
          v-for="item in navItems"
          :key="item.to"
          :to="item.to"
          class="px-3 py-1.5 rounded-lg text-xs font-medium no-underline"
          :class="route.name === item.name ? 'bg-zinc-900 text-white' : 'text-zinc-600 dark:text-zinc-300'"
          @click="mobileNavOpen = false"
        >
          {{ item.label }}
        </RouterLink>
        <button type="button" class="px-3 py-1.5 text-xs text-red-600 bg-transparent border-0" @click="logout">
          退出
        </button>
      </div>

      <main class="flex-1 p-5 md:p-7 max-w-6xl w-full mx-auto">
        <RouterView />
      </main>
    </div>
  </div>
</template>
