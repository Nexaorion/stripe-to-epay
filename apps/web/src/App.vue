<script setup lang="ts">
import { ToastProvider, ToastViewport, TooltipProvider } from 'reka-ui';
import UiToastHost from './components/ui/UiToastHost.vue';
</script>

<template>
  <TooltipProvider :delay-duration="150">
    <ToastProvider :duration="3500">
      <RouterView />
      <UiToastHost />
      <ToastViewport class="fixed bottom-4 right-4 z-100 flex flex-col gap-2 w-84 max-w-[92vw] outline-none" />
    </ToastProvider>
  </TooltipProvider>
</template>
