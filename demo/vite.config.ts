import fs from 'node:fs';
import path from 'node:path';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

const root = path.resolve(import.meta.dirname, '..');
const assetsDir = path.join(root, 'assets');
const distWorker = path.join(root, 'dist', 'geometry.worker.js');
const pdfjsWorker = path.join(root, 'node_modules', 'pdfjs-dist', 'build', 'pdf.worker.mjs');

/**
 * Strict production CSP — unchanged, zero 'unsafe-eval', zero 'unsafe-inline', zero data: in connect-src.
 */
const PRODUCTION_CSP =
  "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self' blob:; connect-src 'self'; style-src 'self'; img-src 'self' blob: data:;";

/**
 * Development-server-only CSP:
 * Vite's `@vitejs/plugin-react` injects an inline module preamble for React Refresh and
 * Vite's dev CSS HMR injects inline `<style>` elements. Allowing the exact React Refresh
 * preamble SHA-256 hash (no blanket `'unsafe-inline'` in `script-src`) keeps dev strict while
 * letting React mount cleanly in dev mode. Production preview & builds enforce `PRODUCTION_CSP`.
 */
const VITE_REACT_REFRESH_PREAMBLE_HASH = "'sha256-Z2/iFzh9VMlVkEOar1f/oSHWwQk3ve1qk/C2WdsC4Xk='";
const DEV_CSP = `default-src 'self'; script-src 'self' 'wasm-unsafe-eval' ${VITE_REACT_REFRESH_PREAMBLE_HASH}; worker-src 'self' blob:; connect-src 'self' ws://127.0.0.1:* ws://localhost:*; style-src 'self' 'unsafe-inline'; img-src 'self' blob: data:;`;

function serveSmartToolsAssets() {
  return {
    name: 'printhub-smart-tools-assets',
    configureServer(server: { middlewares: { use: (fn: (req: any, res: any, next: any) => void) => void } }) {
      server.middlewares.use((req, res, next) => {
        res.setHeader('Content-Security-Policy', DEV_CSP);
        if (req.url === '/' || req.url?.endsWith('.html')) {
          res.setHeader('Cache-Control', 'no-store');
        }
        if (req.url && req.url.startsWith('/smart-tools/')) {
          const base = path.basename(req.url.replace('/smart-tools/', '').split('?')[0]);
          const target =
            base === 'geometry.worker.js'
              ? distWorker
              : base === 'pdf.worker.mjs'
                ? pdfjsWorker
                : path.join(assetsDir, base);
          if (fs.existsSync(target) && fs.statSync(target).isFile()) {
            const ext = path.extname(target);
            res.setHeader(
              'Content-Type',
              ext === '.wasm'
                ? 'application/wasm'
                : ext === '.js' || ext === '.mjs'
                  ? 'application/javascript; charset=utf-8'
                  : 'application/json; charset=utf-8',
            );
            res.setHeader('Cache-Control', 'no-store');
            fs.createReadStream(target).pipe(res);
            return;
          }
        }
        next();
      });
    },
    configurePreviewServer(server: { middlewares: { use: (fn: (req: any, res: any, next: any) => void) => void } }) {
      server.middlewares.use((_req, res, next) => {
        res.setHeader('Content-Security-Policy', PRODUCTION_CSP);
        next();
      });
    },
    closeBundle() {
      const outDir = path.join(import.meta.dirname, 'dist', 'smart-tools');
      fs.mkdirSync(outDir, { recursive: true });
      for (const file of fs.readdirSync(assetsDir)) {
        fs.copyFileSync(path.join(assetsDir, file), path.join(outDir, file));
      }
      if (fs.existsSync(distWorker)) {
        fs.copyFileSync(distWorker, path.join(outDir, 'geometry.worker.js'));
      }
      if (fs.existsSync(pdfjsWorker)) {
        fs.copyFileSync(pdfjsWorker, path.join(outDir, 'pdf.worker.mjs'));
      }
    },
  };
}

export default defineConfig({
  root: import.meta.dirname,
  base: './',
  plugins: [react(), serveSmartToolsAssets()],
  build: {
    outDir: path.join(import.meta.dirname, 'dist'),
    emptyOutDir: true,
    target: ['chrome108', 'safari16.4'],
  },
  server: {
    host: '127.0.0.1',
    port: 5179,
    strictPort: true,
  },
});
