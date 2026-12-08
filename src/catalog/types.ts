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
