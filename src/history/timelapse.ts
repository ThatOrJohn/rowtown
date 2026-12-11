// A time-lapse: the city after each migration, every frame laid out on the same plot so nothing moves but what the
// migration changed. Pure: replay steps in, frames out.
//
// The replay runs on an empty database, so it knows the shape of every moment but not its rows. Heights come from the
// city as it stands today (the catalog showing when the time-lapse starts), where a table still exists; one that
// has since gone stands one floor high. Index use and the health inspector's statistics are left out: they belong
// to today, not to the day of the migration. What is structural (a foreign key without an index) is drawn.

import type { Catalog, CatalogTable } from '../catalog/types';
import { withoutIndexUse } from '../catalog/usage';
import { isForeignKeyIndexed, layoutCity, tableId } from '../layout/layout';
import type { Cell, CityLayout } from '../layout/types';
import type { Skipped } from './replay';

export interface HistoryStep {
  title: string;
  date: string | null;
  catalog: Catalog;
  skipped: Skipped[];
}

export interface Frame {
  /** The migration that made this change, and any after it that changed nothing drawn. */
  title: string;
  date: string | null;
  quiet: string[];
  layout: CityLayout;
  catalog: Catalog;
  /** Tables new in this frame: they rise, the rest just stand. */
  rising: string[];
  /** What changed, in a sentence or two. */
  says: string;
  /** Statements of this frame's migrations that couldn't run here. */
  skipped: Skipped[];
}

export interface Timelapse {
  frames: Frame[];
  /** Migrations replayed, and how many statements in all were skipped. */
  migrations: number;
  skipped: number;
  /** Migrations before the first table (extensions, types, functions): folded into the first frame. */
  before: string[];
}

const drawn = (t: CatalogTable) => t.kind === 'table' || t.kind === 'partitioned';

/** A replayed catalog, dressed with today's rows and sizes where the table still exists. */
export function withToday(c: Catalog, today: Catalog | null, database: string): Catalog {
  const now = new Map((today?.tables ?? []).map((t) => [tableId(t), t]));
  return withoutIndexUse({
    ...c,
    database,
    generatedAt: c.generatedAt,
    statsSince: null,
    tables: c.tables.filter(drawn).map((t) => {
      const n = now.get(tableId(t));
      return {
        ...t,
        rows: n?.rows ?? 0,
        bytes: n?.bytes ?? t.bytes,
        toastBytes: n?.toastBytes ?? 0,
        seqScans: null,
        idxScans: null,
        deadRows: 0,
        lastVacuum: null,
        analyzed: true,
      };
    }),
  });
}

/** What a frame draws, to tell a migration that changed the city from one that didn't (grants, data, functions). */
export function shapeOf(c: Catalog): string {
  return JSON.stringify([
    c.tables
      .filter(drawn)
      .map((t) => [
        tableId(t),
        t.columns.map((col) => col.name).sort(), // the order a column was added in isn't drawn
        t.indexes.map((ix) => [ix.columns, ix.primary, ix.unique, ix.partial, ix.expression]),
        (t.statistics ?? []).map((s) => s.name),
        t.rls,
        t.triggers,
        t.partitions,
      ])
      .sort(),
    c.foreignKeys.map((f) => [f.from.schema, f.from.table, f.name, f.to.schema, f.to.table]).sort(),
  ]);
}

