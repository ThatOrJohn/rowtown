import { describe, expect, it } from 'vitest';
import { layoutCity } from '../layout/layout';
import { anonymize, shareableType } from './anonymize';
import { demoTown } from './demo-town';
import { decodeCatalog, encodeCatalog, isSharedCity } from './share';
import { syntheticCatalog } from './synthetic';
import type { Catalog } from './types';

/** Every string value in a catalog (not its keys). */
function values(v: unknown, out: string[] = []): string[] {
  if (typeof v === 'string') out.push(v);
  else if (Array.isArray(v)) for (const x of v) values(x, out);
  else if (v && typeof v === 'object') for (const x of Object.values(v)) values(x, out);
  return out;
}

/** Every name a catalog holds. */
function names(c: Catalog): Set<string> {
  const s = new Set<string>([c.database]);
  for (const t of c.tables) {
    if (t.schema !== 'public') s.add(t.schema);
    s.add(t.name);
    for (const col of t.columns) s.add(col.name);
    for (const i of t.indexes) s.add(i.name);
    for (const st of t.statistics ?? []) [st.name, ...st.expressions].forEach((n) => s.add(n));
  }
  for (const fk of c.foreignKeys) s.add(fk.name);
  return s;
}

describe('sharing a city', () => {
  it('round-trips a catalog through a link', async () => {
    const hash = await encodeCatalog(demoTown);
    expect(isSharedCity(`#${hash}`)).toBe(true);
    expect(hash.length).toBeLessThan(3000);
    expect(hash).toMatch(/^city=1\.[A-Za-z0-9_-]+$/);
    const back = await decodeCatalog(`#${hash}`);
    expect(back.ok && back.catalog).toEqual(demoTown);
  });

  it('says what is wrong with a broken link', async () => {
    const hash = await encodeCatalog(demoTown);
    const cut = await decodeCatalog(hash.slice(0, hash.length / 2));
    expect(cut.ok).toBe(false);
    expect(await decodeCatalog('#somewhere')).toEqual({ ok: false, error: 'This link has no city in it.' });
  });

  it('takes every name out, and keeps the shape', () => {
    for (const c of [demoTown, syntheticCatalog(120)]) {
      const { catalog } = anonymize(c);
      const left = values(catalog);
      for (const n of names(c)) expect(left, n).not.toContain(n);
      const [a, b] = [layoutCity(c), layoutCity(catalog)];
      expect(b.buildings.length).toBe(a.buildings.length);
      expect(b.roads.length).toBe(a.roads.length);
      expect(b.buildings.map((x) => x.rows).sort()).toEqual(a.buildings.map((x) => x.rows).sort());
      expect(b.buildings.filter((x) => x.problems.length).length).toBe(a.buildings.filter((x) => x.problems.length).length);
    }
  });

  it('keeps built-in types and hides custom ones', () => {
    for (const t of ['integer', 'text', 'numeric(10,2)', 'timestamp with time zone', 'character varying(80)', 'jsonb', 'uuid[]', 'double precision']) {
      expect(shareableType(t)).toBe(t);
    }
    expect(shareableType('order_status')).toBe('custom type');
    expect(shareableType('order_status[]')).toBe('custom type[]');
  });
});
