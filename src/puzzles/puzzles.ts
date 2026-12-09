// Puzzle levels on the live demo town: a delivery (a query you may not change), a goal, and the town to change until
// the goal is met. The query is fixed; indexes, statistics and ANALYZE are yours. The delivery must still arrive:
// a level checks the query's answer against the one the untouched town gives, so emptying a table is no solution.
//
// Pure: the level data and the judging. Numbers below were measured on the seed (src/demo/seed.ts); the live tests
// (src/live/town.test.ts) check that each level starts unsolved, that its answer solves it, and the answer hashes.

import { formatCount } from '../layout/scale';
import type { Trip } from '../trips/trip';
import { tripWork } from '../trips/trip';

export type Goal =
  /** Visit fewer floors: rows the scans read, kept or thrown away. */
  | { kind: 'floors'; under: number }
  /** The planner's row guess at a table's scans, within this factor of what it really found. */
  | { kind: 'guess'; relation: string; within: number };

export interface Puzzle {
  id: string;
  title: string;
  /** What's asked, in a sentence or two. */
  brief: string;
  sql: string;
  goal: Goal;
  /** md5 of the query's rows, sorted, on the untouched town (see answerHashSql in src/live/sql.ts). */
  answer: string;
  hints: string[];
  /** One change that solves it. Not the only one. */
  solution: string;
  /** What it teaches, shown once solved. */
  lesson: string;
}

export const PUZZLES: Puzzle[] = [
  {
    id: 'supplier',
    title: 'Supplier 42’s catalogue',
    brief: 'Supplier 42 wants a list of their 35 products. Today the trip walks all 12,000 floors of products to find them.',
    sql: `SELECT p.sku, p.name, p.list_price
FROM products p
WHERE p.supplier_id = 42
ORDER BY p.list_price DESC`,
    goal: { kind: 'floors', under: 100 },
    answer: 'bb6937c5dc67e88aa60ef22f2f03ceee',
    hints: [
      'Look at the road from products to suppliers: it is a dirt road, a foreign key with no index.',
      'An index on the column the query filters on lets the trip go straight to the right floors.',
    ],
    solution: 'CREATE INDEX ON products (supplier_id);',
    lesson: 'Postgres does not index a foreign key for you. Paving a dirt road helps every query that follows it.',
  },
  {
    id: 'tortoise',
    title: 'Tortoise parcels still on the road',
    brief: 'Which Tortoise Freight parcels shipped since May are still out? 421 of them, found by reading all 235,000 shipments.',
    sql: `SELECT o.id, o.created_at, s.shipped_at
FROM shipments s
JOIN orders o ON o.id = s.order_id
WHERE s.carrier = 'Tortoise Freight'
  AND s.delivered_at IS NULL
  AND s.shipped_at >= DATE '2026-05-01'`,
    goal: { kind: 'floors', under: 10_000 },
    answer: '65ee07db93c9380b6387393ace1a7fb7',
    hints: [
      'An index on carrier alone still reads about 40,000 rows: a sixth of all parcels go by Tortoise.',
      'One index can hold two columns. Put the one the query compares with = first, and the range after it.',
    ],
    solution: 'CREATE INDEX ON shipments (carrier, shipped_at);',
    lesson: 'A multi-column index narrows by each column in turn: equality first, then the range.',
  },
  {
    id: 'tortoise-partial',
    title: 'The same parcels, under 1,000 floors',
    brief: 'The same delivery, with a tighter goal. Almost every parcel has arrived, so most of an index on all of them is never used.',
    sql: `SELECT o.id, o.created_at, s.shipped_at
FROM shipments s
JOIN orders o ON o.id = s.order_id
WHERE s.carrier = 'Tortoise Freight'
  AND s.delivered_at IS NULL
  AND s.shipped_at >= DATE '2026-05-01'`,
    goal: { kind: 'floors', under: 1_000 },
    answer: '65ee07db93c9380b6387393ace1a7fb7',
    hints: [
      'Only 14,000 of 235,000 shipments have no delivered_at.',
      'An index can leave rows out: CREATE INDEX … WHERE … keeps only the rows that match.',
    ],
    solution: 'CREATE INDEX ON shipments (carrier, shipped_at) WHERE delivered_at IS NULL;',
    lesson: 'A partial index holds only the rows a query asks about: smaller, and every entry it reads is a match.',
  },
  {
    id: 'refunds',
    title: 'The refund desk',
    brief: 'How many refunded mobile orders are there? The planner guesses 22 and finds 2,500. Fix its guess, not the query.',
    sql: `SELECT count(*) AS refunds, min(created_at) AS first, max(created_at) AS last
FROM orders
WHERE status = 'refunded' AND channel = 'mobile'`,
    goal: { kind: 'guess', relation: 'orders', within: 2 },
    answer: '1464d4dc1a2a699692e77c1707585a21',
    hints: [
      'Every refunded order is a mobile order. The planner treats status and channel as independent, and multiplies their odds.',
      'An index won’t change its guess. Statistics on the two columns together will: CREATE STATISTICS, then ANALYZE.',
    ],
    solution: 'CREATE STATISTICS orders_status_channel (dependencies, mcv) ON status, channel FROM orders;\nANALYZE orders;',
    lesson: 'Extended statistics teach the planner how columns move together, so the plans built on its guesses fit the load.',
  },
];

/** The worst row guess at a table's scans: how far the planner's estimate was from what it found (1 = right). */
export function guessAt(trip: Trip, relation: string): number | null {
  let worst: number | null = null;
  for (const n of trip.nodes) {
    if (n.relation !== relation || !n.scan || n.loops === 0) continue;
    worst = Math.max(worst ?? 1, n.factor);
  }
  return worst;
}

export interface Verdict {
  solved: boolean;
  /** One line: where it stands against the goal. */
  says: string;
}

const NOT_DELIVERED = 'The delivery didn’t arrive as it should: the query no longer returns the same rows. Rebuild the town and try again.';

/** A goal in full (1,000, not 1k): it's a line to get under. */
const exact = (n: number) => n.toLocaleString('en-US');

const times = (x: number) => (x < 10 ? `${x.toFixed(1)}×` : `${Math.round(x)}×`);

/** Judge a run of a level's query: did the delivery arrive (same rows), and is the goal met? */
export function judge(puzzle: Puzzle, trip: Trip, answerHash: string): Verdict {
  const { goal } = puzzle;
  if (answerHash !== puzzle.answer) return { solved: false, says: NOT_DELIVERED };
  if (goal.kind === 'floors') {
    const read = Math.round(tripWork(trip).read);
    const solved = read < goal.under;
    return {
      solved,
      says: solved
        ? `Solved: ${formatCount(read)} floors visited, under ${exact(goal.under)}.`
        : `${formatCount(read)} floors visited. The goal is under ${exact(goal.under)}.`,
    };
  }
  const g = guessAt(trip, goal.relation);
  if (g === null) return { solved: false, says: `This run didn’t visit ${goal.relation}, so there was no guess to judge.` };
  const solved = g <= goal.within;
  return {
    solved,
    says: solved
      ? `Solved: the guess at ${goal.relation} is ${g < 1.5 ? 'about right' : `${times(g)} off`}, within ${times(goal.within)}.`
      : `The planner’s guess at ${goal.relation} is ${times(g)} off. The goal is within ${times(goal.within)}.`,
  };
}

/** The goal in words, for the level's card. */
export function goalText(goal: Goal): string {
  return goal.kind === 'floors'
    ? `Goal: visit fewer than ${exact(goal.under)} floors.`
    : `Goal: the planner’s guess at ${goal.relation} within ${times(goal.within)} of the truth.`;
}
