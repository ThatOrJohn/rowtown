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
  | { kind: 'guess'; relation: string; within: number }
  /** Make the trip without stopping to sort. */
  | { kind: 'noSort' }
  /** Never go into the table: everything it needs comes from an index (an index-only scan, no heap fetches). */
  | { kind: 'indexOnly'; relation: string };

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
    id: 'reviews',
    title: 'The newest reviews',
    brief: 'The front page shows the 20 newest reviews. To find them, the trip reads all 80,000 and stops to sort them.',
    sql: `SELECT r.id, r.product_id, r.rating, r.created_at
FROM reviews r
ORDER BY r.created_at DESC, r.id DESC
LIMIT 20`,
    goal: { kind: 'noSort' },
    answer: 'dc841a177e780d5cf2345235e5f05eb3',
    hints: [
      'An index keeps its entries in order. Read one from the end, and the newest rows come first.',
      'The index has to match the ORDER BY: the same columns, in the same order.',
    ],
    solution: 'CREATE INDEX ON reviews (created_at, id);',
    lesson: 'An index is already sorted, so a query that orders by its columns can walk it and stop after 20 rows.',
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
    id: 'units',
    title: 'Units sold of product 7',
    brief: 'How many units of product 7 have sold? 3,737 order lines, and the trip reads all 874,000 to find them.',
    sql: `SELECT sum(qty) AS units
FROM order_items
WHERE product_id = 7`,
    goal: { kind: 'indexOnly', relation: 'order_items' },
    answer: '5d31a854727b0b4dd4ceb8387688a856',
    hints: [
      'An index on product_id finds the lines, but the trip still goes into order_items to read each qty.',
      'An index can carry extra columns it doesn’t sort by: CREATE INDEX … INCLUDE (…).',
      'If the trip still checks the table, the visibility map is out of date: VACUUM order_items.',
    ],
    solution: 'CREATE INDEX ON order_items (product_id) INCLUDE (qty);',
    lesson: 'A covering index holds every column the query needs, so the trip never leaves the elevator: an index-only scan.',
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
  if (goal.kind === 'noSort') {
    const sorts = trip.nodes.filter((n) => /Sort$/.test(n.type) && n.loops > 0);
    if (!sorts.length) return { solved: true, says: 'Solved: the trip never stopped to sort.' };
    // What a sort takes in, not the 20 it hands on: that's the work.
    const fed = Math.max(...sorts.map((s) => trip.nodes.filter((n) => n.parent === s.id).reduce((sum, n) => sum + n.rows, 0)));
    return { solved: false, says: `The trip still stops to sort ${formatCount(fed)} rows. The goal is no sort at all.` };
  }
  if (goal.kind === 'indexOnly') {
    const scans = trip.nodes.filter((n) => n.relation === goal.relation && n.scan && n.loops > 0);
    if (!scans.length) return { solved: false, says: `This run didn’t visit ${goal.relation} at all.` };
    const inside = scans.filter((n) => n.scan !== 'indexOnly');
    if (inside.length) {
      const how = inside.map((n) => n.label).join(' and ');
      return { solved: false, says: `The trip still goes into ${goal.relation} (${how}). The goal is to read everything from an index.` };
    }
    const fetches = scans.reduce((sum, n) => sum + (n.heapFetches ?? 0), 0);
    if (fetches > 0) {
      return { solved: false, says: `An index-only scan, but it still went into ${goal.relation} ${formatCount(fetches)} times to check rows are visible. The goal is none.` };
    }
    return { solved: true, says: `Solved: an index-only scan, and the trip never went into ${goal.relation}.` };
  }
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
  switch (goal.kind) {
    case 'floors':
      return `Goal: visit fewer than ${exact(goal.under)} floors.`;
    case 'guess':
      return `Goal: the planner’s guess at ${goal.relation} within ${times(goal.within)} of the truth.`;
    case 'noSort':
      return 'Goal: make the trip without stopping to sort.';
    case 'indexOnly':
      return `Goal: never go into ${goal.relation}; read everything from an index.`;
  }
}
