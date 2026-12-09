// Messages between the page (./client.ts) and the town's worker (./worker.ts).

import type { Catalog } from '../catalog/types';

export type Request =
  | { id: number; op: 'open' }
  | { id: number; op: 'reset' }
  | { id: number; op: 'explain'; sql: string }
  | { id: number; op: 'run'; sql: string }
  | { id: number; op: 'exists'; sql: string }
  | { id: number; op: 'answer'; sql: string }
  | { id: number; op: 'catalog' };

export type Reply =
  | { id: number; ok: true; value: unknown }
  | { id: number; ok: false; error: string }
  | { id: null; progress: { text: string; step: number; of: number } };

export type { Catalog };
