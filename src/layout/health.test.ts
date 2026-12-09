import { describe, expect, it } from 'vitest';
import type { CatalogIndex, CatalogTable } from '../catalog/types';
import { healthMarks, healthProblems, shortDate } from './health';

const pk: CatalogIndex = { name: 't_pkey', columns: ['id'], unique: true, primary: true, expression: false, partial: false, scans: 0, bytes: 50e6 };
const table = (over: Partial<CatalogTable> = {}): CatalogTable => ({
  schema: 'public', name: 'orders', kind: 'table', rows: 250_000, bytes: 40e6, toastBytes: 0, rls: false, partitions: 0,
  triggers: 0, columns: [], indexes: [pk], statistics: [], seqScans: 1, idxScans: 1, deadRows: 0, lastVacuum: null, analyzed: true,
  ...over,
});
const idx = (over: Partial<CatalogIndex>): CatalogIndex => ({ name: 'orders_status_idx', columns: ['status'], unique: false, primary: false, expression: false, partial: false, ...over });
const kinds = (t: CatalogTable, since?: string | null) => healthProblems(t, since).map((p) => `${p.kind}:${p.severity}`);

describe('the health inspector', () => {
  it('finds nothing wrong with a healthy table', () => {
    expect(kinds(table())).toEqual([]);
  });

  it('calls an idle index unused, by its size; never a key or unique one, or one it has no counts for', () => {
    const t = table({ indexes: [pk, idx({ scans: 0, bytes: 24e6 }), idx({ name: 'b', scans: 0, bytes: 200_000 }), idx({ name: 'c', scans: 0, bytes: 8_000 })] });
    expect(kinds(t)).toEqual(['unused-index:major', 'unused-index:minor']);
    const [p] = healthProblems(t, '2026-11-02T10:00:00+00:00');
    expect(p.subject).toBe('orders_status_idx');
    expect(p.message).toMatch(/^orders_status_idx on orders \(status\) hasn't been used since Nov 2, 2026, and takes 23 MB/);
    expect(healthProblems(t, null)[0].message).toMatch(/since statistics were last reset/);
    expect(kinds(table({ indexes: [pk, idx({ unique: true, scans: 0, bytes: 24e6 })] }))).toEqual([]);
    expect(kinds(table({ indexes: [pk, idx({ scans: 3, bytes: 24e6 })] }))).toEqual([]);
    expect(kinds(table({ indexes: [pk, idx({ bytes: 24e6 })] }))).toEqual([]); // no scan counts: no verdict
  });

  it('flags a table full of dead rows', () => {
    expect(kinds(table({ rows: 100_000, deadRows: 60_000 }))).toEqual(['dead-rows:major']);
    expect(kinds(table({ rows: 4_000, deadRows: 2_000 }))).toEqual(['dead-rows:minor']);
    expect(kinds(table({ rows: 1_000_000, deadRows: 60_000 }))).toEqual([]); // 6%: autovacuum's business
    const [p] = healthProblems(table({ rows: 100_000, deadRows: 60_000, lastVacuum: '2026-10-01T00:00:00Z' }));
    expect(p.message).toMatch(/^38% of the rows in orders are dead: 60k old versions .* Last vacuumed Oct 1, 2026\. VACUUM orders reclaims them\.$/);
  });

  it('flags a missing primary key, and a table never analyzed', () => {
    expect(kinds(table({ indexes: [] }))).toEqual(['no-primary-key:major']);
    expect(kinds(table({ indexes: [], rows: 12 }))).toEqual(['no-primary-key:minor']);
    expect(kinds(table({ analyzed: false, rows: 0 }))).toEqual(['never-analyzed:major']);
    expect(kinds(table({ analyzed: false, rows: 0, bytes: 16_384 }))).toEqual([]);
  });

  it('leaves views and partitioned parents alone, and older catalogs without the numbers', () => {
    expect(kinds(table({ kind: 'view', indexes: [], analyzed: false }))).toEqual([]);
    expect(kinds(table({ kind: 'partitioned', indexes: [] }))).toEqual([]);
    expect(kinds(table({ deadRows: undefined, analyzed: undefined, indexes: [pk, idx({})] }))).toEqual([]);
  });

  it('reads dates as Postgres writes them in JSON', () => {
    expect(shortDate('2026-11-02T10:22:33.12+00:00')).toBe('Nov 2, 2026');
    expect(shortDate('not a date')).toBe(null);
    expect(shortDate(null)).toBe(null);
  });

  it('turns problems into what the city draws', () => {
    const marks = (t: CatalogTable) => healthMarks({ problems: healthProblems(t), elevators: t.indexes.filter((i) => !i.primary).length });
    expect(marks(table())).toEqual({ idleElevators: 0, deadRows: null, boarded: false, unsurveyed: false });
    const sick = table({
      indexes: [idx({ scans: 0, bytes: 24e6 }), idx({ name: 'b', scans: 0, bytes: 200_000 }), idx({ name: 'c', scans: 9, bytes: 1e6 })],
      rows: 0, deadRows: 5_000, analyzed: false,
    });
    expect(marks(sick)).toEqual({ idleElevators: 2, deadRows: 'minor', boarded: true, unsurveyed: true });
  });
});
