import { defineConfig } from 'tsup';

export default defineConfig([
  {
    entry: {
      index: 'src/index.ts',
      'pdf/index': 'src/pdf/index.ts',
    },
    format: ['esm', 'cjs'],
    dts: true,
    sourcemap: true,
    clean: true,
    splitting: false,
    target: ['chrome108', 'safari16.4'],
    platform: 'browser',
    outDir: 'dist',
    treeshake: true,
    external: ['pdf-lib'],
  },
  {
    // Standalone classic Web Worker script (zero imports, self-hosted alongside opencv.js).
    entry: {
      'geometry.worker': 'src/worker/geometry.worker.ts',
    },
    format: ['iife'],
    dts: false,
    sourcemap: true,
    clean: false,
    splitting: false,
    target: ['chrome108', 'safari16.4'],
    platform: 'browser',
    outDir: 'dist',
    outExtension: () => ({ js: '.js' }),
    treeshake: true,
  },
]);
