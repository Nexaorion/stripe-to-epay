<script setup lang="ts">
import { computed } from 'vue';
import { useRoute } from 'vue-router';
import { useSiteBranding } from '../../composables/useSiteBranding';
import { useTheme } from '../../composables/useTheme';

const props = withDefaults(
  defineProps<{
    showHomeLink?: boolean;
  }>(),
  {
    showHomeLink: true,
  },
);

const route = useRoute();
const { isDark, toggleTheme } = useTheme();
const { branding } = useSiteBranding();

const canReturnHome = computed(
  () => props.showHomeLink && branding.value.rootPageMode === 'landing' && route.path !== '/',
);
</script>

<template>
  <div class="min-h-screen bg-zinc-50 dark:bg-zinc-950 text-zinc-900 dark:text-zinc-100 flex flex-col">
    <header class="w-full max-w-4xl mx-auto px-5 h-14 flex items-center justify-end">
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

    <main class="flex-1 flex items-center justify-center px-4 pb-16">
      <div class="card-surface w-full max-w-sm p-7 sm:p-8 text-center">
        <div
          class="inline-flex items-center justify-center px-2.5 py-1 rounded-md bg-zinc-100 dark:bg-zinc-800/80 text-xs font-mono font-semibold text-zinc-500 dark:text-zinc-400 mb-4"
        >
          404
        </div>
        <h1 class="text-lg font-semibold tracking-tight text-zinc-900 dark:text-zinc-50">
          页面不存在
        </h1>
        <p class="mt-2 text-xs leading-relaxed text-zinc-500 dark:text-zinc-400">
          您访问的地址可能已变更、失效或不存在。
        </p>
        <div v-if="canReturnHome" class="mt-6">
          <RouterLink to="/" class="btn-secondary no-underline">
            <span class="i-lucide-arrow-left text-3.5" />
            <span>返回首页</span>
          </RouterLink>
        </div>
      </div>
    </main>
  </div>
</template>
