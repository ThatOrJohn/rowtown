// The catalog: the shape of a database, as returned by sql/catalog.sql.
// Metadata and statistics only, never row data.

export type RelationKind = 'table' | 'partitioned' | 'view' | 'matview';

export interface CatalogColumn {
  name: string;
  type: string;
  notNull: boolean;
}

export interface CatalogIndex {
  name: string;
  /** Plain columns in key order. Expression parts are left out (see `expression`). */
  columns: string[];
  unique: boolean;
  primary: boolean;
  /** True if any key part is an expression, e.g. lower(email). */
  expression: boolean;
  /** True if the index has a WHERE clause. */
  partial: boolean;
}

/** An extended statistics object (CREATE STATISTICS): what the planner knows about how columns relate. */
export interface CatalogStatistics {
  name: string;
  /** Plain columns it covers. */
  columns: string[];
  /** Expressions it covers, as Postgres prints them, e.g. (delivered_at - shipped_at). */
  expressions: string[];
  /** What it gathers: ndistinct, dependencies, mcv, expressions. */
  kinds: string[];
}

export interface CatalogTable {
  schema: string;
  name: string;
  kind: RelationKind;
  /** pg_class.reltuples: the planner's row estimate. 0 if never analyzed. */
  rows: number;
  /** pg_total_relation_size: heap + indexes + TOAST. */
  bytes: number;
  toastBytes: number;
  rls: boolean;
  partitions: number;
  triggers: number;
  columns: CatalogColumn[];
  indexes: CatalogIndex[];
  /** Extended statistics on the table. Missing in catalogs from before Rowtown read them. */
  statistics?: CatalogStatistics[];
  seqScans: number | null;
  idxScans: number | null;
}

export interface CatalogKeyRef {
  schema: string;
  table: string;
  columns: string[];
}

export interface CatalogForeignKey {
  name: string;
  /** The referencing side: the table holding the key column. */
  from: CatalogKeyRef;
  /** The referenced side, usually a primary key. */
  to: CatalogKeyRef;
}

export interface Catalog {
  version: 1;
  database: string;
  generatedAt: string;
  tables: CatalogTable[];
  foreignKeys: CatalogForeignKey[];
}
