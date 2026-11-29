<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { api } from '../../api/client';
import BrandMark from '../ui/BrandMark.vue';
import { useSiteBranding } from '../../composables/useSiteBranding';
import { useTheme } from '../../composables/useTheme';
import { setAuthState } from '../../router';

const route = useRoute();
const router = useRouter();
const { isDark, toggleTheme } = useTheme();
const { branding } = useSiteBranding();
const siteName = computed(() => branding.value.siteName || 'Stripe Epay');
const mobileSidebarOpen = ref(false);

const navItems = [
  { to: '/admin', name: 'admin-dashboard', label: '概览', icon: 'i-lucide-layout-dashboard' },
  { to: '/admin/orders', name: 'admin-orders', label: '订单', icon: 'i-lucide-receipt' },
  { to: '/admin/merchants', name: 'admin-merchants', label: '商户', icon: 'i-lucide-store' },
  { to: '/admin/fee-rules', name: 'admin-fee-rules', label: '手续费规则', icon: 'i-lucide-percent' },
  { to: '/admin/stripe', name: 'admin-stripe', label: 'Stripe 设置', icon: 'i-lucide-credit-card' },
  { to: '/admin/logs', name: 'admin-logs', label: '通知日志', icon: 'i-lucide-scroll-text' },
  { to: '/admin/settings', name: 'admin-settings', label: '安全与设置', icon: 'i-lucide-shield-check' },
];

const currentSectionLabel = computed(
  () => navItems.find((item) => item.name === route.name)?.label ?? '',
);

function closeMobileSidebar() {
  mobileSidebarOpen.value = false;
}

function handleKeydown(ev: KeyboardEvent) {
  if (ev.key === 'Escape' && mobileSidebarOpen.value) {
    closeMobileSidebar();
  }
}

let desktopMediaQuery: MediaQueryList | null = null;
function handleDesktopMediaChange(ev: MediaQueryListEvent) {
  if (ev.matches && mobileSidebarOpen.value) {
    closeMobileSidebar();
  }
}

watch(
  () => route.fullPath,
  () => {
    closeMobileSidebar();
  },
);

watch(mobileSidebarOpen, (open) => {
  if (typeof document === 'undefined') return;
  document.body.style.overflow = open ? 'hidden' : '';
});

onMounted(() => {
  window.addEventListener('keydown', handleKeydown);
  desktopMediaQuery = window.matchMedia('(min-width: 768px)');
  desktopMediaQuery.addEventListener('change', handleDesktopMediaChange);
});

onBeforeUnmount(() => {
  window.removeEventListener('keydown', handleKeydown);
  desktopMediaQuery?.removeEventListener('change', handleDesktopMediaChange);
  if (typeof document !== 'undefined') {
    document.body.style.overflow = '';
  }
});

async function logout() {
  closeMobileSidebar();
  await api.post('/api/admin/auth/logout').catch(() => {});
  setAuthState(false);
  await router.replace('/admin/login');
}
</script>

