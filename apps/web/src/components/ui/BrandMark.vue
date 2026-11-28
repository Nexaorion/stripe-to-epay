<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { useSiteBranding } from '../../composables/useSiteBranding';

const props = withDefaults(
  defineProps<{
    size?: 'sm' | 'md' | 'lg';
    /** Pass a string to preview a specific icon URL, null to force the default icon, or omit to follow site settings. */
    iconUrl?: string | null;
    /** Force light or dark fallback badge colors when rendering inside a fixed-theme preview card. */
    surface?: 'auto' | 'light' | 'dark';
  }>(),
  {
    size: 'md',
    iconUrl: undefined,
    surface: 'auto',
  },
);

const { activeIconUrl } = useSiteBranding();
const imgFailed = ref(false);

const resolvedIconUrl = computed(() => {
  if (props.iconUrl !== undefined) {
    return (props.iconUrl ?? '').trim();
  }
  return activeIconUrl.value.trim();
});

watch(resolvedIconUrl, () => {
  imgFailed.value = false;
});

const sizeClass = computed(() =>
  props.size === 'sm'
    ? 'w-7.5 h-7.5 rounded-lg'
    : props.size === 'lg'
      ? 'w-10 h-10 rounded-xl'
      : 'w-8 h-8 rounded-lg',
);

const fallbackSurfaceClass = computed(() => {
  if (props.surface === 'light') return 'bg-zinc-900 text-white';
  if (props.surface === 'dark') return 'bg-zinc-100 text-zinc-950';
  return 'bg-zinc-900 dark:bg-zinc-100 text-white dark:text-zinc-950';
});
</script>

<template>
  <div
    v-if="resolvedIconUrl && !imgFailed"
    class="shrink-0 grid place-items-center overflow-hidden"
    :class="sizeClass"
    aria-hidden="true"
  >
    <img
      :src="resolvedIconUrl"
      alt=""
      class="w-full h-full object-contain block"
      @error="imgFailed = true"
    />
  </div>
  <div
    v-else
    class="shrink-0 grid place-items-center"
    :class="[sizeClass, fallbackSurfaceClass]"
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
