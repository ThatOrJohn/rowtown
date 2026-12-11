// Traffic: reading statements for their tables, rates from snapshots, lines on the demo town, and sql/traffic.sql
// against a real PGlite with pg_stat_statements (small tables: runs with the unit tests).
import { PGlite } from '@electric-sql/pglite';
import { pg_stat_statements } from '@electric-sql/pglite/contrib/pg_stat_statements';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import trafficSql from '../../sql/traffic.sql?raw';
import { demoTown } from '../catalog/demo-town';
import { SCHEMA } from '../demo/seed';
import { layoutCity } from '../layout/layout';
import { countStatements, random, traffic, trafficReset, work } from '../live/town';
import { parseTraffic, trafficRates } from './snapshot';
import type { TrafficSnapshot } from './snapshot';
import { tablesIn } from './tables';
import { buildTraffic, buildingsFor, lineLabel, trafficState, trafficTags } from './traffic';
import { WORKLOAD } from './workload';

const names = (sql: string) => tablesIn(sql).map((r) => (r.schema ? `${r.schema}.${r.name}` : r.name));

describe('tables in a statement', () => {
  it('reads FROM, JOIN, comma lists and schemas', () => {
    expect(names('SELECT * FROM orders o, regions r JOIN public.customers c ON c.region_id = r.id WHERE x = $1')).toEqual([
      'orders', 'regions', 'public.customers',
    ]);
    expect(names('select 1 from "Weird Name" as w, other')).toEqual(['Weird Name', 'other']);
  });

  it('reads writes', () => {
    expect(names('INSERT INTO reviews (id, rating) VALUES ($1, $2)')).toEqual(['reviews']);
    expect(names('UPDATE orders SET status = $1 FROM customers c WHERE c.id = orders.customer_id')).toEqual(['orders', 'customers']);
    expect(names('DELETE FROM payments USING orders WHERE orders.id = payments.order_id')).toEqual(['payments', 'orders']);
  });

  it('leaves out CTE names, subqueries, functions and FROM inside expressions', () => {
    expect(names('WITH recent AS (SELECT * FROM orders), big(n) AS MATERIALIZED (SELECT 1) SELECT * FROM recent JOIN big ON true')).toEqual(['orders']);
    expect(names('SELECT extract(year FROM created_at), substring(name FROM $1) FROM products, generate_series($2, $3) g')).toEqual(['products']);
    expect(names('SELECT * FROM (SELECT * FROM shipments) s WHERE a IS DISTINCT FROM b')).toEqual(['shipments']);
    expect(names("SELECT 'from fake' FROM real_one")).toEqual(['real_one']);
  });
});

describe('rates', () => {
  const snap = (at: string, calls: number, totalMs: number, since = '2026-12-01T00:00:00Z'): TrafficSnapshot => ({
    version: 1, kind: 'traffic', database: 'd', sampledAt: at, since,
    statements: [{ id: '1', query: 'SELECT * FROM orders WHERE id = $1', calls, totalMs, rows: calls }],
  });

  it('averages since the reset with one snapshot', () => {
    const r = trafficRates(snap('2026-12-01T01:00:00Z', 3600, 7200));
    expect(r.between).toBe(false);
    expect(r.statements[0].perSecond).toBeCloseTo(1);
    expect(r.statements[0].meanMs).toBeCloseTo(2);
  });

  it('takes what happened between two snapshots of the same counters', () => {
    const r = trafficRates(snap('2026-12-01T01:00:10Z', 3700, 7400), snap('2026-12-01T01:00:00Z', 3600, 7200));
    expect(r.between).toBe(true);
    expect(r.seconds).toBe(10);
    expect(r.statements[0].perSecond).toBeCloseTo(10);
    // Counters reset in between: back to one snapshot's average.
    expect(trafficRates(snap('2026-12-01T01:00:10Z', 5, 5, '2026-12-01T01:00:05Z'), snap('2026-12-01T01:00:00Z', 3600, 7200)).between).toBe(false);
  });

  it('reads what SQL clients wrap it in, and says what is wrong', () => {
    const doc = snap('2026-12-01T01:00:00Z', 1, 1);
    const wrapped = JSON.stringify([{ traffic: JSON.stringify(doc) }]);
    expect(parseTraffic(wrapped)).toEqual({ ok: true, snapshot: doc });
    expect(parseTraffic('{"version":1,"tables":[],"foreignKeys":[]}')).toMatchObject({ ok: false, error: expect.stringContaining('catalog') });
    expect(parseTraffic('nope').ok).toBe(false);
  });
});

