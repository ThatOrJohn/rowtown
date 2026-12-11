// The demo town's traffic: what the marketplace's application asks of its database, statement by statement, with
// how often. The town's worker runs these at random by weight, with random keys, and pg_stat_statements counts them
// as it would count a real application's.
//
// Most are quick lookups by key. A few ride dirt roads (a customer's reviews, a product's stock) and read a whole
// table for a few rows; one is the reporting query that looks a SKU up on order lines with no index: rare, but slow
// enough to take a large share of the database's time. Fix it (CREATE INDEX on order_items (sku)) and watch that
// traffic speed up. Reads only, so running it changes nothing in the town.
// Plain TypeScript, no DOM: the worker imports it.

export interface WorkloadStatement {
  sql: string;
  /** Relative frequency. */
  weight: number;
  /** Fresh parameters for one call. */
  params: (r: () => number) => unknown[];
}

const int = (r: () => number, n: number) => 1 + Math.floor(r() * n);
const sku = (r: () => number) => {
  const g = int(r, 12000);
  return `SKU-${g < 10000 ? String(g).padStart(4, '0') : g}`;
};

export const WORKLOAD: WorkloadStatement[] = [
  { weight: 30, sql: 'SELECT id, email, tier FROM customers WHERE id = $1', params: (r) => [int(r, 60000)] },
  {
    weight: 24,
    sql: 'SELECT p.name, p.list_price, c.name AS category FROM products p JOIN categories c ON c.id = p.category_id WHERE p.sku = $1',
    params: (r) => [sku(r)],
  },
  {
    weight: 14,
    sql: 'SELECT id, status, created_at FROM orders WHERE customer_id = $1 ORDER BY created_at DESC LIMIT 20',
    params: (r) => [int(r, 60000)],
  },
  {
    weight: 14,
    sql: 'SELECT oi.qty, oi.price, p.name FROM order_items oi JOIN products p ON p.id = oi.product_id WHERE oi.order_id = $1',
    params: (r) => [int(r, 250000)],
  },
  {
    weight: 10,
    sql: 'SELECT rating, created_at FROM reviews WHERE product_id = $1 ORDER BY created_at DESC LIMIT 10',
    params: (r) => [int(r, 12000)],
  },
  { weight: 6, sql: 'SELECT carrier, shipped_at, delivered_at FROM shipments WHERE order_id = $1', params: (r) => [int(r, 250000)] },
  { weight: 6, sql: 'SELECT status, amount FROM payments WHERE order_id = $1', params: (r) => [int(r, 250000)] },
  {
    weight: 5,
    sql: 'SELECT w.name, i.on_hand FROM inventory i JOIN warehouses w ON w.id = i.warehouse_id WHERE i.product_id = $1',
    params: (r) => [int(r, 12000)],
  },
  { weight: 3, sql: 'SELECT count(*) FROM reviews WHERE customer_id = $1', params: (r) => [int(r, 60000)] },
  {
    weight: 3,
    sql: 'SELECT c.email, r.name AS region FROM customers c JOIN regions r ON r.id = c.region_id WHERE c.id = $1',
    params: (r) => [int(r, 60000)],
  },
  { weight: 1, sql: 'SELECT count(*) AS lines, sum(qty) AS units FROM order_items WHERE sku = $1', params: (r) => [sku(r)] },
];

const TOTAL = WORKLOAD.reduce((s, w) => s + w.weight, 0);

/** Pick a statement by weight. */
export function pickStatement(r: () => number): WorkloadStatement {
  let x = r() * TOTAL;
  for (const w of WORKLOAD) {
    x -= w.weight;
    if (x < 0) return w;
  }
  return WORKLOAD[WORKLOAD.length - 1];
}
