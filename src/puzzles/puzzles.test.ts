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
