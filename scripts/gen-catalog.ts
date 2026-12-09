// Seeds the demo town in PGlite, runs sql/catalog.sql against it, and writes src/catalog/demo-town.json.
// The city is drawn from that file, so it always matches the seed the query trips will run on.
// Usage: npm run gen:catalog   (about 15 s)
import { PGlite } from '@electric-sql/pglite';
import { readFile, writeFile } from 'node:fs/promises';
import { SCHEMA, SEED_STEPS } from '../src/demo/seed.ts';
import { withoutIndexUse } from '../src/catalog/usage.ts';

const root = new URL('../', import.meta.url);
const t0 = performance.now();
const db = await PGlite.create();
await db.exec(SCHEMA);
for (const step of SEED_STEPS) {
  await db.exec(step.sql);
  console.log(`seeded ${step.label} (${((performance.now() - t0) / 1000).toFixed(1)} s)`);
}

const sql = await readFile(new URL('sql/catalog.sql', root), 'utf8');
const { rows } = await db.query<{ catalog: Record<string, unknown> }>(sql);
const catalog = withoutIndexUse({ ...rows[0].catalog, database: 'demo_town', generatedAt: 'seed' } as never);
await writeFile(new URL('src/catalog/demo-town.json', root), JSON.stringify(catalog, null, 1) + '\n');
console.log(`wrote src/catalog/demo-town.json in ${((performance.now() - t0) / 1000).toFixed(1)} s`);
await db.close();