<template>
  <div class="min-h-screen flex bg-zinc-50 dark:bg-zinc-950 text-zinc-900 dark:text-zinc-100">
    <!-- Desktop persistent sidebar -->
    <aside
      class="hidden md:flex md:sticky md:top-0 md:h-screen md:w-58 shrink-0 flex-col border-r border-zinc-200/80 dark:border-zinc-800 bg-white dark:bg-zinc-900/90 p-3"
    >
      <div class="flex items-center gap-2.5 px-2.5 py-2 mb-4">
        <BrandMark size="sm" />
        <span class="font-semibold text-sm truncate">{{ siteName }}</span>
      </div>

      <nav class="flex-1 overflow-y-auto flex flex-col gap-0.5">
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
          <span :class="[item.icon, 'text-4 shrink-0']" />
          <span class="truncate">{{ item.label }}</span>
        </RouterLink>
      </nav>

      <div class="pt-3 mt-3 border-t border-zinc-100 dark:border-zinc-800 flex items-center justify-between gap-1">
        <button type="button" class="btn-ghost" @click="toggleTheme">
          <span :class="isDark ? 'i-lucide-sun text-4' : 'i-lucide-moon text-4'" />
          <span>{{ isDark ? '浅色' : '深色' }}</span>
        </button>
        <button
          type="button"
          class="btn-ghost text-red-600 dark:text-red-400 hover:text-red-700 dark:hover:text-red-300 hover:bg-red-50 dark:hover:bg-red-950/40"
          @click="logout"
        >
          <span class="i-lucide-log-out text-4" />
          <span>退出</span>
        </button>
      </div>
    </aside>

    <!-- Mobile slide-over sidebar drawer -->
    <Teleport to="body">
      <Transition name="se-backdrop">
        <div
          v-if="mobileSidebarOpen"
          class="fixed inset-0 z-50 md:hidden bg-black/45 dark:bg-black/65 backdrop-blur-2px"
          aria-hidden="true"
          @click="closeMobileSidebar"
        />
      </Transition>

      <Transition name="se-drawer">
        <aside
          v-if="mobileSidebarOpen"
          role="dialog"
          aria-modal="true"
          aria-label="导航侧边栏"
          class="fixed inset-y-0 left-0 z-60 md:hidden w-[min(17.5rem,82vw)] flex flex-col border-r border-zinc-200/80 dark:border-zinc-800 bg-white dark:bg-zinc-900 text-zinc-900 dark:text-zinc-100 shadow-2xl p-3"
        >
          <div class="flex items-center justify-between gap-2 px-2 py-1.5 mb-3">
            <div class="flex items-center gap-2.5 min-w-0">
              <BrandMark size="sm" />
              <span class="font-semibold text-sm truncate">{{ siteName }}</span>
            </div>
            <button
              type="button"
              class="btn-ghost w-8 h-8 px-0 shrink-0"
              aria-label="关闭侧边栏"
              @click="closeMobileSidebar"
            >
              <span class="i-lucide-x text-4.5" />
            </button>
          </div>

          <nav class="flex-1 overflow-y-auto flex flex-col gap-1">
            <RouterLink
              v-for="item in navItems"
              :key="item.to"
              :to="item.to"
              class="flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm font-medium no-underline transition"
              :class="
                route.name === item.name
                  ? 'bg-zinc-900 text-white dark:bg-zinc-100 dark:text-zinc-950'
                  : 'text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100 hover:bg-zinc-100 dark:hover:bg-zinc-800/80'
              "
              @click="closeMobileSidebar"
            >
              <span :class="[item.icon, 'text-4.5 shrink-0']" />
              <span class="truncate">{{ item.label }}</span>
            </RouterLink>
          </nav>

          <div
            class="pt-3 mt-3 border-t border-zinc-100 dark:border-zinc-800 flex items-center justify-between gap-1 pb-[env(safe-area-inset-bottom)]"
          >
            <button type="button" class="btn-ghost" @click="toggleTheme">
              <span :class="isDark ? 'i-lucide-sun text-4' : 'i-lucide-moon text-4'" />
              <span>{{ isDark ? '浅色' : '深色' }}</span>
            </button>
            <button
              type="button"
              class="btn-ghost text-red-600 dark:text-red-400 hover:text-red-700 dark:hover:text-red-300 hover:bg-red-50 dark:hover:bg-red-950/40"
              @click="logout"
            >
              <span class="i-lucide-log-out text-4" />
              <span>退出</span>
            </button>
          </div>
        </aside>
      </Transition>
    </Teleport>

    <div class="flex-1 min-w-0 flex flex-col">
      <!-- Mobile top bar with left sidebar trigger -->
      <header
        class="md:hidden sticky top-0 z-30 flex items-center justify-between gap-2 px-3 h-13 border-b border-zinc-200/90 dark:border-zinc-800 bg-white/95 dark:bg-zinc-900/95 backdrop-blur-sm"
      >
        <div class="flex items-center gap-2 min-w-0">
          <button
            type="button"
            class="btn-ghost w-9 h-9 px-0 shrink-0"
            aria-label="打开侧边栏"
            :aria-expanded="mobileSidebarOpen"
            @click="mobileSidebarOpen = true"
          >
            <span class="i-lucide-panel-left text-5" />
          </button>
          <BrandMark size="sm" />
          <div class="flex items-center gap-1.5 min-w-0">
            <span class="font-semibold text-sm truncate">{{ siteName }}</span>
            <span v-if="currentSectionLabel" class="text-zinc-300 dark:text-zinc-700 shrink-0">/</span>
            <span v-if="currentSectionLabel" class="text-xs text-zinc-500 dark:text-zinc-400 truncate">
              {{ currentSectionLabel }}
            </span>
          </div>
        </div>
        <button
          type="button"
          class="btn-ghost w-9 h-9 px-0 shrink-0"
          :aria-label="isDark ? '切换到浅色模式' : '切换到深色模式'"
          @click="toggleTheme"
        >
          <span :class="isDark ? 'i-lucide-sun text-4.5' : 'i-lucide-moon text-4.5'" />
        </button>
      </header>

      <main class="flex-1 min-w-0 w-full max-w-6xl mx-auto px-4 py-4 sm:px-5 sm:py-5 md:p-7">
        <RouterView />
      </main>
    </div>
  </div>
</template>

<style scoped>
.se-backdrop-enter-active,
.se-backdrop-leave-active {
  transition: opacity 0.2s ease;
}
.se-backdrop-enter-from,
.se-backdrop-leave-to {
  opacity: 0;
}

.se-drawer-enter-active,
.se-drawer-leave-active {
  transition: transform 0.24s cubic-bezier(0.22, 1, 0.36, 1);
}
.se-drawer-enter-from,
.se-drawer-leave-to {
  transform: translateX(-100%);
}
</style>
