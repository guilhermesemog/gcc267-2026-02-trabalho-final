import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    // E2E pertence ao Playwright; unit/integration ficam em src/server/__tests__/.
    include: ['src/**/*.test.ts'],
    coverage: {
      // RNF-08 / ADR-016: relatório e gate sobre as regras de domínio.
      provider: 'v8',
      include: ['src/server/contexts/**', 'src/server/saga/**'],
      reporter: ['text', 'html', 'lcov'],
      thresholds: {
        'src/server/contexts/**': {
          lines: 70,
          functions: 70,
          branches: 70,
          statements: 70,
        },
        'src/server/saga/**': {
          lines: 70,
          functions: 70,
          branches: 70,
          statements: 70,
        },
      },
    },
  },
});
