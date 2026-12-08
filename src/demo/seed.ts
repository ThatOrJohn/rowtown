// Ported from Plan Yard (src/seed.js). Plain strings only, so Node can run it with type stripping.
// Bump SEED_VERSION whenever this changes, then run `npm run gen:catalog`.

export const SEED_VERSION = 2;

// Schema and seed data for the yard, shared by scripts/gen.mjs (Node) and the projector page (browser).
// A small marketplace: 12 tables, about 1.8 million rows, generated in SQL with setseed so every run is the same data.
//
// The traps the stories rely on (the planner can't see any of them):
//   - refunded orders are always mobile, and mobile orders are always refunded. Postgres treats status and channel
//     as independent, so it multiplies 1 % by 1 % and expects a handful (query 1; fix: extended statistics)
//   - order lines keep a copy of the SKU sold, with no index on it: finding one SKU reads every line (query 3)
//   - product popularity is steeply skewed (a few hundred products sell most of the units); SKU-4242 sells rarely
//   - one carrier (Tortoise Freight) is slow, and "late" is an expression, delivered_at - shipped_at > 10, which the
//     planner can only guess at (query 4; fix: statistics on the expression)
//
// Sizes: 5 regions, 60,000 customers, 56 categories, 400 suppliers, 12,000 products, 10 warehouses, ~36,000
// inventory rows, 250,000 orders, ~875,000 order lines, ~240,000 payments, ~235,000 shipments, 80,000 reviews.

export const TABLES = ['reviews', 'shipments', 'payments', 'order_items', 'orders', 'inventory', 'warehouses', 'products', 'suppliers', 'categories', 'customers', 'regions'];

export const SCHEMA = `
CREATE TABLE regions (
  id        int PRIMARY KEY,
  name      text NOT NULL,
  timezone  text NOT NULL
);
CREATE TABLE customers (
  id         int PRIMARY KEY,
  region_id  int NOT NULL,
  email      text NOT NULL,
  tier       text NOT NULL,
  signup_at  date NOT NULL
);
CREATE TABLE categories (
  id         int PRIMARY KEY,
  parent_id  int,
  name       text NOT NULL
);
CREATE TABLE suppliers (
  id       int PRIMARY KEY,
  name     text NOT NULL,
  country  text NOT NULL
);
CREATE TABLE products (
  id           int PRIMARY KEY,
  sku          text NOT NULL UNIQUE,
  name         text NOT NULL,
  category_id  int NOT NULL,
  supplier_id  int NOT NULL,
  list_price   numeric(10,2) NOT NULL,
  launched_at  date NOT NULL
);
CREATE TABLE warehouses (
  id         int PRIMARY KEY,
  region_id  int NOT NULL,
  name       text NOT NULL
);
CREATE TABLE inventory (
  warehouse_id  int NOT NULL,
  product_id    int NOT NULL,
  on_hand       int NOT NULL,
  PRIMARY KEY (warehouse_id, product_id)
);
CREATE TABLE orders (
  id            int PRIMARY KEY,
  customer_id   int NOT NULL,
  warehouse_id  int NOT NULL,
  status        text NOT NULL,
  channel       text NOT NULL,
  created_at    date NOT NULL
);
CREATE TABLE order_items (
  id          int PRIMARY KEY,
  order_id    int NOT NULL,
  product_id  int NOT NULL,
  sku         text NOT NULL,          -- the SKU as sold, kept on the line: no index on it
  qty         int NOT NULL,
  price       numeric(10,2) NOT NULL
);
CREATE TABLE payments (
  id        int PRIMARY KEY,
  order_id  int NOT NULL,
  method    text NOT NULL,
  amount    numeric(12,2) NOT NULL,
  status    text NOT NULL,
  paid_at   date NOT NULL
);
CREATE TABLE shipments (
  id            int PRIMARY KEY,
  order_id      int NOT NULL,
  carrier       text NOT NULL,
  shipped_at    date NOT NULL,
  delivered_at  date
);
CREATE TABLE reviews (
  id           int PRIMARY KEY,
  product_id   int NOT NULL,
  customer_id  int NOT NULL,
  rating       int NOT NULL,
  created_at   date NOT NULL
);
`;

