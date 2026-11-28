<script setup lang="ts">
import { ToastRoot, ToastTitle } from 'reka-ui';
import { toasts } from '../../composables/useToast';
</script>

<template>
  <ToastRoot
    v-for="item in toasts"
    :key="item.id"
    v-model:open="item.open"
    class="flex items-center gap-2.5 px-3.5 py-2.5 rounded-xl border text-sm shadow-lg bg-white dark:bg-zinc-900"
    :class="
      item.variant === 'error'
        ? 'border-red-200 text-red-700 dark:border-red-900/70 dark:text-red-300'
        : item.variant === 'success'
          ? 'border-emerald-200 text-emerald-800 dark:border-emerald-900/70 dark:text-emerald-300'
          : 'border-zinc-200 text-zinc-800 dark:border-zinc-800 dark:text-zinc-200'
    "
  >
    <span
      class="shrink-0 text-base"
      :class="
        item.variant === 'error'
          ? 'i-lucide-alert-circle text-red-500 dark:text-red-400'
          : item.variant === 'success'
            ? 'i-lucide-check-circle-2 text-emerald-500 dark:text-emerald-400'
            : 'i-lucide-info text-zinc-500 dark:text-zinc-400'
      "
    />
    <ToastTitle class="font-medium leading-snug">{{ item.title }}</ToastTitle>
  </ToastRoot>
</template>
