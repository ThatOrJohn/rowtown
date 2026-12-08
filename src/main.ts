import './app.css';
import { demoTown } from './catalog/demo-town';
import { syntheticCatalog } from './catalog/synthetic';
import { layoutCity } from './layout/layout';
import { mountPanel } from './app/panel';
import { papercraft } from './styles/papercraft';

// ?tables=300 swaps the demo town for a synthetic catalog of that size (layout and render testing).
const params = new URLSearchParams(location.search);
const synthetic = Number(params.get('tables'));
const catalog = synthetic > 0 ? syntheticCatalog(Math.min(1000, synthetic)) : demoTown;

const t0 = performance.now();
const layout = layoutCity(catalog);
const layoutMs = performance.now() - t0;
const host = document.getElementById('city')!;
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
const t1 = performance.now();
const view = papercraft.mount(host, layout, { reducedMotion });
const mountMs = performance.now() - t1;
mountPanel(layout, view, host);

if (import.meta.env.DEV) {
  Object.assign(window, { rowtown: { layout, view, timings: { layoutMs, mountMs } } });
  console.info(`[rowtown] ${layout.buildings.length} tables: layout ${layoutMs.toFixed(0)} ms, mount ${mountMs.toFixed(0)} ms`);
}
