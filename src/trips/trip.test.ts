import { describe, expect, it } from 'vitest';
import { demoTown } from '../catalog/demo-town';
import { layoutCity } from '../layout/layout';
import { buildTrip, crateCount, tripState } from './trip';
import q1 from './fixtures/plan-q1.json';
import q1Fixed from './fixtures/plan-q1-fixed.json';
import q2 from './fixtures/plan-q2.json';
import q3 from './fixtures/plan-q3.json';
import q3Fixed from './fixtures/plan-q3-fixed.json';
import q4 from './fixtures/plan-q4.json';
import q4Fixed from './fixtures/plan-q4-fixed.json';

const city = layoutCity(demoTown);
const plans = { q1, q1Fixed, q2, q3, q3Fixed, q4, q4Fixed };

/** A point lies on a street line: every cell boundary, at an odd multiple of half a pitch. */
function onStreet(p: { x: number; z: number }) {
  const h = city.pitch / 2;
  const odd = (v: number) => Math.abs(v / h - Math.round(v / h)) < 1e-6 && Math.abs(Math.round(v / h) % 2) === 1;
  return odd(p.x) || odd(p.z);
}

describe('trips', () => {
  it('crates are batches: one per half decade of rows', () => {
    expect(crateCount(0)).toBe(0);
    expect(crateCount(1)).toBe(1);
    expect(crateCount(35)).toBe(4);
    expect(crateCount(873_884)).toBe(12);
  });

  for (const [name, plan] of Object.entries(plans)) {
    it(`${name}: every scan is at its building, crates ride the streets, time runs forward`, () => {
      const trip = buildTrip(plan, city);
      expect(trip.missing).toEqual([]);
      for (const n of trip.nodes) {
        if (n.scan) expect(n.building, `${n.type} ${n.relation}`).not.toBeNull();
        expect(n.window[1]).toBeGreaterThanOrEqual(n.window[0]);
      }
      for (const leg of trip.legs) {
        if (leg.inside) continue;
        // Inner points of a path are on streets; the ends are buildings, corners or the dock.
        for (const p of leg.path.slice(1, -1)) expect(onStreet(p), `${leg.from} -> ${leg.to}`).toBe(true);
      }
      // A parent never hands rows up before its first input crate has arrived, nor a blocking one before all have.
      const byId = new Map(trip.nodes.map((n) => [n.id, n]));
      for (const leg of trip.legs) {
        if (leg.to === 'dock') continue;
        const parent = byId.get(leg.to)!;
        if (parent.blocking) expect(parent.window[0]).toBeGreaterThanOrEqual(leg.t1 + leg.travel - 1e-3);
      }
      // The clock maps back to the real run and never runs backwards.
      let last = -1;
      for (let t = 0; t <= trip.duration; t += 0.25) {
        const ms = trip.msAt(t);
        expect(ms).toBeGreaterThanOrEqual(last - 1e-9);
        last = ms;
      }
      expect(trip.msAt(trip.duration)).toBeCloseTo(trip.executionMs, 3);
      expect(trip.captions.at(-1)!.tone).toBe('done');
    });
  }

  it('q3 without its index: a seq scan reads every floor of order_items to keep 35 rows', () => {
    const trip = buildTrip(q3, city);
    const scan = trip.nodes.find((n) => n.scan === 'seq')!;
    expect(scan.building).toBe('public.order_items');
    expect(scan.rows).toBe(35);
    expect(scan.removed).toBeGreaterThan(800_000);
    expect(trip.captions.some((c) => /reads 87\dk rows to keep 35/.test(c.text))).toBe(true);
    // With the index, the same rows come by elevator, and the whole run is over 100x faster.
    const fixed = buildTrip(q3Fixed, city);
    expect(fixed.nodes.some((n) => n.scan === 'seq')).toBe(false);
    expect(fixed.nodes.find((n) => n.relation === 'order_items')!.scan).toBe('bitmap');
    expect(fixed.executionMs * 100).toBeLessThan(trip.executionMs);
  });

  it('q1: the misestimate starts at the orders index scan, and the caption names it', () => {
    const trip = buildTrip(q1, city);
    expect(trip.headline?.relation).toBe('orders');
    expect(Math.round(trip.headline!.factor)).toBe(119);
    expect(trip.captions.some((c) => c.tone === 'miss' && /expected 16 rows here and got 1.9k/.test(c.text))).toBe(true);
  });

  it('a hash is built in full before its join uses it', () => {
    const trip = buildTrip(q2, city);
    const hash = trip.nodes.find((n) => n.type === 'Hash')!;
    expect(hash.fill).not.toBeNull();
    expect(hash.window[0]).toBeGreaterThanOrEqual(hash.fill![1] - 1e-3);
  });

  it('tripState: crates on the move mid-run, the query home at the end', () => {
    const trip = buildTrip(q2, city);
    const mid = tripState(trip, (trip.start + trip.duration) / 2);
    expect(mid.vehicles.length).toBeGreaterThan(0);
    expect(mid.nodes.some((n) => n.active)).toBe(true);
    const end = tripState(trip, trip.duration);
    expect(end.vehicles).toEqual([]);
    expect(end.caption?.tone).toBe('done');
    expect(end.ms).toBeCloseTo(trip.executionMs, 3);
  });

  it('refuses plain EXPLAIN, and things that are not plans, in plain words', () => {
    const plain = JSON.parse(JSON.stringify(q3));
    const strip = (n: Record<string, unknown>) => {
      delete n['Actual Loops'];
      ((n.Plans as Record<string, unknown>[]) ?? []).forEach(strip);
    };
    strip(plain[0].Plan);
    expect(() => buildTrip(plain, city)).toThrow(/EXPLAIN ANALYZE/);
    expect(() => buildTrip('select 1', city)).toThrow(/not JSON/);
    expect(() => buildTrip({ tables: [] }, city)).toThrow(/No "Plan"/);
  });

  it('names tables the city does not have, and still runs', () => {
    const other = layoutCity({ ...demoTown, tables: demoTown.tables.filter((t) => t.name !== 'order_items') });
    const trip = buildTrip(q3, other);
    expect(trip.missing).toEqual(['order_items']);
    expect(tripState(trip, trip.duration / 2)).toBeTruthy();
  });
});

