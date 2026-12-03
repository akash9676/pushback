import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

// `--mode demo` builds the GitHub Pages version: no server, everything runs in the browser.
export default defineConfig(({ mode }) => ({
  base: mode === 'demo' ? './' : '/',
  plugins: [react(), tailwindcss()],
  build: {
    outDir: mode === 'demo' ? 'dist-demo' : 'dist',
    target: 'es2022',
    sourcemap: false,
    rollupOptions: {
      output: {
        // Long-lived vendor chunks: app updates don't make people re-download React and Motion.
        manualChunks(id) {
          if (/node_modules[\/](react|react-dom|scheduler|react-router|@tanstack)[\/]/.test(id)) return 'vendor';
        },
      },
    },
  },
  server: {
    port: 5173,
    proxy: { '/api': 'http://localhost:8080', '/cal': 'http://localhost:8080' },
  },
}));
