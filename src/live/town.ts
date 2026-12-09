// The demo town's live Postgres: PGlite, seeded from src/demo/seed.ts. Pure functions over a PGlite instance, so the
// browser worker (./worker.ts) and Node tests share them.
//
// What runs here commits only when it's meant to: a query played as a trip runs inside a transaction that is always
// rolled back (EXPLAIN ANALYZE really executes it, an UPDATE included), while a fix or your own DDL commits.

import type { PGlite } from '@electric-sql/pglite';
import type { Catalog } from '../catalog/types';
import { withoutIndexUse } from '../catalog/usage';
import { SCHEMA, SEED_STEPS, SEED_VERSION } from '../demo/seed';
import { answerHashSql, stripComments } from './sql';

const MARK = `rowtown-seed:${SEED_VERSION}`;

/** Is the town there, from this seed? (A comment on the schema, written last, so a half-built town says no.) */
export async function isSeeded(db: PGlite): Promise<boolean> {
  const { rows } = await db.query<{ mark: string | null }>(
    `SELECT obj_description('public'::regnamespace, 'pg_namespace') AS mark`,
  );
  return rows[0]?.mark === MARK;
}

/** Build the town from scratch: about 15 s for 1.8 million rows. `say` reports each step. */
export async function seed(db: PGlite, say: (text: string, step: number, of: number) => void = () => {}) {
  const of = SEED_STEPS.length + 1;
  say('Clearing the lot', 0, of);
  await db.exec(`DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public;`);
  await db.exec(SCHEMA);
  for (const [i, step] of SEED_STEPS.entries()) {
    say(`Stocking ${step.label}`, i + 1, of);
    await db.exec(step.sql);
  }
  await db.exec(`COMMENT ON SCHEMA public IS '${MARK}'`);
}

/** One statement, without the semicolon a pasted query usually ends with. */
function oneStatement(sql: string): string {
  const s = sql.trim().replace(/;\s*$/, '');
  if (!s) throw new Error('Nothing to run.');
  return s;
}

/**
 * Run a query under EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) and return its plan. Once to warm the cache first (as
 * Plan Yard did, so a trip shows the query, not the cold disk), and always rolled back.
 */
export async function explain(db: PGlite, sql: string): Promise<unknown> {
  const q = oneStatement(sql);
  await db.exec('BEGIN');
  try {
    if (/^\s*(select|with|values|table)\b/i.test(stripComments(q))) await db.query(q);
    const { rows } = await db.query<{ 'QUERY PLAN': unknown }>(`EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) ${q}`);
    const plan = rows[0]['QUERY PLAN'] as Record<string, unknown>[];
    if (Array.isArray(plan) && plan[0]) plan[0]['Query Text'] = q;
    return plan;
  } finally {
    await db.exec('ROLLBACK');
  }
}

/** Run statements that change the town (CREATE INDEX, CREATE STATISTICS, ANALYZE…), committed. */
export async function run(db: PGlite, sql: string): Promise<void> {
  await db.exec(sql);
}

/** Does this query return any row? (A fix's check: is the index there?) */
export async function exists(db: PGlite, sql: string): Promise<boolean> {
  return (await db.query(sql)).rows.length > 0;
}

/** A hash of a query's rows (a puzzle's check that the delivery still arrived). Read-only, rolled back. */
export async function answerHash(db: PGlite, sql: string): Promise<string> {
  await db.exec('BEGIN');
  try {
    const { rows } = await db.query<{ hash: string }>(answerHashSql(sql));
    return rows[0].hash;
  } finally {
    await db.exec('ROLLBACK');
  }
}

/** The town's catalog now, from the same query a real database runs (sql/catalog.sql). */
export async function catalog(db: PGlite, catalogSql: string): Promise<Catalog> {
  // PGlite has no background process to write out activity statistics (dead rows, scans): ask for it, so the
  // catalog sees what the last statements did.
  await db.query('SELECT pg_stat_force_next_flush()');
  const { rows } = await db.query<{ catalog: Catalog }>(catalogSql);
  return withoutIndexUse({ ...rows[0].catalog, database: 'demo_town', generatedAt: 'live' });
}
