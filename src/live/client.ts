// The page's handle on the demo town's live Postgres (a worker; ./worker.ts). Started on first use.

import type { Catalog } from '../catalog/types';
import type { Migration } from '../history/files';
import type { ReplayStep } from '../history/replay';
import type { TrafficSnapshot } from '../traffic/snapshot';
import type { Reply, Request } from './protocol';

export type Progress = { text: string; step: number; of: number };

type Op = Request['op'];
/** A request's own fields, beyond its id and op. */
type Args<O extends Op> = Omit<Extract<Request, { op: O }>, 'id' | 'op'>;

export class LiveTown {
  private worker: Worker | null = null;
  private next = 1;
  private waiting = new Map<number, { resolve(v: unknown): void; reject(e: Error): void }>();
  onProgress: (p: Progress) => void = () => {};

  private call<T, O extends Op = Op>(op: O, args?: Args<O>): Promise<T> {
    if (!this.worker) {
      this.worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module', name: 'rowtown-town' });
      this.worker.addEventListener('message', (e: MessageEvent<Reply>) => {
        const m = e.data;
        if (m.id === null) return this.onProgress(m.progress);
        const w = this.waiting.get(m.id);
        this.waiting.delete(m.id);
        if (m.ok) w?.resolve(m.value);
        else w?.reject(new Error(m.error));
      });
      this.worker.addEventListener('error', (e) => {
        for (const w of this.waiting.values()) w.reject(new Error(e.message || 'The town’s Postgres stopped.'));
        this.waiting.clear();
      });
    }
    const id = this.next++;
    return new Promise<T>((resolve, reject) => {
      this.waiting.set(id, { resolve: resolve as (v: unknown) => void, reject });
      this.worker!.postMessage({ id, op, ...args } as Request);
    });
  }

  /** Open it, seeding it the first time in this browser (about 15–25 s). */
  open = () => this.call<null>('open');
  /** Throw away every change and seed it again. */
  reset = () => this.call<null>('reset');
  /** A query's plan under EXPLAIN ANALYZE; the query is rolled back. */
  explain = (sql: string) => this.call<unknown>('explain', { sql });
  /** Statements that change the town, committed. */
  run = (sql: string) => this.call<null>('run', { sql });
  exists = (sql: string) => this.call<boolean>('exists', { sql });
  /** A hash of a query's rows, sorted: did the delivery still arrive? */
  answer = (sql: string) => this.call<string>('answer', { sql });
  catalog = () => this.call<Catalog>('catalog');
  /** Run the application's workload on the town for about `budgetMs`: how many statements ran, in how long. */
  work = (budgetMs: number) => this.call<{ calls: number; ms: number }>('work', { budgetMs });
  /** What pg_stat_statements has counted on the town, and zeroing it. */
  traffic = () => this.call<TrafficSnapshot>('traffic');
  trafficReset = () => this.call<null>('trafficReset');
  /** Replay migrations on an empty database of their own: the catalog after each. Doesn't open the town. */
  replay = (migrations: Migration[]) => this.call<ReplayStep[]>('replay', { migrations });
}
