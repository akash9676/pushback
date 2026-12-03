import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { fileURLToPath } from 'node:url';

const backend = (f: string) => fileURLToPath(new URL(`./src/api/${f}`, import.meta.url));

// `--mode demo` builds the GitHub Pages version: no server, everything runs in the browser.
// `--mode cloud` builds Pushback Cloud: Convex + WorkOS AuthKit (needs VITE_CONVEX_URL, VITE_WORKOS_CLIENT_ID).
// The default build is the self-hosted app, served by apps/api.
export default defineConfig(({ mode }) => ({
  // Relative base for static hosting (GitHub Pages serves the demo at /pushback/ and the cloud app at /pushback/app/).
  base: mode === 'demo' || mode === 'cloud' ? './' : '/',
  plugins: [react(), tailwindcss()],
  resolve: { alias: { '@backend': backend(mode === 'cloud' ? 'backend.cloud.tsx' : 'backend.tsx') } },
  build: {
    outDir: mode === 'demo' ? 'dist-demo' : mode === 'cloud' ? 'dist-cloud' : 'dist',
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
