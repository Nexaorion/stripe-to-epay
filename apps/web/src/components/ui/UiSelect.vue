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
      class="w-full h-9 px-3 inline-flex items-center justify-between gap-2 text-sm bg-white dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800 rounded-lg text-zinc-900 dark:text-zinc-100 focus:outline-none focus:ring-2 focus:ring-zinc-900/15 cursor-pointer"
    >
      <SelectValue :placeholder="placeholder || '请选择'" class="truncate" />
      <span class="i-lucide-chevron-down text-zinc-400 shrink-0" />
    </SelectTrigger>
    <SelectPortal>
      <SelectContent
        position="popper"
        :side-offset="4"
        class="z-90 min-w-[var(--reka-select-trigger-width)] max-h-64 overflow-hidden rounded-lg border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 shadow-lg"
      >
        <SelectViewport class="p-1">
          <SelectItem
            v-for="opt in options"
            :key="opt.value"
            :value="opt.value"
            class="relative flex items-center justify-between gap-2 px-2.5 py-1.5 text-sm rounded-md cursor-pointer outline-none text-zinc-800 dark:text-zinc-200 data-[highlighted]:bg-zinc-100 dark:data-[highlighted]:bg-zinc-800"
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
