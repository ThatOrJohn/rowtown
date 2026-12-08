import './app.css';
import { demoTown } from './catalog/demo-town';
import { parseCatalog } from './catalog/parse';
import { syntheticCatalog } from './catalog/synthetic';
import type { Catalog } from './catalog/types';
import { layoutCity } from './layout/layout';
import type { CityLayout } from './layout/types';
import { mountImporter } from './app/importer';
import { mountPanel } from './app/panel';
import { mountTrips } from './app/trips';
import { STYLES, styleById } from './styles';
import type { CityView, Style } from './styles/style';

// ?tables=300 swaps the demo town for a synthetic catalog of that size (layout and render testing).
// ?style=plan picks a style; the last one picked is remembered. An opened database is remembered too, in this
// browser only, until "Back to the demo town".
const params = new URLSearchParams(location.search);
const synthetic = Number(params.get('tables'));
const STYLE_KEY = 'rowtown.style';
const CATALOG_KEY = 'rowtown.catalog';

const host = document.getElementById('city')!;
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
const useDemo = document.getElementById('use-demo')!;

let layout: CityLayout;
let view: CityView | null = null;
let style: Style = styleById(params.get('style') ?? localStorage.getItem(STYLE_KEY));
/** The demo town as drawn: the bundled catalog, or the live town's once it runs (with any indexes added). */
let demoCatalog: Catalog = demoTown;
let showing: Catalog | null = null;
const timings = { layoutMs: 0, mountMs: 0 };

const panel = mountPanel(host, { styles: STYLES, onStyle: (id) => setStyle(styleById(id)) });
const trips = mountTrips({
  reducedMotion,
  onDemoCatalog(catalog) {
    const wasShowing = showing === demoCatalog;
    const changed = shape(catalog) !== shape(demoCatalog);
    demoCatalog = catalog;
    if (wasShowing) {
      if (changed) openCatalog(catalog, [], { demo: true, quiet: true });
      else showing = catalog;
    }
  },
});

/** What the city is drawn from, for telling whether a live change needs a redraw (rows, columns, keys, indexes). */
function shape(c: Catalog): string {
  return JSON.stringify([c.tables, c.foreignKeys]);
}

/** Draw the current layout in the current style. */
function mount(quiet = false) {
  trips.detach();
  // A quiet redraw is the same town after a change: keep looking where you were.
  const viewpoint = quiet ? (view?.viewpoint() ?? undefined) : undefined;
  view?.dispose();
  document.body.dataset.style = style.id;
  const t = performance.now();
  view = style.mount(host, layout, { reducedMotion: reducedMotion || quiet, viewpoint });
  timings.mountMs = performance.now() - t;
  panel.attach(view, style);
  trips.attach(view);
  if (import.meta.env.DEV) {
    Object.assign(window, { rowtown: { layout, view, style: style.id, timings } });
    console.info(
      `[rowtown] ${style.id}, ${layout.buildings.length} tables: layout ${timings.layoutMs.toFixed(0)} ms, mount ${timings.mountMs.toFixed(0)} ms`,
    );
  }
}

function setStyle(next: Style) {
  if (next === style && view) return;
  style = next;
  localStorage.setItem(STYLE_KEY, next.id);
  const url = new URL(location.href);
  if (next === STYLES[0]) url.searchParams.delete('style');
  else url.searchParams.set('style', next.id);
  history.replaceState(null, '', url);
  mount();
}

/**
 * Lay out a catalog and draw it. Returns an error message if it can't be drawn. `demo`: it's the demo town (its
 * queries apply); `quiet`: a redraw of the same town after a change, so no build-up.
 */
function openCatalog(catalog: Catalog, notes: string[] = [], { demo = false, quiet = false } = {}): string | null {
  const t = performance.now();
  let next: CityLayout;
  try {
    next = layoutCity(catalog);
  } catch (e) {
    console.error(e);
    return `This catalog couldn't be laid out (${e instanceof Error ? e.message : String(e)}).`;
  }
  timings.layoutMs = performance.now() - t;
  layout = next;
  showing = catalog;
  panel.setCity(layout, notes);
  trips.setCity(layout, demo);
  mount(quiet);
  return null;
}

/** An opened database: draw it, and remember it in this browser. */
function openImported(catalog: Catalog, notes: string[]): string | null {
  const failed = openCatalog(catalog, notes);
  if (failed) return failed;
  try {
    localStorage.setItem(CATALOG_KEY, JSON.stringify(catalog));
  } catch {
    // Too big for local storage: it's drawn, just not remembered.
  }
  useDemo.hidden = false;
  return null;
}

useDemo.addEventListener('click', () => {
  localStorage.removeItem(CATALOG_KEY);
  useDemo.hidden = true;
  openCatalog(demoCatalog, [], { demo: true });
});

mountImporter({ open: openImported });

// First city: a synthetic one if asked for, else the remembered database, else the demo town.
const remembered = synthetic > 0 ? null : localStorage.getItem(CATALOG_KEY);
const parsed = remembered ? parseCatalog(remembered) : null;
if (synthetic > 0) {
  openCatalog(syntheticCatalog(Math.min(1000, synthetic)));
} else if (parsed?.ok && openCatalog(parsed.catalog, parsed.notes) === null) {
  useDemo.hidden = false;
} else {
  if (remembered) localStorage.removeItem(CATALOG_KEY); // unreadable: forget it
  openCatalog(demoTown, [], { demo: true });
}
