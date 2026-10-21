import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { offlineShellPlugin } from './scripts/build/offline-shell-plugin';

export default defineConfig({
  plugins: [react(), offlineShellPlugin()],
  // The scanner does not follow new Worker(new URL(...)); a dependency found later is re-optimized while other e2e dev servers serve the shared cache.
  optimizeDeps: { entries: ['index.html', 'app/**/*.worker.ts'] },
  server: {
    proxy: {
      '/api': process.env.SPEELY_API_PROXY ?? 'http://127.0.0.1:8787',
      '/models': process.env.SPEELY_API_PROXY ?? 'http://127.0.0.1:8787',
    },
    headers: {
      'Cross-Origin-Opener-Policy': 'same-origin',
      'Cross-Origin-Embedder-Policy': 'require-corp',
    },
  },
  build: { chunkSizeWarningLimit: 1000 },
});
