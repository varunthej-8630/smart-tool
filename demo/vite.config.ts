import fs from 'node:fs';
import path from 'node:path';
import { defineConfig } from 'vite';

const root = path.resolve(import.meta.dirname, '..');
const assetsDir = path.join(root, 'assets');

/**
 * Strict CSP header for Milestone 1 verification:
 * - NO 'unsafe-eval'
 * - 'wasm-unsafe-eval' enabled for WebAssembly compilation
 * - Self-hosted assets only (connect-src 'self' data: tested separately in verify script)
 */
const STRICT_CSP =
  "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self' blob:; connect-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' blob: data:;";

function copyAssetsPlugin() {
  return {
    name: 'printhub-copy-self-hosted-opencv',
    configureServer(server: { middlewares: { use: (fn: (req: any, res: any, next: any) => void) => void } }) {
      server.middlewares.use((req, res, next) => {
        res.setHeader('Content-Security-Policy', STRICT_CSP);
        if (req.url && req.url.startsWith('/smart-tools/')) {
          const rel = req.url.replace('/smart-tools/', '').split('?')[0];
          const target = path.join(assetsDir, path.basename(rel));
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
    },
  };
}

export default defineConfig({
  root: import.meta.dirname,
  base: './',
  plugins: [copyAssetsPlugin()],
  build: {
    outDir: path.join(import.meta.dirname, 'dist'),
    emptyOutDir: true,
    target: ['chrome108', 'safari16.4'],
  },
  server: {
    port: 5179,
    strictPort: true,
  },
});
