import { ref } from 'vue';

const STORAGE_KEY = 'se_theme';

const isDark = ref(false);
let initialized = false;

function applyTheme(dark: boolean) {
  isDark.value = dark;
  if (typeof document !== 'undefined') {
    document.documentElement.classList.toggle('dark', dark);
  }
}

export function initTheme() {
  if (initialized || typeof window === 'undefined') return;
  initialized = true;
  const saved = localStorage.getItem(STORAGE_KEY);
  const dark =
    saved === 'dark'
      ? true
      : saved === 'light'
        ? false
        : window.matchMedia?.('(prefers-color-scheme: dark)').matches ?? false;
  applyTheme(dark);
}

export function useTheme() {
  initTheme();

  function setDark(dark: boolean) {
    applyTheme(dark);
    if (typeof window !== 'undefined') {
      localStorage.setItem(STORAGE_KEY, dark ? 'dark' : 'light');
    }
  }

  function toggleTheme() {
    setDark(!isDark.value);
  }

  return {
    isDark,
    setDark,
    toggleTheme,
  };
}
