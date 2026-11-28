import { defineConfig, devices } from '@playwright/test';

/**
 * E2E rodam em uma porta própria (3100) com servidor Fresco, sem interferir
 * na instância de desenvolvimento que o usuário mantém na porta 3000.
 */
export default defineConfig({
  testDir: './e2e',
  fullyParallel: false,
  workers: 1,
  timeout: 90_000,
  expect: { timeout: 10_000 },
  reporter: 'list',
  use: {
    baseURL: 'http://127.0.0.1:3100',
    trace: 'retain-on-failure',
    ...devices['Desktop Chrome'],
  },
  webServer: {
    command: 'E2E=1 PORT=3100 npm run dev',
    url: 'http://127.0.0.1:3100/api/health',
    reuseExistingServer: false,
    timeout: 120_000,
  },
});
