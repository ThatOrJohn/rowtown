// The live town against a real PGlite. Seeding takes ~15 s, so this runs only with LIVE=1 (npm run test:live).
import { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { layoutCity } from '../layout/layout';
import { DEMO_QUERIES } from '../trips/demo-queries';
import { buildTrip } from '../trips/trip';
import { isPlayable } from './sql';
import { answerHash, catalog, exists, explain, isSeeded, run, seed } from './town';
import { judge, PUZZLES } from '../puzzles/puzzles';

import catalogSql from '../../sql/catalog.sql?raw';
import { demoTown } from '../catalog/demo-town';

it('tells queries to play from statements to run', () => {
  expect(isPlayable('select 1')).toBe(true);
  expect(isPlayable('  -- who?\n WITH x AS (select 1) select * from x')).toBe(true);
  expect(isPlayable('DELETE FROM orders')).toBe(true);
  expect(isPlayable('create index on orders (status)')).toBe(false);
  expect(isPlayable('ANALYZE orders')).toBe(false);
});

describe.skipIf(!import.meta.env.LIVE)('the live demo town', () => {
  let db: PGlite;
  beforeAll(async () => {
    db = await PGlite.create();
    expect(await isSeeded(db)).toBe(false);
    await seed(db);
  }, 120_000);
  afterAll(() => db?.close());

  it('is seeded, and its catalog is the demo town’s', async () => {
    expect(await isSeeded(db)).toBe(true);
    const c = await catalog(db, catalogSql);
    expect(c.tables.map((t) => t.name).sort()).toEqual(
      demoTown.tables.map((t) => t.name).sort(),
    );
  });

  it('plays q3 live, and again faster once the fix is applied; the city gains the index', async () => {
    const q3 = DEMO_QUERIES.find((q) => q.id === 'q3')!;
    const city = layoutCity(await catalog(db, catalogSql));
    const before = buildTrip(await explain(db, q3.sql), city);
    expect(before.nodes.some((n) => n.scan === 'seq' && n.relation === 'order_items')).toBe(true);

    await run(db, q3.fix!.sql);
    expect(await exists(db, q3.fix!.check)).toBe(true);
    const after = layoutCity(await catalog(db, catalogSql));
    const elevators = (l: typeof city) => l.buildings.find((b) => b.name === 'order_items')!.elevators;
    expect(elevators(after)).toBe(elevators(city) + 1);
    // Same city, one more index: nothing moved.
    expect(after.buildings.map((b) => b.center)).toEqual(city.buildings.map((b) => b.center));

    const fixed = buildTrip(await explain(db, q3.sql), after);
    expect(fixed.nodes.some((n) => n.scan === 'seq' && n.relation === 'order_items')).toBe(false);
    expect(fixed.executionMs).toBeLessThan(before.executionMs / 10);
    await run(db, q3.fix!.undo);
    expect(await exists(db, q3.fix!.check)).toBe(false);
  }, 60_000);

  it('shows extended statistics in the catalog once a fix creates them', async () => {
    const q1 = DEMO_QUERIES.find((q) => q.id === 'q1')!;
    await run(db, q1.fix!.sql);
    const orders = layoutCity(await catalog(db, catalogSql)).buildings.find((b) => b.name === 'orders')!;
    expect(orders.statistics).toEqual(['orders_status_channel on status, channel']);
    await run(db, q1.fix!.undo);
    const q4 = DEMO_QUERIES.find((q) => q.id === 'q4')!;
    await run(db, q4.fix!.sql);
    const shipments = (await catalog(db, catalogSql)).tables.find((t) => t.name === 'shipments')!;
    expect(shipments.statistics![0].expressions).toEqual(['(delivered_at - shipped_at)']);
    await run(db, q4.fix!.undo);
  }, 60_000);

  it('starts every puzzle unsolved, and its answer solves it with the same delivery', async () => {
    const city = layoutCity(await catalog(db, catalogSql));
    const attempt = async (p: (typeof PUZZLES)[number]) =>
      judge(p, buildTrip(await explain(db, p.sql), city), await answerHash(db, p.sql));
    // In order: a level may build on the one before (the partial index follows the two-column one).
    for (const p of PUZZLES) {
      expect(await answerHash(db, p.sql), p.id).toBe(p.answer);
      if (p.id !== 'tortoise-partial') expect((await attempt(p)).solved, `${p.id} before`).toBe(false);
      await run(db, p.solution);
      expect((await attempt(p)).solved, `${p.id} after`).toBe(true);
    }
    // Near misses stay unsolved: the first Tortoise answer alone doesn't reach the second goal, an index on
    // created_at alone still sorts on id (an incremental sort), and one on product_id alone still reads the table.
    const missed = async (id: string, sql: string, says: RegExp) => {
      const p = PUZZLES.find((x) => x.id === id)!;
      await run(db, sql);
      expect((await attempt(p)).says, id).toMatch(says);
    };
    await missed('reviews', 'DROP INDEX reviews_created_at_id_idx; CREATE INDEX reviews_created_at_only ON reviews (created_at);', /still stops to sort/);
    await missed('units', 'DROP INDEX order_items_product_id_qty_idx; CREATE INDEX order_items_product_only ON order_items (product_id);', /still goes into order_items \(Bitmap Heap Scan\)/);
    await run(db, 'DROP INDEX shipments_carrier_shipped_at_idx1');
    expect((await attempt(PUZZLES.find((p) => p.id === 'tortoise-partial')!)).solved).toBe(false);
    // Changing the data is no solution: hand supplier 42's products to someone else, and the delivery is wrong.
    await run(db, 'CREATE TABLE p42 AS SELECT id FROM products WHERE supplier_id = 42; UPDATE products SET supplier_id = 43 WHERE id IN (SELECT id FROM p42);');
    expect((await attempt(PUZZLES[0])).says).toMatch(/no longer returns the same rows/);
    await run(db, 'UPDATE products SET supplier_id = 42 WHERE id IN (SELECT id FROM p42); DROP TABLE p42;');
    expect((await attempt(PUZZLES[0])).solved).toBe(true);
  }, 60_000);

  it('redraws edited tables: a new column widens a building, a new key is a dirt road until it is indexed', async () => {
    const city = async () => layoutCity(await catalog(db, catalogSql));
    const before = await city();
    const width = (l: typeof before, name: string) => l.buildings.find((b) => b.name === name)!.columns;
    const road = (l: typeof before) => l.roads.find((r) => r.from === 'public.reviews' && r.to === 'public.warehouses' && r.fromColumns.includes('warehouse_id'));
    await run(db, 'ALTER TABLE reviews ADD COLUMN warehouse_id int REFERENCES warehouses(id);');
    const added = await city();
    expect(width(added, 'reviews')).toBe(width(before, 'reviews') + 1);
    expect(added.roads.length).toBe(before.roads.length + 1);
    expect(road(added)?.indexed).toBe(false);
    await run(db, 'CREATE INDEX ON reviews (warehouse_id);');
    expect(road(await city())?.indexed).toBe(true);
    await run(db, 'ALTER TABLE reviews DROP COLUMN warehouse_id;');
    const back = await city();
    expect(back.roads.length).toBe(before.roads.length);
    expect(width(back, 'reviews')).toBe(width(before, 'reviews'));
  }, 60_000);

  it('shows the dead rows a rolled-back update leaves, until VACUUM', async () => {
    const custs = async () =>
      layoutCity(await catalog(db, catalogSql)).buildings.find((b) => b.name === 'customers')!.problems.find((p) => p.kind === 'dead-rows');
    expect(await custs()).toBeUndefined();
    await explain(db, 'UPDATE customers SET tier = tier;'); // played, so rolled back: 60k dead versions
    const found = await custs();
    expect(found?.severity).toBe('major');
    expect(found?.message).toMatch(/of the rows in customers are dead/);
    await run(db, 'VACUUM customers;');
    expect(await custs()).toBeUndefined();
  }, 60_000);

  it('rolls back what a played query changes', async () => {
    const count = async () => (await db.query<{ n: number }>('SELECT count(*)::int AS n FROM reviews')).rows[0].n;
    const n = await count();
    const plan = await explain(db, 'DELETE FROM reviews WHERE rating = 1;');
    expect(JSON.stringify(plan)).toContain('"Node Type":"ModifyTable"');
    expect(await count()).toBe(n);
  });

  it('passes Postgres errors through in its words', async () => {
    await expect(explain(db, 'SELECT * FROM nowhere')).rejects.toThrow(/relation "nowhere" does not exist/);
    // and the town still works after
    expect(await exists(db, 'SELECT 1')).toBe(true);
  });
});