/** The seed in steps, so the loading card can say what is being stocked: [{ label, sql }]. */
export const SEED_STEPS: { label: string; sql: string }[] = [
  { label: 'regions, customers and the catalogue', sql: `
SELECT setseed(0.42);
INSERT INTO regions VALUES
  (1, 'North', 'America/Chicago'), (2, 'South', 'America/Chicago'), (3, 'East', 'America/New_York'),
  (4, 'West', 'America/Los_Angeles'), (5, 'Central', 'America/Denver');

-- customers lean north and south; a few are gold
INSERT INTO customers (id, region_id, email, tier, signup_at)
SELECT g,
       CASE WHEN r < 0.30 THEN 1 WHEN r < 0.55 THEN 2 WHEN r < 0.75 THEN 3 WHEN r < 0.90 THEN 4 ELSE 5 END,
       'customer' || g || '@example.com',
       CASE WHEN t < 0.05 THEN 'gold' WHEN t < 0.25 THEN 'silver' ELSE 'standard' END,
       DATE '2022-01-01' + floor(random() * 1500)::int
FROM (SELECT g, random() AS r, random() AS t FROM generate_series(1, 60000) g) s;

-- 8 departments, 6 aisles each
INSERT INTO categories (id, parent_id, name)
SELECT d, NULL, (ARRAY['Kitchen','Garden','Outdoors','Tools','Toys','Office','Pets','Bath'])[d] FROM generate_series(1, 8) d;
INSERT INTO categories (id, parent_id, name)
SELECT 8 + (d - 1) * 6 + a, d,
       (ARRAY['Kitchen','Garden','Outdoors','Tools','Toys','Office','Pets','Bath'])[d] || ' · ' ||
       (ARRAY['Essentials','Premium','Bulk','Seasonal','Clearance','Gifts'])[a]
FROM generate_series(1, 8) d, generate_series(1, 6) a;

INSERT INTO suppliers (id, name, country)
SELECT g, 'Supplier ' || g, (ARRAY['US','US','US','CA','MX','DE','JP','VN'])[1 + floor(random() * 8)::int]
FROM generate_series(1, 400) g;

INSERT INTO products (id, sku, name, category_id, supplier_id, list_price, launched_at)
SELECT g, 'SKU-' || CASE WHEN g < 10000 THEN lpad(g::text, 4, '0') ELSE g::text END,   -- lpad would cut 10000 to 1000
       (ARRAY['Sturdy','Compact','Deluxe','Classic','Folding','Eco','Heavy-duty','Mini'])[1 + floor(random() * 8)::int] || ' ' ||
       (ARRAY['Basket','Lantern','Trowel','Kettle','Crate','Ladder','Bucket','Clamp','Tray','Hamper'])[1 + floor(random() * 10)::int] || ' ' || g,
       9 + floor(random() * 48)::int,                     -- an aisle: categories 9-56
       1 + floor(random() * 400)::int,
       round((3 + random() * random() * 240)::numeric, 2),
       DATE '2020-01-01' + floor(random() * 2200)::int
FROM generate_series(1, 12000) g;

-- two warehouses per region
INSERT INTO warehouses (id, region_id, name)
SELECT g, 1 + (g - 1) / 2, (ARRAY['North','South','East','West','Central'])[1 + (g - 1) / 2] || ' ' || (ARRAY['A','B'])[1 + (g - 1) % 2]
FROM generate_series(1, 10) g;

-- each product is stocked in about three of them
INSERT INTO inventory (warehouse_id, product_id, on_hand)
SELECT w, p, floor(random() * 400)::int
FROM generate_series(1, 12000) p, generate_series(1, 10) w
WHERE random() < 0.3;
` },
  { label: '250,000 orders', sql: `
-- business grows: more recent orders; refunded orders are mobile and mobile orders refunded (the planner can't know)
INSERT INTO orders (id, customer_id, warehouse_id, status, channel, created_at)
SELECT o.g, o.cid, (c.region_id - 1) * 2 + 1 + floor(random() * 2)::int,
       CASE WHEN o.g % 100 = 0 THEN 'refunded' WHEN o.s < 0.04 THEN 'cancelled' WHEN o.s < 0.06 THEN 'pending' ELSE 'paid' END,
       CASE WHEN o.g % 100 = 0 THEN 'mobile' ELSE (ARRAY['web','web','store','phone'])[1 + floor(random() * 4)::int] END,
       DATE '2025-06-01' + floor(365 * sqrt(random()))::int
FROM (SELECT g, 1 + floor(random() * 60000)::int AS cid, random() AS s FROM generate_series(1, 250000) g) o
JOIN customers c ON c.id = o.cid;
` },
  { label: 'about 875,000 order lines', sql: `
-- 1 to 6 lines an order; products drawn steeply skewed (cube of a uniform): low ids sell most
INSERT INTO order_items (id, order_id, product_id, sku, qty, price)
SELECT row_number() OVER (), l.order_id, p.id, p.sku, l.qty, round((p.list_price * (0.85 + random() * 0.2))::numeric, 2)
FROM (SELECT o.id AS order_id, 1 + floor(12000 * power(random(), 3))::int AS pid, 1 + floor(random() * random() * 6)::int AS qty
      FROM orders o, generate_series(1, 1 + floor(random() * 6 + 0 * o.id)::int)) l   -- o.id: once per order, not once in all
JOIN products p ON p.id = l.pid;
` },
  { label: 'payments, shipments and reviews', sql: `
INSERT INTO payments (id, order_id, method, amount, status, paid_at)
SELECT row_number() OVER (), o.id,
       (ARRAY['card','card','card','paypal','gift card','apple pay'])[1 + floor(random() * 6)::int],
       t.total, CASE o.status WHEN 'refunded' THEN 'refunded' WHEN 'pending' THEN 'authorized' ELSE 'captured' END,
       o.created_at + floor(random() * 2)::int
FROM orders o
JOIN (SELECT order_id, sum(qty * price) AS total FROM order_items GROUP BY order_id) t ON t.order_id = o.id
WHERE o.status <> 'cancelled';

-- Tortoise Freight is slow; a few parcels of every carrier are still on the road
INSERT INTO shipments (id, order_id, carrier, shipped_at, delivered_at)
SELECT row_number() OVER (), s.id, s.carrier, s.shipped,
       CASE WHEN random() < 0.06 THEN NULL
            ELSE s.shipped + CASE s.carrier WHEN 'Tortoise Freight' THEN 3 + floor(random() * 10)::int ELSE 1 + floor(random() * 6)::int END END
FROM (SELECT o.id, o.created_at + 1 + floor(random() * 3)::int AS shipped,
             (ARRAY['Swift Parcel','Swift Parcel','Yard Express','Yard Express','Tortoise Freight','Postal'])[1 + floor(random() * 6)::int] AS carrier
      FROM orders o WHERE o.status IN ('paid', 'refunded')) s;

INSERT INTO reviews (id, product_id, customer_id, rating, created_at)
SELECT g, 1 + floor(12000 * power(random(), 3))::int, 1 + floor(random() * 60000)::int,
       (ARRAY[1,2,3,4,4,5,5,5])[1 + floor(random() * 8)::int], DATE '2025-06-01' + floor(random() * 365)::int
FROM generate_series(1, 80000) g;
` },
  { label: 'keys, indexes and statistics', sql: `
CREATE INDEX orders_status_channel_idx ON orders (status, channel);
CREATE INDEX orders_customer_id_idx ON orders (customer_id);
CREATE INDEX orders_created_at_idx ON orders (created_at);
CREATE INDEX order_items_order_id_idx ON order_items (order_id);
CREATE INDEX payments_order_id_idx ON payments (order_id);
CREATE INDEX shipments_order_id_idx ON shipments (order_id);
CREATE INDEX reviews_product_id_idx ON reviews (product_id);
CREATE INDEX products_category_id_idx ON products (category_id);

ALTER TABLE customers   ADD FOREIGN KEY (region_id)    REFERENCES regions(id);
ALTER TABLE categories  ADD FOREIGN KEY (parent_id)    REFERENCES categories(id);
ALTER TABLE products    ADD FOREIGN KEY (category_id)  REFERENCES categories(id),
                        ADD FOREIGN KEY (supplier_id)  REFERENCES suppliers(id);
ALTER TABLE warehouses  ADD FOREIGN KEY (region_id)    REFERENCES regions(id);
ALTER TABLE inventory   ADD FOREIGN KEY (warehouse_id) REFERENCES warehouses(id),
                        ADD FOREIGN KEY (product_id)   REFERENCES products(id);
ALTER TABLE orders      ADD FOREIGN KEY (customer_id)  REFERENCES customers(id),
                        ADD FOREIGN KEY (warehouse_id) REFERENCES warehouses(id);
ALTER TABLE order_items ADD FOREIGN KEY (order_id)     REFERENCES orders(id),
                        ADD FOREIGN KEY (product_id)   REFERENCES products(id);
ALTER TABLE payments    ADD FOREIGN KEY (order_id)     REFERENCES orders(id);
ALTER TABLE shipments   ADD FOREIGN KEY (order_id)     REFERENCES orders(id);
ALTER TABLE reviews     ADD FOREIGN KEY (product_id)   REFERENCES products(id),
                        ADD FOREIGN KEY (customer_id)  REFERENCES customers(id);

ANALYZE;
` },
];

export const SEED = SEED_STEPS.map((s) => s.sql).join('\n');
