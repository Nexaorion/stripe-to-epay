<script setup lang="ts">
defineProps<{
  tone?: 'info' | 'warn';
}>();
</script>

<template>
  <div
    class="flex items-start gap-2 px-3 py-2.5 rounded-lg text-xs leading-relaxed border"
    :class="
      tone === 'warn'
        ? 'bg-amber-50/80 border-amber-200 text-amber-900 dark:bg-amber-950/35 dark:border-amber-900/60 dark:text-amber-200'
        : 'bg-zinc-100/80 border-zinc-200 text-zinc-700 dark:bg-zinc-800/60 dark:border-zinc-700/80 dark:text-zinc-300'
    "
  >
    <span
      class="shrink-0 mt-0.5 text-3.5"
      :class="
        tone === 'warn'
          ? 'i-lucide-alert-triangle text-amber-600 dark:text-amber-400'
          : 'i-lucide-info text-zinc-500 dark:text-zinc-400'
      "
    />
    <div><slot /></div>
  </div>
</template>
