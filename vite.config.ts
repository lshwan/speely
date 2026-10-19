import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import {offlineShellPlugin} from './scripts/build/offline-shell-plugin';
export default defineConfig({
  plugins: [react(),offlineShellPlugin()],
  server: { proxy: { '/api': process.env.SPEELY_API_PROXY ?? 'http://127.0.0.1:8787', '/models': process.env.SPEELY_API_PROXY ?? 'http://127.0.0.1:8787' },
    headers: { 'Cross-Origin-Opener-Policy': 'same-origin', 'Cross-Origin-Embedder-Policy': 'require-corp' } },
  build: { chunkSizeWarningLimit: 1000 },
});
