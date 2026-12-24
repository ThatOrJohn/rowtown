import './app.css';
import { demoTown } from './catalog/demo-town';
import { parseCatalog } from './catalog/parse';
import { syntheticCatalog } from './catalog/synthetic';
import type { Catalog } from './catalog/types';
import { layoutCity } from './layout/layout';
import type { CityLayout } from './layout/types';
import { mountArrival } from './app/arrival';
import { mountImporter } from './app/importer';
import { mountPanel } from './app/panel';
import { mountShare } from './app/share';
import { decodeCatalog, isSharedCity } from './catalog/share';
import { mountTrips } from './app/trips';
import { mountHistory } from './app/history';
import { mountTraffic } from './app/traffic';
import { STYLES, styleById } from './styles';
import type { CityView, Mount, Style } from './styles/style';

// #city=… is a shared city (catalog/share.ts): drawn, never remembered, until you go back to the demo town.
// ?tables=300 swaps the demo town for a synthetic catalog of that size (layout and render testing).
// ?style=plan picks a style; the last one picked is remembered. An opened database is remembered too, in this
// browser only, until "Forget this database".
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
let showingDemo = false;
/** A city from a link is showing: leaving it goes back to what was there before (your database or the demo). */
let sharedShowing = false;
const timings = { layoutMs: 0, mountMs: 0 };

/** The notes the showing city was opened with, to show again after a time-lapse. */
let showingNotes: string[] = [];

/** Settles when the first city is up: a trip asked for before then waits for it. */
let drawn!: () => void;
const firstCity = new Promise<void>((resolve) => (drawn = resolve));

const panel = mountPanel(host, { styles: STYLES, onStyle: (id) => setStyle(styleById(id)) });
const trips = mountTrips({
  reducedMotion,
  onOpenDatabase: () => document.getElementById('open-db')!.click(),
  onDemoCatalog(catalog) {
    const wasShowing = showing === demoCatalog;
    const changed = shape(catalog) !== shape(demoCatalog);
    demoCatalog = catalog;
    if (wasShowing) {
      // During a time-lapse the town is only remembered: it's drawn again when the time-lapse ends.
      if (changed && !timelapse.playing) openCatalog(catalog, [], { demo: true, quiet: true });
      else showing = catalog;
    }
  },
  onPlay() {
    timelapse.stop();
    traffic.stop();
  },
  onRebuild() {
    traffic.stop();
  },
});
const traffic = mountTraffic({
  live: trips.live,
  reducedMotion,
  ensureLive: () => trips.ensureLive(),
  onStart() {
    trips.stop();
    timelapse.stop();
  },
});
const timelapse = mountHistory({
  live: trips.live,
  reducedMotion,
  current: () => ({ catalog: showing ?? demoCatalog, demo: showingDemo }),
  onStart() {
    trips.stop();
    traffic.stop();
  },
  show(next, rising, note) {
    layout = next;
    panel.setCity(next, [note]);
    trips.setCity(next, false);
    if (!redraw(rising)) void mount(true, rising);
  },
  restore() {
    if (showing) openCatalog(showing, showingNotes, { demo: showingDemo, quiet: true });
  },
});

const arrival = mountArrival({
  async onTrip() {
    await firstCity;
    trips.playDemo('q3');
  },
  onOpen: () => document.getElementById('open-db')!.click(),
  onChange: () => view?.reframe(),
});

/**
 * What the city is drawn from, for telling whether a live change needs a redraw (rows, columns, keys, indexes, dead
 * rows). Scan counts change with every query and are never drawn: left out.
 */
function shape(c: Catalog): string {
  const tables = c.tables.map(({ seqScans: _s, idxScans: _i, ...t }) => t);
  return JSON.stringify([tables, c.foreignKeys]);
}

/** Bumped by each mount: a style still loading when another mount starts draws nothing. */
let mounting = 0;
/** A mount is waiting for its style's code: the view up now is about to go. */
let loading = false;

/**
 * Draw the current layout in the current style. The style's code loads on first use, so the old view stays up until
 * the new one can take its place.
 */
async function mount(quiet = false, rising: string[] = []) {
  const token = ++mounting;
  let draw: Mount;
  loading = true;
  try {
    draw = await style.load();
  } catch (e) {
    console.error(e);
    // Most likely a new version went up since this page loaded, and its old pieces are gone.
    if (token === mounting) {
      loading = false;
      host.dataset.failed = 'The city couldn’t be drawn: reload the page to get the latest version.';
    }
    return;
  }
  if (token !== mounting) return;
  loading = false;
  delete host.dataset.failed;
  trips.detach();
  traffic.detach();
  // A quiet redraw is the same town after a change: keep looking where you were.
  const viewpoint = quiet ? (view?.viewpoint() ?? undefined) : undefined;
  view?.dispose();
  document.body.dataset.style = style.id;
  const t = performance.now();
  view = draw(host, layout, { reducedMotion: reducedMotion || quiet, viewpoint, rising: reducedMotion ? [] : rising });
  timings.mountMs = performance.now() - t;
  panel.attach(view, style);
  trips.attach(view);
  traffic.attach(view);
  drawn();
  if (import.meta.env.DEV) {
    Object.assign(window, { rowtown: { layout, view, style: style.id, timings } });
    console.info(
      `[rowtown] ${style.id}, ${layout.buildings.length} tables: layout ${timings.layoutMs.toFixed(0)} ms, mount ${timings.mountMs.toFixed(0)} ms`,
    );
  }
}

