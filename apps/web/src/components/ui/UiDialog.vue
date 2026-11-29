<script setup lang="ts">
import {
  DialogClose,
  DialogContent,
  DialogOverlay,
  DialogPortal,
  DialogRoot,
  DialogTitle,
} from 'reka-ui';

const open = defineModel<boolean>('open', { required: true });
defineProps<{
  title: string;
  maxWidthClass?: string;
}>();
</script>

<template>
  <DialogRoot v-model:open="open">
    <DialogPortal>
      <DialogOverlay class="fixed inset-0 z-70 bg-black/45 dark:bg-black/70 backdrop-blur-2px" />
      <DialogContent
        class="fixed left-1/2 top-1/2 z-80 -translate-x-1/2 -translate-y-1/2 w-[calc(100vw-2rem)] sm:w-[92vw] max-h-[88dvh] overflow-y-auto overflow-x-hidden rounded-2xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 text-zinc-900 dark:text-zinc-100 p-4 sm:p-5 shadow-2xl focus:outline-none"
        :class="maxWidthClass || 'max-w-lg'"
      >
        <div class="flex items-center justify-between gap-3 mb-4">
          <DialogTitle class="text-base font-semibold text-zinc-900 dark:text-zinc-100 min-w-0 truncate">
            {{ title }}
          </DialogTitle>
          <DialogClose as-child>
            <button
              type="button"
              class="inline-flex items-center justify-center w-7 h-7 rounded-lg text-zinc-400 hover:text-zinc-700 dark:hover:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-zinc-800 bg-transparent border-0 transition cursor-pointer"
              aria-label="关闭"
            >
              <span class="i-lucide-x text-4" />
            </button>
          </DialogClose>
        </div>
        <slot />
      </DialogContent>
    </DialogPortal>
  </DialogRoot>
</template>
