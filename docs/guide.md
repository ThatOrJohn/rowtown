# Exploring Rowtown

[Open the demo](https://thatorjohn.github.io/rowtown/) · [Rowtown](../README.md) · [Development](development.md) · [Roadmap](roadmap.md)

## Start at the welcome

Your first visit opens on a welcome beside the demo town. **Watch a query cross town**
plays the first trip, and **Explore the demo town** goes straight to the tools. Choose
the Rowtown sign at the top of the panel to come back. The welcome is skipped once
you've been in, when your own database is open, and for shared links.

## Read the city

Point at a building for details. **Papercraft** folds the city up in 3D. For a
bird's-eye view of a large schema, switch to [Plan](https://thatorjohn.github.io/rowtown/?style=plan).
Darker buildings with longer shadows have more rows. Rowtown remembers your choice.

| City feature | What it tells you |
| --- | --- |
| District | Tables belong to the same schema. |
| Building width | Wider buildings have more columns. |
| Building height | Taller buildings have more estimated rows. A logarithmic scale keeps small tables visible. |
| Downtown | Other tables frequently reference these tables through foreign keys. |
| Road | A foreign key connects two tables. A dirt road lacks a supporting index on the referencing side. |
| Elevator | A secondary index gives the query a shortcut. |
| Surveyor's flag | Postgres has extended statistics to help estimate row counts. |
| Fence, tripwire, basement | The table has row-level security, a trigger, or TOAST storage, respectively. |

Open **How to read the city** for the current style's legend.

## Follow a query

In **Trips**, choose a query, then pause or scrub through its plan. A sequential
scan visits every floor. An index scan goes straight to the floors it needs.
Routes meet at joins, and the result arrives at the dock. Watch the captions
for the point where the planner's estimate first diverges from the actual row count.

Three of the four recorded queries have a second plan with a fix. Play both to
compare time, rows read, and the planner's worst estimate. When a trip with a fix ends,
the player offers the second one.

### Play a plan from your database

[Open your catalog](../README.md#open-your-own-database) first. In your SQL editor,
prefix a query with `EXPLAIN (ANALYZE, FORMAT JSON)`. For example, in the marketplace
schema you could run this lookup.

```sql
EXPLAIN (ANALYZE, FORMAT JSON)
SELECT * FROM order_items WHERE sku = 'SKU-4242';
```

**ANALYZE executes the query.** Use a test database for writes or queries with side
effects. Paste the JSON result into **Trips → Play your own query plan…** and choose
**Play the trip**.

## Experiment in the demo town

Choose **Run the town for real**. PGlite builds a 12-table marketplace with about
1.8 million rows in a browser worker. The first run takes roughly 20 seconds.
The town persists in IndexedDB so later visits start faster.

- **Try a fix.** Applying a fix changes the live town and reruns the query. Undo
  it to compare the two routes again.
- **Run SQL in Trips.** Rowtown rolls back queries played as trips. Schema changes
  such as `CREATE INDEX` and `ALTER TABLE` persist and redraw the city. Even a
  rolled-back update or delete can leave dead rows for `VACUUM` to clear.
- **Solve a puzzle.** Open **Puzzles**, read the delivery goal, change the town
  in **Trips**, then choose **Try the delivery**. The fixed query must return the
  same rows. The six levels cover foreign key indexes, avoiding a sort, multicolumn
  indexes, partial indexes, covering indexes, and extended statistics. Each includes
  hints and a solution.

Choose **Rebuild the town, undoing every change** for a fresh start.

## Inspect table health

In **Health**, point at a finding to locate its building. Alongside dirt roads,
look for taped-off elevators (unused indexes), rubbish bags (dead rows), boarded
doors (missing primary keys), and question marks (tables never analyzed).

An unused index has no recorded scans since the statistics reset and serves no
enforcement role. Consider how much workload the counters cover before removing
one. Rowtown omits this check in the demo because seeding gives an unrepresentative
sample. If an older catalog only shows dirt roads, rerun [catalog.sql](../sql/catalog.sql)
and reopen the result.

## Replay migrations

In **Over time**, choose **Watch the town being built** to replay the demo's 21
migrations. Each visible change gets a frame. Existing buildings keep their plots,
so you can see when a road first appears and when an index paves it.

Choose **Play your migration history…** for a folder of `.sql` files. Rowtown
recognizes Supabase, Flyway, Prisma, dbmate, goose, golang-migrate, Sqitch, and
plain numbered migrations. It skips down, undo, and seed files.

The replay executes statements in order in a separate, empty PGlite database.
It provides stand-ins for Supabase roles, `auth.users`, and storage objects when
needed. If a statement fails, the replay reports it and continues. Check skipped
statements before relying on later frames. Heights use current row estimates from
the open catalog where tables match. Historical row counts aren't available.

## Watch traffic

In the live demo, choose **Over time → Send traffic through town**. The marketplace
runs a mix of lookups and reports. Rowtown samples `pg_stat_statements` every two
seconds. Frequent queries send more cars, slower queries move more slowly, and
queries averaging at least 25 ms use the warning colour. Try adding an index on
`order_items (sku)` and watch the throughput.

For your own city, open its catalog and run [traffic.sql](../sql/traffic.sql)
against the same database. This requires Postgres 14 or later with
`pg_stat_statements` enabled.

```sh
psql "$DATABASE_URL" -XAtf sql/traffic.sql > traffic.json
```

Paste the result into **Over time → Show your traffic from pg_stat_statements…**.
One snapshot shows averages since the counters reset. Run the query again a few
minutes later and paste the new result to isolate that interval.

## Share a city

Choose **Share…** to download a PNG of the current view, signs included,
or copy a link to the interactive city. The link carries the compressed catalog
after the `#`. The browser keeps that fragment out of the HTTP request, but
**anyone with the link can read the included catalog**. Opening a shared city
doesn't save it as the recipient's imported database.

Names are hidden by default for your own city and visible for the demo. Hiding
names replaces identifiers with labels like `table_1` and `col_1` and masks custom
type names. The structure, row estimates, sizes, keys, and indexes remain visible.
Review that information before sharing.
