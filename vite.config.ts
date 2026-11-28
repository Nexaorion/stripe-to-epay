import { fileURLToPath, URL } from 'node:url';
import { defineConfig } from 'vite-plus';

export default defineConfig({
  resolve: {
    alias: {
      '@stripe-to-epay/shared': fileURLToPath(new URL('./packages/shared/src/index.ts', import.meta.url)),
    },
  },
  fmt: {
    singleQuote: true,
    semi: true,
    printWidth: 100,
  },
  lint: {
    plugins: ['typescript'],
    rules: {
      'no-console': ['warn', { allow: ['info', 'warn', 'error'] }],
    },
    overrides: [
      {
        files: ['apps/server/**'],
        env: { node: true },
        rules: {
          'no-console': 'off',
        },
      },
      {
        files: ['**/*.test.ts'],
        plugins: ['vitest'],
        rules: {
          'typescript/no-explicit-any': 'off',
        },
      },
    ],
  },
  test: {
    include: ['packages/*/src/**/*.test.ts', 'apps/*/src/**/*.test.ts'],
  },
});
