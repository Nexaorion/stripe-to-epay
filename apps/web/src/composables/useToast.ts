import { ref } from 'vue';

export interface ToastItem {
  id: number;
  title: string;
  variant: 'default' | 'success' | 'error';
  open: boolean;
}

let nextId = 1;
export const toasts = ref<ToastItem[]>([]);

export function useToast() {
  const push = (title: string, variant: ToastItem['variant'] = 'default') => {
    const id = nextId++;
    toasts.value.push({ id, title, variant, open: true });
    setTimeout(() => {
      toasts.value = toasts.value.filter((t) => t.id !== id);
    }, 4000);
  };

  return {
    info: (title: string) => push(title, 'default'),
    success: (title: string) => push(title, 'success'),
    error: (title: string) => push(title, 'error'),
  };
}
