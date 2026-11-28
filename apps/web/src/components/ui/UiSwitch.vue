<script setup lang="ts">
import { SwitchRoot, SwitchThumb } from 'reka-ui';

const model = defineModel<boolean>({ required: true });
defineProps<{ disabled?: boolean }>();
</script>

<template>
  <SwitchRoot
    v-model="model"
    :disabled="disabled"
    class="relative inline-flex h-5.5 w-10 shrink-0 items-center rounded-full border-0 p-0 transition-colors cursor-pointer bg-zinc-200 dark:bg-zinc-700 data-[state=checked]:bg-zinc-900 dark:data-[state=checked]:bg-emerald-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-zinc-900/20 dark:focus-visible:ring-zinc-100/25 disabled:opacity-45 disabled:pointer-events-none"
  >
    <SwitchThumb
      class="block h-4.5 w-4.5 rounded-full bg-white shadow-sm transition-transform translate-x-0.5 data-[state=checked]:translate-x-5"
    />
  </SwitchRoot>
</template>
