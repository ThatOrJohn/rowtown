// Reading a catalog someone pasted or dropped in: the output of sql/catalog.sql, however their SQL client wrapped
// it. Checks the shape, fills what an older or hand-edited file leaves out, and says plainly what is wrong otherwise.

import type { Catalog, CatalogColumn, CatalogForeignKey, CatalogIndex, CatalogStatistics, CatalogTable, RelationKind } from './types';

export type ParseResult =
  | { ok: true; catalog: Catalog; notes: string[] }
  | { ok: false; error: string };

const KINDS: RelationKind[] = ['table', 'partitioned', 'view', 'matview'];

class Invalid extends Error {}

const fail = (msg: string): never => {
  throw new Invalid(msg);
};

function obj(v: unknown, where: string): Record<string, unknown> {
  if (v === null || typeof v !== 'object' || Array.isArray(v)) fail(`${where} should be an object.`);
  return v as Record<string, unknown>;
}

function str(v: unknown, where: string): string {
  if (typeof v !== 'string' || v === '') fail(`${where} should be a non-empty string.`);
  return v as string;
}

/** A count: numbers, or numeric strings (some clients print bigints as strings); missing means 0. */
function num(v: unknown, where: string): number {
  if (v === undefined || v === null) return 0;
  const n = typeof v === 'string' ? Number(v) : v;
  if (typeof n !== 'number' || !Number.isFinite(n) || n < 0) fail(`${where} should be a number of 0 or more.`);
  return n as number;
}

function strings(v: unknown, where: string): string[] {
  if (v === undefined || v === null) return [];
  if (!Array.isArray(v) || v.some((x) => typeof x !== 'string')) fail(`${where} should be a list of names.`);
  return v as string[];
}

function list(v: unknown, where: string): unknown[] {
  if (v === undefined || v === null) return [];
  if (!Array.isArray(v)) fail(`${where} should be a list.`);
  return v as unknown[];
}

/**
 * Find the catalog inside what a SQL client gives back: the document itself, a `{ "catalog": ... }` row, a list of
 * one such row, or any of those as a JSON string inside JSON.
 */
function unwrap(v: unknown, depth = 0): unknown {
  if (depth > 4) return v;
  if (typeof v === 'string') {
    try {
      return unwrap(JSON.parse(v), depth + 1);
    } catch {
      return v;
    }
  }
  if (Array.isArray(v) && v.length === 1) return unwrap(v[0], depth + 1);
  if (v && typeof v === 'object' && !Array.isArray(v) && !('tables' in v) && 'catalog' in v) {
    return unwrap((v as Record<string, unknown>).catalog, depth + 1);
  }
  return v;
}

function column(v: unknown, where: string): CatalogColumn {
  const o = obj(v, where);
  return { name: str(o.name, `${where}: name`), type: typeof o.type === 'string' ? o.type : '', notNull: o.notNull === true };
}

function index(v: unknown, where: string): CatalogIndex {
  const o = obj(v, where);
  return {
    name: str(o.name, `${where}: name`),
    columns: strings(o.columns, `${where}: columns`),
    unique: o.unique === true,
    primary: o.primary === true,
    expression: o.expression === true,
    partial: o.partial === true,
    ...(o.scans === undefined || o.scans === null ? {} : { scans: num(o.scans, `${where}: scans`) }),
    ...(o.bytes === undefined || o.bytes === null ? {} : { bytes: num(o.bytes, `${where}: bytes`) }),
  };
}

