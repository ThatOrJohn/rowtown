import { describe, expect, it } from 'vitest';
import { demoTown } from '../catalog/demo-town';
import { layoutCity } from '../layout/layout';
import { buildTrip } from '../trips/trip';
import q1 from '../trips/fixtures/plan-q1.json';
import q1Fixed from '../trips/fixtures/plan-q1-fixed.json';
import q3 from '../trips/fixtures/plan-q3.json';
import q3Fixed from '../trips/fixtures/plan-q3-fixed.json';
import { goalText, guessAt, judge, PUZZLES } from './puzzles';
import type { Puzzle } from './puzzles';

const city = layoutCity(demoTown);
const trip = (plan: unknown) => buildTrip(plan, city);

/** A one-node plan: a scan of order_items, with heap fetches if it's index-only. */
const scan = (type: string, heapFetches?: number) => [
  {
    Plan: {
      'Node Type': type,
      'Relation Name': 'order_items',
      ...(type === 'Seq Scan' ? {} : { 'Index Name': 'order_items_product_id_qty_idx' }),
      ...(heapFetches === undefined ? {} : { 'Heap Fetches': heapFetches }),
      'Plan Rows': 3737,
      'Actual Rows': 3737,
      'Actual Loops': 1,
      'Actual Startup Time': 0.01,
      'Actual Total Time': 0.8,
    },
    'Execution Time': 0.9,
  },
];

const base: Omit<Puzzle, 'goal'> = { id: 't', title: 'T', brief: '', sql: 'SELECT 1', answer: 'abc', hints: [], solution: '', lesson: '' };

describe('puzzles', () => {
  it('judges floors visited against the goal', () => {
    const p: Puzzle = { ...base, goal: { kind: 'floors', under: 1000 } };
    const before = judge(p, trip(q3), 'abc');
    expect(before.solved).toBe(false);
    expect(before.says).toMatch(/874k floors visited\. The goal is under 1,000\./);
    const after = judge(p, trip(q3Fixed), 'abc');
    expect(after.solved).toBe(true);
    expect(after.says).toMatch(/^Solved: 140 floors visited/);
  });

  it('judges the planner’s guess at a table', () => {
    const p: Puzzle = { ...base, goal: { kind: 'guess', relation: 'orders', within: 2 } };
    expect(guessAt(trip(q1), 'orders')).toBeGreaterThan(10);
    expect(judge(p, trip(q1), 'abc').solved).toBe(false);
    const after = judge(p, trip(q1Fixed), 'abc');
    expect(after.solved).toBe(true);
    expect(after.says).toMatch(/about right/);
    expect(judge({ ...p, goal: { kind: 'guess', relation: 'nowhere', within: 2 } }, trip(q1Fixed), 'abc').says).toMatch(/didn’t visit nowhere/);
  });

  it('judges a trip that must not stop to sort', () => {
    const p: Puzzle = { ...base, goal: { kind: 'noSort' } };
    const sorted = judge(p, trip(q3), 'abc');
    expect(sorted.solved).toBe(false);
    expect(sorted.says).toMatch(/still stops to sort 35 rows/);
    expect(judge(p, trip(scan('Index Only Scan', 0)), 'abc').solved).toBe(true);
  });

  it('judges a trip that must stay out of the table', () => {
    const p: Puzzle = { ...base, goal: { kind: 'indexOnly', relation: 'order_items' } };
    expect(judge(p, trip(scan('Seq Scan')), 'abc').says).toMatch(/still goes into order_items \(Seq Scan\)/);
    expect(judge(p, trip(scan('Index Only Scan', 12)), 'abc').says).toMatch(/still went into order_items 12 times/);
    expect(judge(p, trip(scan('Index Only Scan', 0)), 'abc').solved).toBe(true);
  });

  it('is not solved when the delivery no longer arrives', () => {
    const p: Puzzle = { ...base, goal: { kind: 'floors', under: 1000 } };
    const v = judge(p, trip(q3Fixed), 'something else');
    expect(v.solved).toBe(false);
    expect(v.says).toMatch(/no longer returns the same rows/);
  });

  it('every level is complete', () => {
    const ids = new Set<string>();
    for (const p of PUZZLES) {
      expect(ids.has(p.id)).toBe(false);
      ids.add(p.id);
      expect(p.answer).toMatch(/^[0-9a-f]{32}$/);
      expect(p.hints.length).toBeGreaterThan(0);
      expect(p.solution).toBeTruthy();
      expect(goalText(p.goal)).toMatch(/^Goal: /);
    }
  });
});
