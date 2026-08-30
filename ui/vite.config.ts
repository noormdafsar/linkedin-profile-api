import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

export default defineConfig({
  plugins: [react(), tailwindcss()],
  build: {
    // Express serves this directory in production, so the UI and the API
    // share one origin and one deploy — no CORS, one URL to submit.
    outDir: 'dist',
    emptyOutDir: true,
  },
  server: {
    port: 5173,
    // In dev the API runs separately on 8080; proxying keeps the UI's fetch
    // calls same-origin so the code path is identical to production.
    proxy: {
      '/api': { target: 'http://localhost:8080', changeOrigin: true },
      '/health': { target: 'http://localhost:8080', changeOrigin: true },
      '/openapi.json': { target: 'http://localhost:8080', changeOrigin: true },
    },
  },
});
