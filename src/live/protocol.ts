// Messages between the page (./client.ts) and the town's worker (./worker.ts).

import type { Catalog } from '../catalog/types';
import type { Migration } from '../history/files';

export type Request =
  | { id: number; op: 'open' }
  | { id: number; op: 'reset' }
  | { id: number; op: 'explain'; sql: string }
  | { id: number; op: 'run'; sql: string }
  | { id: number; op: 'exists'; sql: string }
  | { id: number; op: 'answer'; sql: string }
  | { id: number; op: 'catalog' }
  /** Run the town's application workload for about this long (traffic). */
  | { id: number; op: 'work'; budgetMs: number }
  /** What pg_stat_statements has counted on the town (sql/traffic.sql), and zeroing it. */
  | { id: number; op: 'traffic' }
  | { id: number; op: 'trafficReset' }
  /** Replay migrations on an empty database of their own (not the town), the catalog after each. */
  | { id: number; op: 'replay'; migrations: Migration[] };

export type Reply =
  | { id: number; ok: true; value: unknown }
  | { id: number; ok: false; error: string }
  | { id: null; progress: { text: string; step: number; of: number } };

export type { Catalog };
