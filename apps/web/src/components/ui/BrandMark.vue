<script setup lang="ts">
withDefaults(
  defineProps<{
    size?: 'sm' | 'md' | 'lg';
  }>(),
  {
    size: 'md',
  },
);
</script>

<template>
  <div
    class="shrink-0 grid place-items-center bg-zinc-900 dark:bg-zinc-100 text-white dark:text-zinc-950"
    :class="
      size === 'sm'
        ? 'w-7.5 h-7.5 rounded-lg'
        : size === 'lg'
          ? 'w-10 h-10 rounded-xl'
          : 'w-8 h-8 rounded-lg'
    "
    aria-hidden="true"
  >
    <svg
      viewBox="0 0 24 24"
      fill="none"
      class="block"
      :class="size === 'sm' ? 'w-4 h-4' : size === 'lg' ? 'w-5 h-5' : 'w-4.5 h-4.5'"
    >
      <path
        d="M5 9h14l-3.5-3.5M19 15H5l3.5 3.5"
        stroke="currentColor"
        stroke-width="2.1"
        stroke-linecap="round"
        stroke-linejoin="round"
      />
    </svg>
  </div>
</template>