/**
 * Show the current layout on the view already up, in place, if it can (a time-lapse frame: same plot, the standing
 * buildings untouched); false if a new view must be mounted. Not while one is loading: that one would replace it.
 */
function redraw(rising: string[]): boolean {
  if (!view?.update || loading) return false;
  trips.detach();
  traffic.detach();
  const t = performance.now();
  const done = view.update(layout, reducedMotion ? [] : rising);
  if (done) timings.mountMs = performance.now() - t;
  panel.attach(view, style);
  trips.attach(view);
  traffic.attach(view);
  if (import.meta.env.DEV && done) Object.assign(window, { rowtown: { layout, view, style: style.id, timings } });
  return done;
}

function setStyle(next: Style) {
  if (next === style && view) return;
  style = next;
  localStorage.setItem(STYLE_KEY, next.id);
  const url = new URL(location.href);
  if (next === STYLES[0]) url.searchParams.delete('style');
  else url.searchParams.set('style', next.id);
  history.replaceState(null, '', url);
  void mount();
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
  // Another city, or the same one again after a time-lapse: either way the time-lapse is over.
  timelapse.abandon();
  if (!quiet) traffic.stop();
  layout = next;
  showing = catalog;
  showingNotes = notes;
  showingDemo = demo;
  sharedShowing = false;
  useDemo.textContent = 'Forget this database';
  useDemo.title = 'Forgets it in this browser and shows the demo town';
  arrival.setCity(demo);
  panel.setCity(layout, notes);
  trips.setCity(layout, demo);
  traffic.setCity(layout, demo);
  timelapse.setCity(demo);
  void mount(quiet);
  return null;
}

/** An opened database: draw it, and remember it in this browser. */
function openImported(catalog: Catalog, notes: string[]): string | null {
  dropSharedHash();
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

/** Take a shared city's fragment off the address, so a reload shows what you chose instead. */
function dropSharedHash() {
  if (isSharedCity(location.hash)) history.replaceState(null, '', location.pathname + location.search);
}

/** Open the city a link carries. Returns false if the link isn't one, or can't be read (said in the panel). */
async function openShared(): Promise<boolean> {
  if (!isSharedCity(location.hash)) return false;
  const result = await decodeCatalog(location.hash);
  if (!result.ok) {
    dropSharedHash();
    openHome([`The shared link couldn't be opened. ${result.error}`]);
    return true;
  }
  const failed = openCatalog(result.catalog, [...result.notes, 'Shared through a link: not saved in this browser.']);
  if (failed) {
    dropSharedHash();
    openHome([failed]);
    return true;
  }
  sharedShowing = true;
  useDemo.textContent = 'Close the shared city';
  useDemo.title = '';
  useDemo.hidden = false;
  return true;
}

/** Your own database if one is remembered, else the demo town. */
function openHome(notes: string[] = []) {
  const remembered = localStorage.getItem(CATALOG_KEY);
  const parsed = remembered ? parseCatalog(remembered) : null;
  if (parsed?.ok && openCatalog(parsed.catalog, [...notes, ...parsed.notes]) === null) {
    useDemo.hidden = false;
    return;
  }
  if (remembered) localStorage.removeItem(CATALOG_KEY); // unreadable: forget it
  useDemo.hidden = true;
  openCatalog(demoCatalog, notes, { demo: true });
}

// The player opens over the city's lower edge, whoever it plays for: frame the city in the room it leaves.
const makeRoom = new MutationObserver(() => view?.reframe());
for (const id of ['player', 'lapse', 'traffic-bar']) {
  makeRoom.observe(document.getElementById(id)!, { attributes: true, attributeFilter: ['hidden'] });
}

mountShare({
  host,
  current: () => ({ catalog: showing ?? demoCatalog, view, demo: showingDemo }),
});

// Tools kept on this machine only (src/print-local/, ignored by git): the dev server loads them when they're there.
// A production build never does, and in a clone of the repo there is nothing to load.
if (import.meta.env.DEV) {
  const local = import.meta.glob<{ mount(context: unknown): void }>('./print-local/index.ts');
  for (const load of Object.values(local)) {
    void load().then((m) =>
      m.mount({ host, current: () => ({ catalog: showing ?? demoCatalog, view, layout, style: style.id, demo: showingDemo }) }),
    );
  }
}

// A shared link pasted into this tab.
addEventListener('hashchange', () => void openShared());

useDemo.addEventListener('click', () => {
  dropSharedHash();
  if (sharedShowing) return openHome();
  localStorage.removeItem(CATALOG_KEY);
  useDemo.hidden = true;
  openCatalog(demoCatalog, [], { demo: true });
});

mountImporter({ open: openImported, traffic: (text) => traffic.open(text) });

// First city: a synthetic one if asked for, else a shared one, else the remembered database, else the demo town.
if (synthetic > 0) openCatalog(syntheticCatalog(Math.min(1000, synthetic)));
else if (isSharedCity(location.hash)) void openShared();
else openHome();
