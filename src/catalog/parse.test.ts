import { describe, expect, it } from 'vitest';
import { demoTown } from './demo-town';
import { parseCatalog } from './parse';

const json = JSON.stringify(demoTown);

describe('parseCatalog', () => {
  it('reads the query output as is', () => {
    const r = parseCatalog(json);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.catalog.tables).toHaveLength(demoTown.tables.length);
    expect(r.catalog.foreignKeys).toHaveLength(demoTown.foreignKeys.length);
    expect(r.notes).toEqual([]);
  });

  it('unwraps what SQL clients give back: a catalog row, a list of rows, a JSON string', () => {
    for (const text of [
      JSON.stringify({ catalog: demoTown }),
      JSON.stringify([{ catalog: demoTown }]),
      JSON.stringify([{ catalog: json }]),
      JSON.stringify(json),
    ]) {
      const r = parseCatalog(text);
      expect(r.ok, text.slice(0, 40)).toBe(true);
      if (r.ok) expect(r.catalog.database).toBe('demo_town');
    }
  });

  it('accepts counts as strings and fills missing optional fields', () => {
    const t = demoTown.tables[0];
    const r = parseCatalog(
      JSON.stringify({ tables: [{ schema: t.schema, name: t.name, rows: '1200', columns: [{ name: 'id' }] }], foreignKeys: [] }),
    );
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.catalog.tables[0].rows).toBe(1200);
    expect(r.catalog.tables[0].indexes).toEqual([]);
    expect(r.catalog.tables[0].kind).toBe('table');
  });

  it('drops foreign keys that point outside the catalog, and says so', () => {
    const r = parseCatalog(JSON.stringify({ ...demoTown, tables: demoTown.tables.filter((t) => t.name !== 'regions') }));
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.catalog.foreignKeys.length).toBeLessThan(demoTown.foreignKeys.length);
    expect(r.notes.join(' ')).toMatch(/point outside the catalog/);
  });

  it('explains what is wrong', () => {
    const cases: [string, RegExp][] = [
      ['', /Nothing to read/],
      ['select 1', /not JSON/],
      ['{"rows": []}', /No "tables"/],
      ['{"tables": []}', /no tables/],
      ['{"version": 2, "tables": []}', /version 2/],
      ['{"tables": [{"name": "t", "rows": -3}]}', /rows should be a number/],
      ['{"tables": [{"schema": "public"}]}', /Table 1: name/],
    ];
    for (const [text, msg] of cases) {
      const r = parseCatalog(text);
      expect(r.ok, text).toBe(false);
      if (!r.ok) expect(r.error, text).toMatch(msg);
    }
  });
});
