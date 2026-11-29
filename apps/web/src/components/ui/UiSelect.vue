<script setup lang="ts">
import {
  SelectContent,
  SelectItem,
  SelectItemIndicator,
  SelectItemText,
  SelectPortal,
  SelectRoot,
  SelectTrigger,
  SelectValue,
  SelectViewport,
} from 'reka-ui';

export interface SelectOption {
  value: string;
  label: string;
}

const model = defineModel<string>({ required: true });
defineProps<{
  options: SelectOption[];
  placeholder?: string;
}>();
</script>

<template>
  <SelectRoot v-model="model">
    <SelectTrigger
      class="w-full min-w-0 max-w-full h-9 px-3 inline-flex items-center justify-between gap-2 text-sm bg-white dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800 hover:border-zinc-300 dark:hover:border-zinc-700 rounded-lg text-zinc-900 dark:text-zinc-100 data-[placeholder]:text-zinc-400 dark:data-[placeholder]:text-zinc-500 focus:outline-none focus:ring-2 focus:ring-zinc-900/15 dark:focus:ring-zinc-100/20 focus:border-zinc-400 dark:focus:border-zinc-600 transition cursor-pointer"
    >
      <SelectValue :placeholder="placeholder || '请选择'" class="truncate text-left min-w-0" />
      <span class="i-lucide-chevron-down text-zinc-400 dark:text-zinc-500 shrink-0 text-4" />
    </SelectTrigger>
    <SelectPortal>
      <SelectContent
        position="popper"
        :side-offset="4"
        class="z-90 min-w-[var(--reka-select-trigger-width)] max-w-[calc(100vw-2rem)] max-h-64 overflow-hidden rounded-lg border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 text-zinc-900 dark:text-zinc-100 shadow-lg"
      >
        <SelectViewport class="p-1">
          <SelectItem
            v-for="opt in options"
            :key="opt.value"
            :value="opt.value"
            class="relative flex items-center justify-between gap-2 px-2.5 py-1.5 text-sm rounded-md cursor-pointer outline-none select-none text-zinc-700 dark:text-zinc-200 data-[highlighted]:bg-zinc-100 dark:data-[highlighted]:bg-zinc-800 data-[highlighted]:text-zinc-950 dark:data-[highlighted]:text-zinc-50 data-[state=checked]:font-medium"
          >
            <SelectItemText>{{ opt.label }}</SelectItemText>
            <SelectItemIndicator>
              <span class="i-lucide-check text-3.5 text-zinc-900 dark:text-zinc-100" />
            </SelectItemIndicator>
          </SelectItem>
        </SelectViewport>
      </SelectContent>
    </SelectPortal>
  </SelectRoot>
</template>