describe('traffic on the demo town', () => {
  const city = layoutCity(demoTown);

  it('sends every workload statement to the buildings it names', () => {
    for (const w of WORKLOAD) expect(buildingsFor(w.sql, city).length, w.sql).toBeGreaterThan(0);
    expect(buildingsFor('SELECT * FROM nowhere', city)).toEqual([]);
    expect(lineLabel('SELECT * FROM orders JOIN customers ON true', ['public.orders', 'public.customers'])).toBe('SELECT orders, customers');
  });

  it('draws lines from the dock, cars along them, and tags on the busiest buildings', () => {
    const rates = {
      seconds: 10, between: true,
      statements: [
        { id: 'a', query: 'SELECT * FROM customers WHERE id = $1', calls: 1000, perSecond: 100, meanMs: 0.2, rowsPerCall: 1 },
        { id: 'b', query: 'SELECT count(*) FROM order_items WHERE sku = $1', calls: 5, perSecond: 0.5, meanMs: 250, rowsPerCall: 1 },
        { id: 'c', query: 'SELECT now()', calls: 50, perSecond: 5, meanMs: 0.01, rowsPerCall: 1 },
      ],
    };
    const t = buildTraffic(rates, city);
    expect(t.lines).toHaveLength(2);
    expect(t.elsewhere).toEqual({ statements: 1, perSecond: 5 });
    const slow = t.lines.find((l) => l.id === 'b')!;
    expect(slow.slow).toBe(true);
    expect(slow.path[0]).toEqual(t.dock);
    // The slow statement takes most of the time: order_items is the busiest building.
    expect(t.loads[0].id).toBe('public.order_items');
    expect(t.loads[0].share).toBeGreaterThan(0.8);
    const tags = trafficTags(t, city);
    expect(tags[0]).toMatchObject({ building: 'public.order_items', tone: 'miss' });
    expect(tags[tags.length - 1].key).toBe('traffic:dock');
    // Cars are on the road at any moment, and the frequent line has more of them.
    const s = trafficState(t, 30);
    const count = (i: number) => s.cars.filter((c) => c.line === i).length;
    const fast = t.lines.findIndex((l) => l.id === 'a');
    expect(count(fast)).toBeGreaterThan(count(t.lines.indexOf(slow)));
  });
});

describe('sql/traffic.sql on PGlite with pg_stat_statements', () => {
  let db: PGlite;
  beforeAll(async () => {
    db = await PGlite.create({ extensions: { pg_stat_statements } });
    await db.exec(SCHEMA);
    await db.exec(`INSERT INTO regions VALUES (1, 'North', 'UTC');
INSERT INTO customers SELECT g, 1, 'c' || g, 'standard', DATE '2024-01-01' FROM generate_series(1, 200) g;`);
    await countStatements(db);
    await trafficReset(db);
  }, 30_000);
  afterAll(() => db?.close());

  it('counts the workload, and leaves itself out', async () => {
    await work(db, 30, random(7));
    const first = await traffic(db, trafficSql);
    expect(first.since).not.toBeNull();
    const byCustomer = first.statements.find((s) => s.query === 'SELECT id, email, tier FROM customers WHERE id = $1');
    expect(byCustomer?.calls).toBeGreaterThan(0);
    expect(first.statements.some((s) => /pg_stat_statements/.test(s.query))).toBe(false);

    await work(db, 30, random(8));
    const second = await traffic(db, trafficSql);
    const rates = trafficRates(second, first);
    expect(rates.between).toBe(true);
    expect(rates.statements.length).toBeGreaterThan(0);
  });
});
