import './app.css';
import { demoTown } from './catalog/demo-town';
import { syntheticCatalog } from './catalog/synthetic';
import { layoutCity } from './layout/layout';
import { mountPanel } from './app/panel';
import { STYLES, styleById } from './styles';
import type { CityView, Style } from './styles/style';

// ?tables=300 swaps the demo town for a synthetic catalog of that size (layout and render testing).
// ?style=plan picks a style; the last one picked is remembered.
const params = new URLSearchParams(location.search);
const synthetic = Number(params.get('tables'));
const catalog = synthetic > 0 ? syntheticCatalog(Math.min(1000, synthetic)) : demoTown;
const STYLE_KEY = 'rowtown.style';

const t0 = performance.now();
const layout = layoutCity(catalog);
const layoutMs = performance.now() - t0;
const host = document.getElementById('city')!;
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;

let view: CityView | null = null;
let style: Style | null = null;
const timings = { layoutMs, mountMs: 0 };

const panel = mountPanel(layout, host, { styles: STYLES, onStyle: (id) => show(styleById(id)) });

function show(next: Style) {
  if (next === style) return;
  view?.dispose();
  style = next;
  document.body.dataset.style = next.id;
  const t1 = performance.now();
  view = next.mount(host, layout, { reducedMotion });
  timings.mountMs = performance.now() - t1;
  panel.attach(view, next);

  localStorage.setItem(STYLE_KEY, next.id);
  const url = new URL(location.href);
  if (next === STYLES[0]) url.searchParams.delete('style');
  else url.searchParams.set('style', next.id);
  history.replaceState(null, '', url);

  if (import.meta.env.DEV) {
    Object.assign(window, { rowtown: { layout, view, style: next.id, timings } });
    console.info(`[rowtown] ${next.id}, ${layout.buildings.length} tables: layout ${layoutMs.toFixed(0)} ms, mount ${timings.mountMs.toFixed(0)} ms`);
  }
}

show(styleById(params.get('style') ?? localStorage.getItem(STYLE_KEY)));
