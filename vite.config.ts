import { defineConfig } from 'vite';

export default defineConfig({
  // PGlite ships its own wasm and data files and finds them next to its module: don't pre-bundle it.
  optimizeDeps: { exclude: ['@electric-sql/pglite'] },
  // The town's worker imports modules (PGlite, the seed): an ES module worker.
  worker: { format: 'es' },
  // The papercraft style's view is three.js, about 660 kB: its own chunk, loaded only when that style is shown.
  build: { chunkSizeWarningLimit: 700 },
});
