/**
 * Vite builds the React site (web/index.html → dist/web). esbuild still builds the server,
 * the extension and the tests (scripts/build.mjs drives both).
 *
 * In development, Vite serves the React pages with hot reload and forwards everything else
 * (API, WebSocket, hosted videos, legacy pages not migrated yet) to the Node server.
 */
import path from 'node:path';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig, type Plugin } from 'vite';
import { CSP_NONCE_PLACEHOLDER, isAppRoute } from '../shared/app-routes.ts';

const root = import.meta.dirname;

/**
 * Sonner injects its stylesheet with a <style> tag when it loads, which our CSP blocks
 * (no 'unsafe-inline', and Sonner has no nonce option). The same CSS ships as
 * sonner/dist/styles.css, imported in globals.css; this plugin turns the injection off.
 */
function sonnerWithoutInlineStyle(): Plugin {
  const marker = 'function __insertCSS(code) {';
  return {
    name: 'mellon:sonner-without-inline-style',
    transform(code, id) {
      if (!/[\\/]sonner[\\/]dist[\\/]/.test(id) || !code.includes(marker)) return;
      return { code: code.replace(marker, `${marker} return;`), map: null };
    },
  };
}
const backend = `http://localhost:${process.env.BACKEND_PORT ?? 3000}`;

export default defineConfig({
  root,
  plugins: [react(), tailwindcss(), sonnerWithoutInlineStyle()],
  html: { cspNonce: CSP_NONCE_PLACEHOLDER },
  resolve: {
    alias: [
      { find: '@', replacement: path.join(root, 'src') },
      // shadcn/ui components import `cn` from the "cn" package: give them our instance,
      // configured with the DESIGN.md font sizes (see src/lib/utils.ts). Exact match only.
      { find: /^cn$/, replacement: path.join(root, 'src/lib/utils.ts') },
    ],
  },
  // web/public still holds the legacy pages; scripts/build.mjs copies it.
  publicDir: false,
  build: {
    outDir: path.join(root, '../dist/web'),
    emptyOutDir: false, // dist/web also receives the legacy pages and the extension zips
    target: ['chrome111', 'firefox128', 'safari16.4'], // Tailwind v4's own browser floor
    sourcemap: true,
  },
  server: {
    host: process.env.HOST ?? 'localhost',
    port: Number(process.env.VITE_PORT ?? 5173), // PORT is the Node server's
    strictPort: true,
    proxy: {
      '/ws': { target: backend, ws: true },
      // Everything that is neither a Vite module nor a React page goes to Node.
      '^/(?!@|src/|node_modules/|index\\.html)': {
        target: backend,
        bypass: (req) => {
          const pathname = new URL(req.url ?? '/', 'http://x').pathname;
          if (isAppRoute(pathname)) return '/index.html';
        },
      },
    },
  },
});
