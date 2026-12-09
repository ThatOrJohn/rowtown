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
  /**
   * Times the planner used it (pg_stat_user_indexes.idx_scan) since statistics were last reset, and its size. Missing
   * in catalogs from before Rowtown read them, and left out of the demo town's, where counts from the seed say nothing.
   */
  scans?: number;
  bytes?: number;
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
  /** Dead row versions VACUUM hasn't reclaimed yet (n_dead_tup), and when it last ran (by hand or autovacuum). */
  deadRows?: number;
  lastVacuum?: string | null;
  /** False if the table has never been analyzed: its row count is unknown, not zero. */
  analyzed?: boolean;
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
  /** When this database's statistics were last reset (null: never, or not known): what "unused" is measured from. */
  statsSince?: string | null;
  tables: CatalogTable[];
  foreignKeys: CatalogForeignKey[];
}
