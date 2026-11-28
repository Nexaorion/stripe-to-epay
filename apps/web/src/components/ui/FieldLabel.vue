<script setup lang="ts">
import { TooltipContent, TooltipPortal, TooltipRoot, TooltipTrigger } from 'reka-ui';

defineProps<{
  label: string;
  tip?: string;
  required?: boolean;
}>();
</script>

<template>
  <div class="inline-flex items-center gap-1.5 text-sm font-medium text-zinc-700 dark:text-zinc-300 mb-1.5">
    <span>{{ label }}<span v-if="required" class="text-red-500 ml-0.5">*</span></span>
    <TooltipRoot v-if="tip">
      <TooltipTrigger as-child>
        <button
          type="button"
          class="inline-flex items-center justify-center text-zinc-400 hover:text-zinc-700 dark:hover:text-zinc-200 transition cursor-help bg-transparent border-0 p-0"
          :aria-label="tip"
        >
          <span class="i-lucide-info text-3.5" />
        </button>
      </TooltipTrigger>
      <TooltipPortal>
        <TooltipContent
          side="top"
          :side-offset="6"
          class="z-90 max-w-68 px-2.5 py-1.5 rounded-lg text-xs leading-relaxed bg-zinc-900 text-zinc-50 dark:bg-zinc-100 dark:text-zinc-900 shadow-lg"
        >
          {{ tip }}
        </TooltipContent>
      </TooltipPortal>
    </TooltipRoot>
  </div>
</template>
