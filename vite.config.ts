import { defineConfig } from 'vite';

export default defineConfig({
  // PGlite ships its own wasm and data files and finds them next to its module: don't pre-bundle it.
  optimizeDeps: { exclude: ['@electric-sql/pglite'] },
  // The town's worker imports modules (PGlite, the seed): an ES module worker.
  worker: { format: 'es' },
});
