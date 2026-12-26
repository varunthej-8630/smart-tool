import { defineConfig } from 'tsup';

export default defineConfig({
  entry: {
    index: 'src/index.ts',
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
});
