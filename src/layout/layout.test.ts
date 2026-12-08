import { describe, expect, it } from 'vitest';
import { demoTown } from '../catalog/demo-town';
import type { Catalog } from '../catalog/types';
import { syntheticCatalog } from '../catalog/synthetic';
import { isForeignKeyIndexed, layoutCity } from './layout';
import { floorsForRows, formatCount } from './scale';

describe('scale', () => {
  it('maps rows to floors on a log scale', () => {
    expect(floorsForRows(0)).toBe(1);
    expect(floorsForRows(10)).toBe(1);
    expect(floorsForRows(1_000)).toBe(8);
    expect(floorsForRows(1_000_000)).toBe(19);
    expect(floorsForRows(100_000_000)).toBe(26);
  });

  it('formats counts compactly', () => {
    expect(formatCount(240)).toBe('240');
    expect(formatCount(2_100)).toBe('2.1k');
    expect(formatCount(80_000)).toBe('80k');
    expect(formatCount(1_000_000)).toBe('1M');
    expect(formatCount(1_783_244)).toBe('1.8M');
  });
});

describe('layoutCity on the demo town', () => {
  const city = layoutCity(demoTown);

  it('places every table on its own block', () => {
    expect(city.buildings).toHaveLength(12);
    const cells = new Set(city.buildings.map((b) => `${b.cell.i},${b.cell.j}`));
    expect(cells.size).toBe(12);
  });

  it('is deterministic', () => {
    expect(layoutCity(demoTown)).toEqual(city);
  });

  it('finds the unindexed foreign keys and ranks them by the scan they cause', () => {
    const dirt = city.roads.filter((r) => !r.indexed).map((r) => `${r.from}.${r.fromColumns}`);
    expect(dirt.sort()).toEqual([
      'public.customers.region_id',
      'public.inventory.product_id',
      'public.order_items.product_id',
      'public.orders.warehouse_id',
      'public.products.supplier_id',
      'public.reviews.customer_id',
      'public.warehouses.region_id',
    ]);
    // The self-reference on categories is unindexed too, but it is not a road.
    expect(city.totals.dirtRoads).toBe(7);
    const problems = city.buildings.flatMap((b) => b.problems);
    const minor = problems.filter((p) => p.severity === 'minor');
    expect(minor).toHaveLength(2); // warehouses (10 rows) and categories (56)
    const worst = [...problems].sort((a, b) => b.cost - a.cost)[0];
    expect(worst.message).toMatch(/^order_items\.product_id/);
  });

  it('keeps self-references off the street grid', () => {
    expect(city.roads).toHaveLength(14);
    expect(city.buildings.find((b) => b.name === 'categories')!.selfReferences).toBe(1);
  });

  it('puts hub tables near the centre', () => {
    const dist = (name: string) => {
      const b = city.buildings.find((x) => x.name === name)!;
      return Math.abs(b.cell.i) + Math.abs(b.cell.j);
    };
    const maxDist = Math.max(...city.buildings.map((b) => Math.abs(b.cell.i) + Math.abs(b.cell.j)));
    expect(dist('orders')).toBeLessThan(maxDist);
    expect(dist('products')).toBeLessThan(maxDist);
  });

  it('routes roads along streets only', () => {
    const half = city.pitch / 2;
    for (const road of city.roads) {
      for (let k = 1; k < road.path.length; k++) {
        const a = road.path[k - 1];
        const b = road.path[k];
        expect(a.x === b.x || a.z === b.z).toBe(true);
      }
      // Interior points are street corners: odd multiples of half a pitch on both axes.
      for (const p of road.path.slice(1, -1)) {
        expect(Math.abs(Math.round(p.x / half)) % 2).toBe(1);
        expect(Math.abs(Math.round(p.z / half)) % 2).toBe(1);
      }
    }
  });

  it('counts street load across roads', () => {
    // Every half-block of every road's street path is one unit of load somewhere.
    const half = city.pitch / 2;
    const total = city.streets.reduce((s, seg) => s + seg.load, 0);
    const length = city.roads.reduce((s, r) => {
      // The first and last points are mid-block driveway mouths on the street line.
      let l = 0;
      for (let k = 1; k < r.path.length; k++) {
        l += Math.abs(r.path[k].x - r.path[k - 1].x) + Math.abs(r.path[k].z - r.path[k - 1].z);
      }
      return s + Math.round(l / half);
    }, 0);
    expect(total).toBeGreaterThan(0);
    expect(total).toBe(length);
    for (const seg of city.streets) expect(seg.load).toBe(seg.roadIds.length);
  });

  it('makes taller buildings for more rows', () => {
    const h = (name: string) => city.buildings.find((b) => b.name === name)!.height;
    expect(h('order_items')).toBeGreaterThan(h('orders'));
    expect(h('orders')).toBeGreaterThan(h('suppliers'));
    expect(h('suppliers')).toBeGreaterThan(h('regions'));
  });
});