const list = (names: string[], max = 4) =>
  names.length <= max ? names.join(', ') : `${names.slice(0, max).join(', ')} and ${names.length - max} more`;
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** One or two sentences on what a migration changed in the city. */
export function describeChange(before: Catalog, after: Catalog): string {
  const was = new Map(before.tables.filter(drawn).map((t) => [tableId(t), t]));
  const now = new Map(after.tables.filter(drawn).map((t) => [tableId(t), t]));
  const name = (id: string) => id.replace(/^public\./, '');
  const parts: string[] = [];

  const built = [...now.keys()].filter((id) => !was.has(id));
  const gone = [...was.keys()].filter((id) => !now.has(id));
  if (built.length) parts.push(`Built: ${list(built.map(name))}.`);
  if (gone.length) parts.push(`Torn down: ${list(gone.map(name))}.`);

  const wider: string[] = [];
  const narrower: string[] = [];
  const indexed: string[] = [];
  const statistics: string[] = [];
  const fenced: string[] = [];
  for (const [id, t] of now) {
    const old = was.get(id);
    if (!old) continue;
    const had = new Set(old.columns.map((c) => c.name));
    const has = new Set(t.columns.map((c) => c.name));
    const added = t.columns.filter((c) => !had.has(c.name)).map((c) => c.name);
    const dropped = old.columns.filter((c) => !has.has(c.name)).map((c) => c.name);
    if (added.length) wider.push(`${name(id)} (+${list(added, 3)})`);
    if (dropped.length) narrower.push(`${name(id)} (−${list(dropped, 3)})`);
    const oldIx = new Set(old.indexes.map((ix) => ix.name));
    for (const ix of t.indexes) {
      if (!oldIx.has(ix.name) && !ix.primary) indexed.push(`${name(id)} (${ix.columns.join(', ') || 'expression'})`);
    }
    const oldStats = new Set((old.statistics ?? []).map((s) => s.name));
    for (const s of t.statistics ?? []) if (!oldStats.has(s.name)) statistics.push(s.name);
    if (t.rls && !old.rls) fenced.push(name(id));
  }
  if (wider.length) parts.push(`Wider: ${list(wider, 3)}.`);
  if (narrower.length) parts.push(`Narrower: ${list(narrower, 3)}.`);

  // Roads: new foreign keys, and dirt roads paved by an index (or a road dug up by dropping one).
  const fkKey = (f: Catalog['foreignKeys'][number]) => `${f.from.schema}.${f.from.table}:${f.name}`;
  const oldFks = new Map(before.foreignKeys.map((f) => [fkKey(f), f]));
  const paved = (c: Map<string, CatalogTable>, f: Catalog['foreignKeys'][number]) => {
    const t = c.get(`${f.from.schema}.${f.from.table}`);
    return t ? isForeignKeyIndexed(t, f.from.columns) : false;
  };
  const roads: string[] = [];
  let dirt = 0;
  let pavedNow = 0;
  let dugUp = 0;
  for (const f of after.foreignKeys) {
    const from = `${f.from.schema}.${f.from.table}`;
    const to = `${f.to.schema}.${f.to.table}`;
    if (!now.has(from) || !now.has(to)) continue;
    const old = oldFks.get(fkKey(f));
    if (!old) {
      if (from !== to) roads.push(`${name(from)} → ${name(to)}`);
      if (!paved(now, f) && from !== to) dirt++;
    } else if (paved(now, f) && !paved(was, old)) pavedNow++;
    else if (!paved(now, f) && paved(was, old)) dugUp++;
  }
  if (roads.length) {
    const d = dirt === roads.length ? (dirt === 1 ? ', dirt: no index on it yet' : ', all dirt: no indexes yet') : dirt ? `, ${dirt} of them dirt` : '';
    parts.push(`${roads.length === 1 ? 'New road' : 'New roads'}: ${list(roads, 3)}${d}.`);
  }
  if (indexed.length) parts.push(`${indexed.length === 1 ? 'Index' : 'Indexes'} on ${list(indexed, 3)}${pavedNow ? `: paves ${plural(pavedNow, 'dirt road')}` : ''}.`);
  else if (pavedNow) parts.push(`Paves ${plural(pavedNow, 'dirt road')}.`);
  if (dugUp) parts.push(`${plural(dugUp, 'road')} back to dirt: ${dugUp === 1 ? 'its index is gone' : 'their indexes are gone'}.`);
  if (statistics.length) parts.push(`Statistics: ${list(statistics, 3)}.`);
  if (fenced.length) parts.push(`Fenced off (row-level security): ${list(fenced.map(name), 3)}.`);
  return parts.join(' ') || 'Changes the details: column types, keys or triggers.';
}

const EMPTY: Catalog = { version: 1, database: '', generatedAt: '', tables: [], foreignKeys: [] };

/**
 * Frames from replay steps. `today` is the catalog showing now (for heights), or null; `database` names the city.
 * Steps that change nothing drawn are folded into the frame before them; steps before the first table, into the
 * first frame.
 */
export function buildTimelapse(steps: HistoryStep[], today: Catalog | null, database: string): Timelapse {
  type Draft = Omit<Frame, 'layout'>;
  const drafts: Draft[] = [];
  const before: string[] = [];
  let earlySkips: Skipped[] = [];
  let prev = EMPTY;
  let prevShape = shapeOf(EMPTY);
  for (const step of steps) {
    const catalog = withToday(step.catalog, today, database);
    const shape = shapeOf(catalog);
    if (shape === prevShape) {
      const last = drafts[drafts.length - 1];
      if (last) {
        last.quiet.push(step.title);
        last.skipped.push(...step.skipped);
      } else {
        before.push(step.title);
        earlySkips = [...earlySkips, ...step.skipped];
      }
      continue;
    }
    const was = new Set(prev.tables.map(tableId));
    drafts.push({
      title: step.title,
      date: step.date,
      quiet: [],
      catalog,
      rising: catalog.tables.map(tableId).filter((id) => !was.has(id)),
      says: describeChange(prev, catalog),
      skipped: drafts.length === 0 ? [...earlySkips, ...step.skipped] : [...step.skipped],
    });
    prev = catalog;
    prevShape = shape;
  }

  // The plot: every table that ever stood, as it last stood, with every road that ever ran. Laid out once.
  const ever = new Map<string, CatalogTable>();
  const roads = new Map<string, Catalog['foreignKeys'][number]>();
  for (const d of drafts) {
    for (const t of d.catalog.tables) ever.set(tableId(t), t);
    for (const f of d.catalog.foreignKeys) roads.set(`${f.from.schema}.${f.from.table}:${f.name}`, f);
  }
  const frames: Frame[] = [];
  if (drafts.length) {
    const plot = layoutCity({ ...EMPTY, database, tables: [...ever.values()], foreignKeys: [...roads.values()] });
    const cells = new Map<string, Cell>(plot.buildings.map((b) => [b.id, b.cell]));
    for (const d of drafts) frames.push({ ...d, layout: layoutCity(d.catalog, { cells, bounds: plot.bounds }) });
  }
  return {
    frames,
    migrations: steps.length,
    skipped: steps.reduce((s, x) => s + x.skipped.length, 0),
    before,
  };
}
