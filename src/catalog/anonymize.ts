// A catalog with its names taken out, for sharing a city without showing what a database holds. Schemas, tables,
// columns, indexes, statistics and keys get plain numbered names; the shape stays: row counts, sizes, column types,
// keys, indexes, RLS, triggers. Types Postgres doesn't ship (enums, domains) are named for what they are, since a
// type's name says as much as a column's.

import type { Catalog } from './types';

export interface Anonymized {
  catalog: Catalog;
  /** Old name → new, for tables (by table name; the first wins if two schemas share one) and schemas. */
  tables: Map<string, string>;
  schemas: Map<string, string>;
}

/** Built-in types, by their base name (no length, precision or array brackets). */
const BUILTIN = new Set(
  (
    'bigint bigserial bit boolean bool box bytea char character cidr circle date decimal double float4 float8 inet ' +
    'int int2 int4 int8 integer interval json jsonb line lseg macaddr macaddr8 money numeric path point polygon real ' +
    'serial serial2 serial4 serial8 smallint smallserial text time timestamp timestamptz timetz tsquery tsvector ' +
    'txid_snapshot uuid varbit varchar xml oid regclass name citext vector geometry geography hstore ltree int4range ' +
    'int8range numrange tsrange tstzrange daterange'
  ).split(' '),
);

/** A column type to keep, or what to show instead. */
export function shareableType(type: string): string {
  const base = type
    .toLowerCase()
    .replace(/\[\]/g, '')
    .replace(/\(.*\)/, '')
    .replace(/\b(with|without) time zone\b/, '')
    .replace(/\b(varying|precision)\b/, '')
    .trim()
    .split(/\s+/)[0];
  return BUILTIN.has(base) ? type : type.endsWith('[]') ? 'custom type[]' : 'custom type';
}

export function anonymize(c: Catalog): Anonymized {
  const schemas = new Map<string, string>();
  // "public" names nothing about anyone; any other schema does.
  for (const t of c.tables) {
    if (!schemas.has(t.schema)) schemas.set(t.schema, t.schema === 'public' ? 'public' : `schema_${schemas.size + 1}`);
  }
  const ids = new Map<string, string>(); // "schema.table" → new table name
  const tables = new Map<string, string>();
  const columns = new Map<string, Map<string, string>>(); // "schema.table" → column → new
  c.tables.forEach((t, i) => {
    const id = `${t.schema}.${t.name}`;
    const name = `table_${i + 1}`;
    ids.set(id, name);
    if (!tables.has(t.name)) tables.set(t.name, name);
    columns.set(id, new Map(t.columns.map((col, j) => [col.name, `col_${j + 1}`])));
  });
  const col = (schema: string, table: string, name: string) => columns.get(`${schema}.${table}`)?.get(name) ?? 'col';
  const tableName = (schema: string, table: string) => ids.get(`${schema}.${table}`) ?? 'table';
  let indexes = 0;
  let stats = 0;
  const catalog: Catalog = {
    version: 1,
    database: 'a database',
    generatedAt: 'shared',
    tables: c.tables.map((t) => ({
      ...t,
      schema: schemas.get(t.schema)!,
      name: tableName(t.schema, t.name),
      columns: t.columns.map((x) => ({ ...x, name: col(t.schema, t.name, x.name), type: shareableType(x.type) })),
      indexes: t.indexes.map((x) => ({ ...x, name: `index_${++indexes}`, columns: x.columns.map((n) => col(t.schema, t.name, n)) })),
      statistics: t.statistics?.map((s) => ({
        ...s,
        name: `stats_${++stats}`,
        columns: s.columns.map((n) => col(t.schema, t.name, n)),
        expressions: s.expressions.map(() => '(an expression)'),
      })),
    })),
    foreignKeys: c.foreignKeys.map((fk, i) => ({
      name: `fk_${i + 1}`,
      from: { schema: schemas.get(fk.from.schema) ?? 'schema', table: tableName(fk.from.schema, fk.from.table), columns: fk.from.columns.map((n) => col(fk.from.schema, fk.from.table, n)) },
      to: { schema: schemas.get(fk.to.schema) ?? 'schema', table: tableName(fk.to.schema, fk.to.table), columns: fk.to.columns.map((n) => col(fk.to.schema, fk.to.table, n)) },
    })),
  };
  return { catalog, tables, schemas };
}