describe('isForeignKeyIndexed', () => {
  const t = demoTown.tables.find((x) => x.name === 'orders')!;
  it('accepts an index whose leading columns match', () => {
    expect(isForeignKeyIndexed(t, ['customer_id'])).toBe(true);
  });
  it('rejects a missing index', () => {
    expect(isForeignKeyIndexed(t, ['warehouse_id'])).toBe(false);
  });
  it('accepts the leading column of a composite primary key', () => {
    const inv = demoTown.tables.find((x) => x.name === 'inventory')!;
    expect(isForeignKeyIndexed(inv, ['warehouse_id'])).toBe(true);
    expect(isForeignKeyIndexed(inv, ['product_id'])).toBe(false);
  });
  it('ignores expression and partial indexes', () => {
    const odd = {
      ...t,
      indexes: [
        { name: 'a', columns: ['warehouse_id'], unique: false, primary: false, expression: false, partial: true },
      ],
    };
    expect(isForeignKeyIndexed(odd, ['warehouse_id'])).toBe(false);
  });
});

describe('layoutCity at scale', () => {
  it('lays out 150 tables in a reasonable time', () => {
    const tables = Array.from({ length: 150 }, (_, n) => ({
      ...demoTown.tables[0],
      schema: n % 3 === 0 ? 'a' : n % 3 === 1 ? 'b' : 'c',
      name: `t${n}`,
      rows: (n * 7919) % 1_000_000,
    }));
    const foreignKeys = tables.slice(1).map((t, n) => ({
      name: `${t.name}_fk`,
      from: { schema: t.schema, table: t.name, columns: ['id'] },
      to: { schema: tables[Math.floor(n / 3)].schema, table: tables[Math.floor(n / 3)].name, columns: ['id'] },
    }));
    const catalog: Catalog = { ...demoTown, tables, foreignKeys };
    const started = performance.now();
    const city = layoutCity(catalog);
    expect(city.buildings).toHaveLength(150);
    expect(performance.now() - started).toBeLessThan(5_000);
  });

  it('lays out 500 tables quickly, deterministically, on streets only', () => {
    const catalog = syntheticCatalog(500);
    const started = performance.now();
    const city = layoutCity(catalog);
    expect(performance.now() - started).toBeLessThan(3_000);
    expect(city.buildings).toHaveLength(500);
    expect(new Set(city.buildings.map((b) => `${b.cell.i},${b.cell.j}`)).size).toBe(500);
    const again = layoutCity(catalog);
    expect(again.buildings.map((b) => b.cell)).toEqual(city.buildings.map((b) => b.cell));
  });

  it('handles tiny schemas: one table, and tables with no foreign keys', () => {
    const one: Catalog = { ...demoTown, tables: [demoTown.tables[0]], foreignKeys: [] };
    const city = layoutCity(one);
    expect(city.buildings).toHaveLength(1);
    expect(city.roads).toHaveLength(0);
    const loose: Catalog = { ...demoTown, foreignKeys: [] };
    expect(layoutCity(loose).buildings).toHaveLength(demoTown.tables.length);
  });
});
