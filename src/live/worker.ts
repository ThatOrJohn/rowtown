// The demo town's Postgres, off the main thread: PGlite kept in IndexedDB, so the seed runs once per browser and
// later visits open in a few seconds. Requests run one at a time, in order.

import { PGlite } from '@electric-sql/pglite';
import catalogSql from '../../sql/catalog.sql?raw';
import type { Reply, Request } from './protocol';
import { answerHash, catalog, exists, explain, isSeeded, run, seed } from './town';

const DATA_DIR = 'idb://rowtown-demo-town';
let db: PGlite | null = null;

const post = (m: Reply) => (self as unknown as Worker).postMessage(m);
const say = (text: string, step: number, of: number) => post({ id: null, progress: { text, step, of } });

async function open(): Promise<PGlite> {
  if (db) return db;
  say('Opening the town’s Postgres', 0, 1);
  const next = await PGlite.create(DATA_DIR, { relaxedDurability: true });
  if (!(await isSeeded(next))) {
    await seed(next, say);
    await next.syncToFs();
  }
  db = next;
  return db;
}

async function handle(m: Request): Promise<unknown> {
  switch (m.op) {
    case 'open':
      await open();
      return null;
    case 'reset': {
      const d = await open();
      await seed(d, say);
      await d.syncToFs();
      return null;
    }
    case 'explain':
      return explain(await open(), m.sql);
    case 'run': {
      const d = await open();
      await run(d, m.sql);
      await d.syncToFs();
      return null;
    }
    case 'exists':
      return exists(await open(), m.sql);
    case 'answer':
      return answerHash(await open(), m.sql);
    case 'catalog':
      return catalog(await open(), catalogSql);
  }
}

let queue: Promise<unknown> = Promise.resolve();
self.addEventListener('message', (e: MessageEvent<Request>) => {
  const m = e.data;
  queue = queue.then(async () => {
    try {
      post({ id: m.id, ok: true, value: await handle(m) });
    } catch (err) {
      post({ id: m.id, ok: false, error: err instanceof Error ? err.message : String(err) });
    }
  });
});