function table(v: unknown, n: number): CatalogTable {
  const o = obj(v, `Table ${n + 1}`);
  const name = str(o.name, `Table ${n + 1}: name`);
  const where = `Table ${name}`;
  const kind = (o.kind ?? 'table') as RelationKind;
  if (!KINDS.includes(kind)) fail(`${where}: kind should be one of ${KINDS.join(', ')}.`);
  const scans = (x: unknown, w: string) => (x === null || x === undefined ? null : num(x, w));
  return {
    schema: str(o.schema ?? 'public', `${where}: schema`),
    name,
    kind,
    rows: Math.round(num(o.rows, `${where}: rows`)),
    bytes: num(o.bytes, `${where}: bytes`),
    toastBytes: num(o.toastBytes, `${where}: toastBytes`),
    rls: o.rls === true,
    partitions: num(o.partitions, `${where}: partitions`),
    triggers: num(o.triggers, `${where}: triggers`),
    columns: list(o.columns, `${where}: columns`).map((c, k) => column(c, `${where}, column ${k + 1}`)),
    indexes: list(o.indexes, `${where}: indexes`).map((x, k) => index(x, `${where}, index ${k + 1}`)),
    statistics:
      o.statistics === undefined || o.statistics === null
        ? []
        : list(o.statistics, `${where}: statistics`).map((x, k) => statistics(x, `${where}, statistics ${k + 1}`)),
    seqScans: scans(o.seqScans, `${where}: seqScans`),
    idxScans: scans(o.idxScans, `${where}: idxScans`),
    ...(o.deadRows === undefined || o.deadRows === null ? {} : { deadRows: num(o.deadRows, `${where}: deadRows`) }),
    ...(o.lastVacuum === undefined ? {} : { lastVacuum: typeof o.lastVacuum === 'string' ? o.lastVacuum : null }),
    ...(typeof o.analyzed === 'boolean' ? { analyzed: o.analyzed } : {}),
  };
}

function statistics(v: unknown, where: string): CatalogStatistics {
  const o = obj(v, where);
  return {
    name: str(o.name, `${where}: name`),
    columns: strings(o.columns ?? [], `${where}: columns`),
    expressions: strings(o.expressions ?? [], `${where}: expressions`),
    kinds: strings(o.kinds ?? [], `${where}: kinds`),
  };
}

function keyRef(v: unknown, where: string) {
  const o = obj(v, where);
  return { schema: str(o.schema ?? 'public', `${where}: schema`), table: str(o.table, `${where}: table`), columns: strings(o.columns, `${where}: columns`) };
}

function foreignKey(v: unknown, n: number): CatalogForeignKey {
  const o = obj(v, `Foreign key ${n + 1}`);
  const name = str(o.name, `Foreign key ${n + 1}: name`);
  return { name, from: keyRef(o.from, `Foreign key ${name}: from`), to: keyRef(o.to, `Foreign key ${name}: to`) };
}

export function parseCatalog(text: string): ParseResult {
  const trimmed = text.trim();
  if (trimmed === '') return { ok: false, error: 'Nothing to read: paste the output of the catalog query, or drop its file.' };
  let raw: unknown;
  try {
    raw = JSON.parse(trimmed);
  } catch {
    return { ok: false, error: 'That is not JSON. Paste the output of the catalog query exactly as it came back.' };
  }
  try {
    const o = obj(unwrap(raw), 'The catalog');
    if (!('tables' in o)) fail('No "tables" in it. Is this the output of the Rowtown catalog query?');
    if (o.version !== undefined && o.version !== 1) fail(`This catalog is version ${String(o.version)}; Rowtown reads version 1.`);
    const tables = list(o.tables, 'tables').map(table);
    if (tables.length === 0) fail('The catalog has no tables (system schemas are left out). Is it the right database?');

    const notes: string[] = [];
    // One building per table: drop repeats (a hand-merged file).
    const seen = new Set<string>();
    const unique = tables.filter((t) => {
      const id = `${t.schema}.${t.name}`;
      if (seen.has(id)) return false;
      seen.add(id);
      return true;
    });
    if (unique.length < tables.length) notes.push(`${tables.length - unique.length} repeated tables were left out.`);
    // Foreign keys to tables the catalog doesn't have (another database, a dropped schema) have nowhere to go.
    const fks = list(o.foreignKeys, 'foreignKeys').map(foreignKey);
    const kept = fks.filter((f) => seen.has(`${f.from.schema}.${f.from.table}`) && seen.has(`${f.to.schema}.${f.to.table}`));
    if (kept.length < fks.length) notes.push(`${fks.length - kept.length} foreign keys point outside the catalog and were left out.`);
    if (unique.length > 500) notes.push(`${unique.length} tables: more than Rowtown is tuned for (500); it may be slow and crowded.`);

    return {
      ok: true,
      notes,
      catalog: {
        version: 1,
        database: typeof o.database === 'string' && o.database ? o.database : 'database',
        generatedAt: typeof o.generatedAt === 'string' ? o.generatedAt : '',
        ...(o.statsSince === undefined ? {} : { statsSince: typeof o.statsSince === 'string' ? o.statsSince : null }),
        tables: unique,
        foreignKeys: kept,
      },
    };
  } catch (e) {
    if (e instanceof Invalid) return { ok: false, error: e.message };
    throw e;
  }
}