describe('trip routes', () => {
  it('never cut across a block: every step is along x or along z', () => {
    for (const plan of Object.values(plans)) {
      const trip = buildTrip(plan, city);
      for (const leg of trip.legs) {
        if (leg.inside) continue;
        leg.path.slice(1).forEach((p, i) => {
          const q = leg.path[i];
          const diagonal = Math.abs(p.x - q.x) > 1e-6 && Math.abs(p.z - q.z) > 1e-6;
          expect(diagonal, `${leg.from} -> ${leg.to}`).toBe(false);
        });
      }
    }
  });
});

describe('comparing runs', () => {
  it('q3 with its index: far fewer rows read, many times faster', async () => {
    const { tripWork, compareWork } = await import('./trip');
    const before = tripWork(buildTrip(q3, city));
    const after = tripWork(buildTrip(q3Fixed, city));
    expect(before.read).toBeGreaterThan(800_000);
    expect(after.read).toBeLessThan(1000);
    expect(compareWork(before, after, ['Before', 'With the index'])).toMatch(/Before: 70 ms, 87\dk rows read\. With the index: 0\.5 ms, .* 138× faster\./);
  });

  it('q1 with statistics: says how the guess changed', async () => {
    const { tripWork, compareWork } = await import('./trip');
    const line = compareWork(tripWork(buildTrip(q1, city)), tripWork(buildTrip(q1Fixed, city)), ['Before', 'After']);
    expect(line).toMatch(/worst guess: \d+× off, now/);
  });

  it('undoing a fix reads the other way, rounded the same', async () => {
    const { tripWork, compareWork } = await import('./trip');
    const line = compareWork(tripWork(buildTrip(q3Fixed, city)), tripWork(buildTrip(q3, city)), ['With the index', 'Without it']);
    expect(line).toMatch(/ 138× slower\.$/);
  });
});
