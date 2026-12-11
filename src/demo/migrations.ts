// The demo town's migration history: how a small marketplace might have grown into the schema in ./seed.ts, one
// migration at a time. Made up, but it ends exactly where the seed does (the live tests check that): replay it and
// the last frame is the demo town.
//
// It has the turns a real history has: tables that start narrow and widen, foreign keys added before anyone
// indexes them (dirt roads, paved later), a copy of a column kept for reporting, a table built and later torn down,
// and a migration that changes nothing you can see.
// Plain strings only, so Node can run it with type stripping.

export interface DemoMigration {
  path: string;
  sql: string;
}

export const DEMO_MIGRATIONS: DemoMigration[] = [
  { path: '20220110090000_create_customers.sql', sql: `
CREATE TABLE customers (
  id         int PRIMARY KEY,
  email      text NOT NULL,
  signup_at  date NOT NULL
);` },
  { path: '20220110093000_create_products.sql', sql: `
CREATE TABLE products (
  id           int PRIMARY KEY,
  sku          text NOT NULL UNIQUE,
  name         text NOT NULL,
  list_price   numeric(10,2) NOT NULL,
  launched_at  date NOT NULL
);` },
  { path: '20220124110000_create_orders.sql', sql: `
CREATE TABLE orders (
  id           int PRIMARY KEY,
  customer_id  int NOT NULL REFERENCES customers(id),
  status       text NOT NULL,
  created_at   date NOT NULL
);` },
  { path: '20220124113000_create_order_items.sql', sql: `
CREATE TABLE order_items (
  id          int PRIMARY KEY,
  order_id    int NOT NULL REFERENCES orders(id),
  product_id  int NOT NULL REFERENCES products(id),
  qty         int NOT NULL,
  price       numeric(10,2) NOT NULL
);` },
  { path: '20220302140000_create_payments.sql', sql: `
CREATE TABLE payments (
  id        int PRIMARY KEY,
  order_id  int NOT NULL REFERENCES orders(id),
  method    text NOT NULL,
  amount    numeric(12,2) NOT NULL,
  status    text NOT NULL,
  paid_at   date NOT NULL
);` },
  { path: '20220516100000_add_categories.sql', sql: `
CREATE TABLE categories (
  id         int PRIMARY KEY,
  parent_id  int REFERENCES categories(id),
  name       text NOT NULL
);
ALTER TABLE products ADD COLUMN category_id int NOT NULL REFERENCES categories(id);
CREATE INDEX products_category_id_idx ON products (category_id);` },
  { path: '20220808160000_index_order_lookups.sql', sql: `
-- Order history pages got slow: look orders up by customer, and lines by order.
CREATE INDEX CONCURRENTLY orders_customer_id_idx ON orders (customer_id);
CREATE INDEX CONCURRENTLY order_items_order_id_idx ON order_items (order_id);` },
  { path: '20221121090000_add_regions.sql', sql: `
CREATE TABLE regions (
  id        int PRIMARY KEY,
  name      text NOT NULL,
  timezone  text NOT NULL
);
ALTER TABLE customers ADD COLUMN region_id int NOT NULL REFERENCES regions(id);` },
  { path: '20230213120000_add_suppliers.sql', sql: `
CREATE TABLE suppliers (
  id       int PRIMARY KEY,
  name     text NOT NULL,
  country  text NOT NULL
);
ALTER TABLE products ADD COLUMN supplier_id int NOT NULL REFERENCES suppliers(id);` },
  { path: '20230530100000_add_warehouses_and_inventory.sql', sql: `
CREATE TABLE warehouses (
  id         int PRIMARY KEY,
  region_id  int NOT NULL REFERENCES regions(id),
  name       text NOT NULL
);
CREATE TABLE inventory (
  warehouse_id  int NOT NULL REFERENCES warehouses(id),
  product_id    int NOT NULL REFERENCES products(id),
  on_hand       int NOT NULL,
  PRIMARY KEY (warehouse_id, product_id)
);
ALTER TABLE orders ADD COLUMN warehouse_id int NOT NULL REFERENCES warehouses(id);` },
  { path: '20230711150000_create_shipments.sql', sql: `
CREATE TABLE shipments (
  id            int PRIMARY KEY,
  order_id      int NOT NULL REFERENCES orders(id),
  carrier       text NOT NULL,
  shipped_at    date NOT NULL,
  delivered_at  date
);
CREATE INDEX shipments_order_id_idx ON shipments (order_id);` },
  { path: '20230904110000_create_wishlists.sql', sql: `
CREATE TABLE wishlists (
  id           int PRIMARY KEY,
  customer_id  int NOT NULL REFERENCES customers(id),
  product_id   int NOT NULL REFERENCES products(id),
  added_at     date NOT NULL
);` },
  { path: '20240115093000_add_order_channel.sql', sql: `
ALTER TABLE orders ADD COLUMN channel text NOT NULL DEFAULT 'web';
ALTER TABLE orders ALTER COLUMN channel DROP DEFAULT;` },
  { path: '20240318140000_create_reviews.sql', sql: `
CREATE TABLE reviews (
  id           int PRIMARY KEY,
  product_id   int NOT NULL REFERENCES products(id),
  customer_id  int NOT NULL REFERENCES customers(id),
  rating       int NOT NULL,
  created_at   date NOT NULL
);` },
  { path: '20240603100000_customer_tiers.sql', sql: `
ALTER TABLE customers ADD COLUMN tier text NOT NULL DEFAULT 'standard';
ALTER TABLE customers ALTER COLUMN tier DROP DEFAULT;` },
  { path: '20241007120000_index_payments_by_order.sql', sql: `
CREATE INDEX payments_order_id_idx ON payments (order_id);` },
  { path: '20250120100000_keep_sku_on_order_items.sql', sql: `
-- Reporting wants the SKU as sold, even if the product's SKU changes later. Nobody adds an index on it.
ALTER TABLE order_items ADD COLUMN sku text;
UPDATE order_items oi SET sku = p.sku FROM products p WHERE p.id = oi.product_id;
ALTER TABLE order_items ALTER COLUMN sku SET NOT NULL;` },
  { path: '20250414090000_drop_wishlists.sql', sql: `
-- Wishlists moved to the new app's own store.
DROP TABLE wishlists;` },
  { path: '20250602110000_index_reviews_by_product.sql', sql: `
CREATE INDEX reviews_product_id_idx ON reviews (product_id);` },
  { path: '20250922150000_orders_reporting_indexes.sql', sql: `
CREATE INDEX orders_status_channel_idx ON orders (status, channel);
CREATE INDEX orders_created_at_idx ON orders (created_at);` },
  { path: '20251103100000_reporting_role.sql', sql: `
-- A read-only role for the reporting tool: nothing in the city changes.
DO $$ BEGIN CREATE ROLE reporting NOLOGIN; EXCEPTION WHEN duplicate_object THEN NULL; END $$;
GRANT SELECT ON ALL TABLES IN SCHEMA public TO reporting;` },
];
