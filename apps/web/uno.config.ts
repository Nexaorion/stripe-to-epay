import { defineConfig, presetIcons, presetWind3 } from 'unocss';

export default defineConfig({
  presets: [
    presetWind3({
      dark: 'class',
    }),
    presetIcons({
      scale: 1.1,
      extraProperties: {
        display: 'inline-block',
        'vertical-align': 'middle',
      },
    }),
  ],
  theme: {
    colors: {
      brand: {
        50: '#f8fafc',
        100: '#f1f5f9',
        200: '#e2e8f0',
        500: '#334155',
        600: '#1e293b',
        900: '#0f172a',
      },
    },
  },
  shortcuts: {
    'card-surface':
      'bg-white dark:bg-zinc-900 border border-zinc-200/90 dark:border-zinc-800 rounded-xl shadow-sm dark:shadow-none',
    'input-base':
      'block w-full min-w-0 max-w-full h-9 px-3 text-sm bg-white dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800 rounded-lg text-zinc-900 dark:text-zinc-100 placeholder:text-zinc-400 dark:placeholder:text-zinc-500 hover:border-zinc-300 dark:hover:border-zinc-700 focus:outline-none focus:ring-2 focus:ring-zinc-900/15 dark:focus:ring-zinc-100/20 focus:border-zinc-400 dark:focus:border-zinc-600 transition',
    'btn-primary':
      'inline-flex items-center justify-center gap-1.5 h-9 px-4 rounded-lg border-0 text-sm font-medium whitespace-nowrap bg-zinc-900 text-white hover:bg-zinc-800 active:bg-zinc-950 dark:bg-zinc-100 dark:text-zinc-950 dark:hover:bg-zinc-200 dark:active:bg-white disabled:opacity-45 disabled:pointer-events-none transition cursor-pointer',
    'btn-secondary':
      'inline-flex items-center justify-center gap-1.5 h-9 px-3.5 rounded-lg text-sm font-medium whitespace-nowrap bg-white dark:bg-zinc-900 text-zinc-700 dark:text-zinc-200 border border-zinc-200 dark:border-zinc-800 hover:bg-zinc-50 hover:border-zinc-300 dark:hover:bg-zinc-800/80 dark:hover:border-zinc-700 disabled:opacity-45 disabled:pointer-events-none transition cursor-pointer',
    'btn-danger':
      'inline-flex items-center justify-center gap-1.5 h-9 px-3.5 rounded-lg border-0 text-sm font-medium whitespace-nowrap bg-red-600 text-white hover:bg-red-700 dark:bg-red-600 dark:hover:bg-red-500 disabled:opacity-45 disabled:pointer-events-none transition cursor-pointer',
    'btn-ghost':
      'inline-flex items-center justify-center gap-1.5 h-8 px-2.5 rounded-lg border-0 bg-transparent text-sm whitespace-nowrap text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100 hover:bg-zinc-100 dark:hover:bg-zinc-800/80 disabled:opacity-45 disabled:pointer-events-none transition cursor-pointer',
  },
});
