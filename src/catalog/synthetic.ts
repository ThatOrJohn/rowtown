// A seeded synthetic catalog of any size, for testing layouts and render cost beyond the demo town.
// Open the app with ?tables=300 to use one. Shapes are plausible, not realistic: a few hub tables that many refer
// to, schemas of uneven size, row counts spread over six orders of magnitude, and some unindexed foreign keys.

import type { Catalog, CatalogForeignKey, CatalogTable } from './types';

function rng(seed: number) {
  let s = seed >>> 0 || 1;
  return () => {
    s ^= s << 13;
    s ^= s >>> 17;
    s ^= s << 5;
    return (s >>> 0) / 0xffffffff;
  };
}

export function syntheticCatalog(count: number, seed = 1): Catalog {
  const r = rng(seed * 7919 + count);
  const schemas = ['public', 'billing', 'ops', 'auth', 'analytics', 'catalog', 'support'].slice(
    0,
    Math.max(1, Math.min(7, Math.round(Math.sqrt(count) / 2))),
  );
  const tables: CatalogTable[] = [];
  for (let n = 0; n < count; n++) {
    const schema = schemas[Math.floor(Math.pow(r(), 1.6) * schemas.length)];
    const columns = 3 + Math.floor(r() * 12);
    const rows = Math.round(Math.pow(10, 1 + r() * 5.5));
    tables.push({
      schema,
      name: `t${String(n).padStart(3, '0')}`,
      kind: 'table',
      rows,
      bytes: rows * (60 + columns * 20),
      toastBytes: r() < 0.15 ? rows * 200 : 0,
      rls: r() < 0.06,
      partitions: 0,
      triggers: r() < 0.1 ? 1 : 0,
      // Not from r(): adding these left every synthetic city where it was.
      statistics:
        n % 17 === 0 && columns > 3
          ? [{ name: `t${n}_c1_c2_stats`, columns: ['c1', 'c2'], expressions: [], kinds: ['dependencies', 'mcv'] }]
          : [],
      columns: Array.from({ length: columns }, (_, k) => ({
        name: k === 0 ? 'id' : `c${k}`,
        type: k === 0 ? 'bigint' : 'text',
        notNull: k === 0,
      })),
      indexes: [
        { name: `t${n}_pkey`, columns: ['id'], unique: true, primary: true, expression: false, partial: false },
        ...Array.from({ length: Math.floor(r() * 3) }, (_, k) => ({
          name: `t${n}_c${k + 1}_idx`,
          columns: [`c${k + 1}`],
          unique: false,
          primary: false,
          expression: false,
          partial: false,
        })),
      ],
      seqScans: null,
      idxScans: null,
    });
  }
  // Foreign keys: mostly to a few hubs (preferential), within the same schema more often than not.
  const foreignKeys: CatalogForeignKey[] = [];
  const hubs = tables.slice(0, Math.max(2, Math.round(count / 12)));
  for (const [n, t] of tables.entries()) {
    if (n === 0) continue;
    const refs = r() < 0.15 ? 0 : 1 + Math.floor(r() * 2.2);
    for (let k = 0; k < refs; k++) {
      const pool = r() < 0.55 ? hubs : tables.slice(0, n);
      const same = pool.filter((x) => x.schema === t.schema && x !== t);
      const choices = same.length > 0 && r() < 0.7 ? same : pool.filter((x) => x !== t);
      if (choices.length === 0) continue;
      const to = choices[Math.floor(r() * choices.length)];
      const col = `${to.name}_id`;
      if (t.columns.some((c) => c.name === col)) continue;
      t.columns.push({ name: col, type: 'bigint', notNull: true });
      if (r() < 0.6) {
        t.indexes.push({ name: `${t.name}_${col}_idx`, columns: [col], unique: false, primary: false, expression: false, partial: false });
      }
      foreignKeys.push({
        name: `${t.name}_${col}_fkey`,
        from: { schema: t.schema, table: t.name, columns: [col] },
        to: { schema: to.schema, table: to.name, columns: ['id'] },
      });
    }
  }
  // Health: some of every kind the inspector finds, so the city's drawings of them can be seen. From n, not r(), so
  // adding them left every synthetic city where it was.
  for (const [n, t] of tables.entries()) {
    t.deadRows = n % 7 === 3 ? Math.round(t.rows * (n % 2 ? 0.6 : 0.3)) : Math.round(t.rows * 0.01);
    t.lastVacuum = null;
    t.analyzed = true;
    if (n % 23 === 5 && t.bytes >= 1024 * 1024) {
      t.analyzed = false;
      t.rows = 0; // what Postgres reports for a table it has never counted
    }
    if (n % 11 === 7) t.indexes = t.indexes.filter((ix) => !ix.primary);
    t.indexes = t.indexes.map((ix, k) => ({
      ...ix,
      bytes: Math.max(16384, Math.round(t.bytes * 0.2)),
      scans: !ix.primary && (n + k) % 5 === 0 ? 0 : 100 + n,
    }));
  }
  return {
    version: 1,
    database: `synthetic_${count}`,
    generatedAt: 'synthetic',
    statsSince: '2026-11-01T00:00:00Z',
    tables,
    foreignKeys,
  };
}
