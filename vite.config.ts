import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    host: '0.0.0.0',
    port: 3000,
    allowedHosts: true,
    // Em E2E não há HMR: evita conflito da porta de websocket com outra instância.
    hmr: process.env.E2E ? { port: 24679 } : undefined,
    // Arquivos de servidor, testes e documentação não são cliente: editá-los não deve
    // provocar "page reload" no navegador (isso deslogava o usuário ao trabalhar no backend).
    watch: {
      ignored: [
        '**/server.ts',
        '**/src/server/**',
        '**/src/**/__tests__/**',
        '**/e2e/**',
        '**/docs/**',
        '**/test-results/**',
        '**/playwright-report/**',
      ],
    },
  },
});
