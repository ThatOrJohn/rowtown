// The demo town's Postgres, off the main thread: PGlite kept in IndexedDB, so the seed runs once per browser and
// later visits open in a few seconds. Requests run one at a time, in order.
//
// Replaying migrations uses a database of its own, in memory and thrown away after: it never touches the town.

import { PGlite } from '@electric-sql/pglite';
import { btree_gin } from '@electric-sql/pglite/contrib/btree_gin';
import { btree_gist } from '@electric-sql/pglite/contrib/btree_gist';
import { citext } from '@electric-sql/pglite/contrib/citext';
import { fuzzystrmatch } from '@electric-sql/pglite/contrib/fuzzystrmatch';
import { hstore } from '@electric-sql/pglite/contrib/hstore';
import { ltree } from '@electric-sql/pglite/contrib/ltree';
import { pg_stat_statements } from '@electric-sql/pglite/contrib/pg_stat_statements';
import { pg_trgm } from '@electric-sql/pglite/contrib/pg_trgm';
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto';
import { unaccent } from '@electric-sql/pglite/contrib/unaccent';
import { uuid_ossp } from '@electric-sql/pglite/contrib/uuid_ossp';
import catalogSql from '../../sql/catalog.sql?raw';
import trafficSql from '../../sql/traffic.sql?raw';
import { replay } from '../history/replay';
import type { Reply, Request } from './protocol';
import { answerHash, catalog, countStatements, exists, explain, isSeeded, run, seed, traffic, trafficReset, work } from './town';

const DATA_DIR = 'idb://rowtown-demo-town';
let db: PGlite | null = null;

const post = (m: Reply) => (self as unknown as Worker).postMessage(m);
const say = (text: string, step: number, of: number) => post({ id: null, progress: { text, step, of } });

async function open(): Promise<PGlite> {
  if (db) return db;
  say('Opening the town’s Postgres', 0, 1);
  const next = await PGlite.create(DATA_DIR, { relaxedDurability: true, extensions: { pg_stat_statements } });
  if (!(await isSeeded(next))) {
    await seed(next, say);
    await next.syncToFs();
  }
  await countStatements(next);
  db = next;
  return db;
}

/** Extensions migrations commonly create, that PGlite has: CREATE EXTENSION for them works in a replay. */
const REPLAY_EXTENSIONS = { btree_gin, btree_gist, citext, fuzzystrmatch, hstore, ltree, pg_trgm, pgcrypto, unaccent, uuid_ossp };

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
    case 'work':
      return work(await open(), m.budgetMs);
    case 'traffic':
      return traffic(await open(), trafficSql);
    case 'trafficReset':
      await trafficReset(await open());
      return null;
    case 'replay': {
      say('Starting an empty Postgres for the replay', 0, m.migrations.length + 1);
      const scratch = await PGlite.create({ extensions: REPLAY_EXTENSIONS });
      try {
        return await replay(scratch, m.migrations, catalogSql, (text, step, of) => say(text, step + 1, of + 1));
      } finally {
        await scratch.close();
      }
    }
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
