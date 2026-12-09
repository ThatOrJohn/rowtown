// The demo town's queries, with their plans recorded from the same seed the town is built from (Plan Yard's
// fixtures: EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) in PGlite). Three have a fix, recorded after applying it.
// The recordings load when first played, so they stay out of the first download.

/** A recorded plan, fetched on first use. */
export type Recording = () => Promise<unknown>;
const recording = (load: () => Promise<{ default: unknown }>): Recording => () => load().then((m) => m.default);


export interface DemoQuery {
  id: string;
  title: string;
  story: string;
  sql: string;
  plan: Recording;
  /** sql applies it, undo takes it away, check returns a row while it's in place (all run on the live town). */
  fix?: { label: string; says: string; sql: string; undo: string; check: string; plan: Recording };
}

export const DEMO_QUERIES: DemoQuery[] = [
  {
    id: 'q3',
    title: 'Who bought SKU-4242?',
    story: 'There is no index on the SKU, so the trip stops at every floor of order_items, 874k rows, to find 35.',
    sql: `SELECT c.email, o.created_at, oi.qty, p.name
FROM order_items oi
JOIN orders o ON o.id = oi.order_id
JOIN customers c ON c.id = o.customer_id
JOIN products p ON p.id = oi.product_id
WHERE oi.sku = 'SKU-4242'
ORDER BY o.created_at DESC`,
    plan: recording(() => import('./fixtures/plan-q3.json')),
    fix: {
      label: 'With an index on sku',
      says: 'The index takes the trip straight to the 35 rows: about 140 times faster.',
      sql: 'CREATE INDEX IF NOT EXISTS order_items_sku_idx ON order_items (sku);',
      undo: 'DROP INDEX IF EXISTS order_items_sku_idx;',
      check: "SELECT 1 FROM pg_indexes WHERE indexname = 'order_items_sku_idx'",
      plan: recording(() => import('./fixtures/plan-q3-fixed.json')),
    },
  },
  {
    id: 'q1',
    title: 'Refund report',
    story: 'The planner expects 16 refunded mobile orders and gets 1,902. Every trip after that was planned for the wrong load.',
    sql: `SELECT r.name AS region, cat.name AS department, count(*) AS lines, sum(oi.qty * oi.price) AS refunded
FROM orders o
JOIN customers c ON c.id = o.customer_id
JOIN regions r ON r.id = c.region_id
JOIN order_items oi ON oi.order_id = o.id
JOIN products p ON p.id = oi.product_id
JOIN categories cat ON cat.id = p.category_id
WHERE o.status = 'refunded' AND o.channel = 'mobile'
  AND o.created_at >= DATE '2025-12-01'
GROUP BY r.name, cat.name
ORDER BY refunded DESC
LIMIT 10`,
    plan: recording(() => import('./fixtures/plan-q1.json')),
    fix: {
      label: 'With extended statistics',
      says: 'Statistics that know refunds are always mobile improve the guess a lot, and the planner picks a different plan.',
      sql: 'CREATE STATISTICS IF NOT EXISTS orders_status_channel (dependencies, mcv) ON status, channel FROM orders; ANALYZE orders;',
      undo: 'DROP STATISTICS IF EXISTS orders_status_channel; ANALYZE orders;',
      check: "SELECT 1 FROM pg_statistic_ext WHERE stxname = 'orders_status_channel'",
      plan: recording(() => import('./fixtures/plan-q1-fixed.json')),
    },
  },
  {
    id: 'q2',
    title: 'Revenue by region',
    story: 'Big hash joins: every paid order line since spring meets lookup tables of orders, customers and regions.',
    sql: `SELECT r.name AS region, count(DISTINCT o.id) AS orders, sum(oi.qty * oi.price) AS revenue
FROM order_items oi
JOIN orders o ON o.id = oi.order_id
JOIN customers c ON c.id = o.customer_id
JOIN regions r ON r.id = c.region_id
WHERE o.created_at >= DATE '2026-04-01' AND o.status = 'paid'
GROUP BY r.name
ORDER BY revenue DESC`,
    plan: recording(() => import('./fixtures/plan-q2.json')),
  },
  {
    id: 'q4',
    title: 'Late deliveries',
    story: 'Which carriers took more than ten days? The planner has no idea how many parcels that is, so it guesses a third.',
    sql: `SELECT s.carrier, w.name AS warehouse, count(*) AS late, round(avg(s.delivered_at - s.shipped_at), 1) AS avg_days
FROM shipments s
JOIN orders o ON o.id = s.order_id
JOIN warehouses w ON w.id = o.warehouse_id
WHERE s.delivered_at - s.shipped_at > 10
GROUP BY s.carrier, w.name
ORDER BY late DESC
LIMIT 10`,
    plan: recording(() => import('./fixtures/plan-q4.json')),
    fix: {
      label: 'With statistics on lateness',
      says: 'The guess is now about right, and the plan stays the same: a good guess does not always mean a new plan.',
      sql: 'CREATE STATISTICS IF NOT EXISTS shipments_days ON (delivered_at - shipped_at) FROM shipments; ANALYZE shipments;',
      undo: 'DROP STATISTICS IF EXISTS shipments_days; ANALYZE shipments;',
      check: "SELECT 1 FROM pg_statistic_ext WHERE stxname = 'shipments_days'",
      plan: recording(() => import('./fixtures/plan-q4-fixed.json')),
    },
  },
];
