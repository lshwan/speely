import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { offlineShellPlugin } from './scripts/build/offline-shell-plugin';
import {
  suiteAuthFieldsPlugin,
  suiteAuthFieldsVariable,
} from './scripts/build/suite-auth-fields-plugin';
import packageJson from './package.json' with { type: 'json' };

export default defineConfig({
  plugins: [
    suiteAuthFieldsPlugin(process.env[suiteAuthFieldsVariable]),
    react(),
    offlineShellPlugin(),
  ],
  // Sent as x-speely-client so server logs name the build behind a request.
  define: { 'import.meta.env.VITE_APP_VERSION': JSON.stringify(packageJson.version) },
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
