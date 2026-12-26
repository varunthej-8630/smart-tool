import fs from 'node:fs';
import path from 'node:path';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

const root = path.resolve(import.meta.dirname, '..');
const assetsDir = path.join(root, 'assets');
const distWorker = path.join(root, 'dist', 'geometry.worker.js');

/**
 * Strict CSP header:
 * - NO 'unsafe-eval'
 * - NO 'unsafe-inline' in script-src or style-src
 * - NO data: in connect-src
 * - Self-hosted assets only
 */
const STRICT_CSP =
  "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self' blob:; connect-src 'self'; style-src 'self'; img-src 'self' blob: data:;";

function serveSmartToolsAssets() {
  return {
    name: 'printhub-smart-tools-assets',
    configureServer(server: { middlewares: { use: (fn: (req: any, res: any, next: any) => void) => void } }) {
      server.middlewares.use((req, res, next) => {
        res.setHeader('Content-Security-Policy', STRICT_CSP);
        if (req.url && req.url.startsWith('/smart-tools/')) {
          const base = path.basename(req.url.replace('/smart-tools/', '').split('?')[0]);
          const target =
            base === 'geometry.worker.js'
              ? distWorker
              : path.join(assetsDir, base);
          if (fs.existsSync(target) && fs.statSync(target).isFile()) {
            const ext = path.extname(target);
            res.setHeader(
              'Content-Type',
              ext === '.wasm'
                ? 'application/wasm'
                : ext === '.js'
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
        res.setHeader('Content-Security-Policy', STRICT_CSP);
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
    strictPort: false,
  },
});
