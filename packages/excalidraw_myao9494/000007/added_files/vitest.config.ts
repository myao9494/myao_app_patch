import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'jsdom',
    globals: true,
    setupFiles: ['./test-setup.ts'],
    // e2e/ と各プラグインの e2e/ は Playwright で実行する（npm run test:e2e）
    exclude: ['**/node_modules/**', '**/e2e/**'],
  },
});