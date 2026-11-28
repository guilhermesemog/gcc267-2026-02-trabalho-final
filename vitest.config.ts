import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    // E2E pertence ao Playwright; unit/integration ficam em src/server/__tests__/.
    include: ['src/**/*.test.ts'],
  },
});
