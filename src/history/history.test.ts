// Migration files, the statement splitter, and the demo town's history replayed in a real PGlite (schema only: a
// couple of seconds, so it runs with the unit tests).
import { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import catalogSql from '../../sql/catalog.sql?raw';
import { demoTown } from '../catalog/demo-town';
import type { Catalog } from '../catalog/types';
import { DEMO_MIGRATIONS } from '../demo/migrations';
import { tableId } from '../layout/layout';
import { migrationsFromFiles, naturalCompare } from './files';
import { replay, replayStatements, standIns } from './replay';
import type { ReplayStep } from './replay';
import { forReplay, splitStatements, upHalf } from './split';
import { buildTimelapse, describeChange, shapeOf } from './timelapse';

describe('splitting statements', () => {
  it('splits on top-level semicolons only', () => {
    const sql = `
      CREATE TABLE a (x text DEFAULT 'a;b');  -- one; still a comment
      /* a; /* nested; */ comment */
      CREATE FUNCTION f() RETURNS int LANGUAGE plpgsql AS $$ BEGIN RETURN 1; END; $$;
      CREATE FUNCTION g() RETURNS int LANGUAGE plpgsql AS $body$ BEGIN RETURN 2; END $body$;
      SELECT E'it\\'s; fine', "we;ird";
      CREATE FUNCTION h() RETURNS int LANGUAGE sql BEGIN ATOMIC SELECT 1; SELECT 2; END;
      ;;`;
    const parts = splitStatements(sql);
    expect(parts).toHaveLength(5);
    expect(parts[0]).toContain("'a;b'");
    expect(parts[2]).toContain('$body$');
    expect(parts[3]).toContain('"we;ird"');
    expect(parts[4]).toMatch(/SELECT 2; END$/);
  });

  it('takes the up half of dbmate and goose files', () => {
    expect(upHalf('-- migrate:up\nCREATE TABLE a (x int);\n-- migrate:down\nDROP TABLE a;')).not.toContain('DROP');
    const goose = upHalf('-- +goose Up\n-- +goose StatementBegin\nCREATE TABLE b (x int);\n-- +goose StatementEnd\n-- +goose Down\nDROP TABLE b;');
    expect(goose).toContain('CREATE TABLE b');
    expect(goose).not.toContain('DROP');
    expect(goose).not.toContain('StatementBegin');
  });

  it('leaves out transaction control and CONCURRENTLY', () => {
    expect(forReplay('BEGIN')).toBeNull();
    expect(forReplay('commit')).toBeNull();
    expect(forReplay('\\set ON_ERROR_STOP on')).toBeNull();
    expect(forReplay('CREATE UNIQUE INDEX CONCURRENTLY x ON t (a)')).toBe('CREATE UNIQUE INDEX x ON t (a)');
    expect(forReplay('DO $$ BEGIN PERFORM 1; END $$')).toContain('DO');
  });
});

describe('migration files', () => {
  it('orders them as a migration tool would, and leaves out down halves and seeds', () => {
    const files = [
      'V10__add_c.sql', 'V2__add_b.sql', 'V1__init.sql', 'R__views.sql', 'U2__undo_b.sql',
      '0002_more.down.sql', 'seed.sql', 'notes.txt', 'revert/x.sql',
    ].map((path) => ({ path, text: 'SELECT 1' }));
    const { migrations, leftOut } = migrationsFromFiles(files);
    expect(migrations.map((m) => m.path)).toEqual(['V1__init.sql', 'V2__add_b.sql', 'V10__add_c.sql', 'R__views.sql']);
    expect(migrations[0].title).toBe('init');
    expect(leftOut).toEqual(expect.arrayContaining(['U2__undo_b.sql', '0002_more.down.sql', 'seed.sql', 'revert/x.sql']));
  });

  it('reads Prisma folders and Supabase timestamps', () => {
    const { migrations } = migrationsFromFiles([
      { path: 'migrations/20230301120000_add_orders/migration.sql', text: '' },
      { path: 'migrations/20230101090000_init/migration.sql', text: '' },
      { path: 'supabase/migrations/20240102030405_add_profiles.sql', text: '' },
    ]);
    expect(migrations.map((m) => m.title)).toEqual(['init', 'add orders', 'add profiles']);
    expect(migrations[0].date).toBe('2023-01-01');
  });

  it('sorts numbers as numbers', () => {
    expect(['a10', 'a9', 'a100'].sort(naturalCompare)).toEqual(['a9', 'a10', 'a100']);
  });

  it('makes stand-ins for Supabase only when a migration needs them', () => {
    const plain = standIns([{ path: 'a.sql', title: 'a', date: null, sql: 'CREATE TABLE t (id int)' }]);
    expect(plain.tables).toEqual([]);
    const supa = standIns([{ path: 'a.sql', title: 'a', date: null, sql: 'CREATE TABLE p (id uuid REFERENCES auth.users)' }]);
    expect(supa.tables).toEqual(['auth.users']);
  });
});

describe('describing a change', () => {
  const base: Catalog = { version: 1, database: 'x', generatedAt: '', tables: [], foreignKeys: [] };
  const table = (name: string, columns: string[], indexes: { name: string; columns: string[] }[] = []) => ({
    schema: 'public', name, kind: 'table' as const, rows: 0, bytes: 0, toastBytes: 0, rls: false, partitions: 0, triggers: 0,
    columns: columns.map((c) => ({ name: c, type: 'int', notNull: true })),
    indexes: [{ name: `${name}_pkey`, columns: ['id'], unique: true, primary: true, expression: false, partial: false },
      ...indexes.map((i) => ({ ...i, unique: false, primary: false, expression: false, partial: false }))],
    seqScans: null, idxScans: null,
  });
  const fk = { name: 'b_a_id_fkey', from: { schema: 'public', table: 'b', columns: ['a_id'] }, to: { schema: 'public', table: 'a', columns: ['id'] } };

  it('names new tables and their dirt roads', () => {
    const after = { ...base, tables: [table('a', ['id']), table('b', ['id', 'a_id'])], foreignKeys: [fk] };
    expect(describeChange(base, after)).toBe('Built: a, b. New road: b → a, dirt: no index on it yet.');
  });

  it('says when an index paves a road', () => {
    const before = { ...base, tables: [table('a', ['id']), table('b', ['id', 'a_id'])], foreignKeys: [fk] };
    const after = { ...before, tables: [table('a', ['id']), table('b', ['id', 'a_id'], [{ name: 'b_a_idx', columns: ['a_id'] }])] };
    expect(describeChange(before, after)).toBe('Index on b (a_id): paves 1 dirt road.');
  });

  it('notices wider tables and torn-down ones', () => {
    const before = { ...base, tables: [table('a', ['id']), table('old', ['id'])] };
    const after = { ...base, tables: [table('a', ['id', 'name'])] };
    expect(describeChange(before, after)).toBe('Torn down: old. Wider: a (+name).');
  });
});

describe('the demo town’s history, replayed', () => {
  let db: PGlite;
  let steps: ReplayStep[];
  const migrations = migrationsFromFiles(DEMO_MIGRATIONS.map((m) => ({ path: m.path, text: m.sql }))).migrations;
  beforeAll(async () => {
    db = await PGlite.create();
    steps = await replay(db, migrations, catalogSql);
  }, 60_000);
  afterAll(() => db?.close());

  it('runs every statement', () => {
    expect(steps).toHaveLength(DEMO_MIGRATIONS.length);
    expect(steps.flatMap((s) => s.skipped)).toEqual([]);
    expect(steps.reduce((n, s) => n + s.ran, 0)).toBe(migrations.reduce((n, m) => n + replayStatements(m).length, 0));
  });

  it('ends exactly where the seed does', () => {
    const last = steps[steps.length - 1].catalog;
    const norm = (c: Catalog) => ({
      tables: c.tables.map((t) => ({
        id: tableId(t),
        columns: t.columns.map((x) => `${x.name} ${x.type} ${x.notNull}`).sort(),
        indexes: t.indexes.map((i) => `${i.name} ${i.columns.join(',')} ${i.unique} ${i.primary}`).sort(),
      })).sort((a, b) => a.id.localeCompare(b.id)),
      foreignKeys: c.foreignKeys.map((f) => `${f.from.table}.${f.from.columns} ${f.name} ${f.to.table}`).sort(),
    });
    expect(norm(last)).toEqual(norm(demoTown));
  });

  it('makes a time-lapse that keeps every building on its lot', () => {
    const lapse = buildTimelapse(steps.map((s) => ({ ...s })), demoTown, 'demo_town');
    // The role migration changes nothing drawn: folded into the frame before it.
    expect(lapse.frames).toHaveLength(DEMO_MIGRATIONS.length - 1);
    expect(lapse.frames[lapse.frames.length - 1].quiet).toEqual(['reporting role']);
    expect(lapse.frames[0].rising).toEqual(['public.customers']);
    // Nothing moves from frame to frame.
    const lot = new Map<string, string>();
    for (const f of lapse.frames) {
      for (const b of f.layout.buildings) {
        const at = `${b.center.x},${b.center.z}`;
        expect(lot.get(b.id) ?? at).toBe(at);
        lot.set(b.id, at);
      }
      expect(f.layout.bounds).toEqual(lapse.frames[0].layout.bounds);
    }
    // Wishlists stood for a while, then came down.
    const wish = lapse.frames.findIndex((f) => f.rising.includes('public.wishlists'));
    const gone = lapse.frames.findIndex((f) => f.says.startsWith('Torn down: wishlists'));
    expect(wish).toBeGreaterThan(0);
    expect(gone).toBeGreaterThan(wish);
    // Heights are today's: the last frame stands as the demo town does.
    const last = lapse.frames[lapse.frames.length - 1];
    expect(last.layout.totals.rows).toBe(demoTown.tables.reduce((s, t) => s + t.rows, 0));
    expect(shapeOf(last.catalog)).toBe(shapeOf({ ...demoTown, tables: demoTown.tables.filter((t) => t.kind === 'table') }));
  });

  it('paves the order roads when their indexes go in', () => {
    const lapse = buildTimelapse(steps, demoTown, 'demo_town');
    const f = lapse.frames.find((x) => x.title === 'index order lookups')!;
    expect(f.says).toBe('Indexes on order_items (order_id), orders (customer_id): paves 2 dirt roads.');
  });
});
