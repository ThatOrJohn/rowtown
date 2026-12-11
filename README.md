# Rowtown

**Your database, as a city.** Tables are buildings, foreign keys are roads, and every query is a trip across town.

**[Try it in your browser](https://thatorjohn.github.io/rowtown/)**

![The demo town in the papercraft style: a query looking for one SKU reads every floor of order_items, 35 rows kept of 874k read, on its way to the dock](docs/rowtown.jpg)

Rowtown reads a Postgres schema and its statistics and draws a city you can walk around: big tables become
towers, hub tables end up downtown, and a missing index looks like what it is, a dirt road where a highway
should be. Run a query and watch its plan travel the streets. Add the index, and watch the next trip take the
shortcut.

It's meant to be fun to look at first, then useful, then a good way to learn how Postgres actually works.

> Status: early, and moving. The city, two art styles, opening your own database, query trips, a live demo town,
> the first puzzle levels, a time-lapse of migration history and live traffic all work. See the [roadmap](#roadmap) for what's next.

Everything runs in the browser. There's no server, and nothing you open in Rowtown leaves your machine.

## Running it

You need Node 22.18 or later (the catalog script runs TypeScript directly).

```sh
npm install
npm run dev     # http://localhost:5173
npm test        # layout and trip tests
npm run test:live   # the live demo town in PGlite (seeds 1.8M rows, ~20 s)
npm run build
npm run gen:catalog   # reseed the demo town in PGlite (~10 s) and regenerate its catalog JSON
```

**Share this city…** saves a poster (a PNG of the view as it stands, signs and all) or copies a link that opens the
same city anywhere. The link carries the catalog itself, compressed, after the `#`, so it never reaches a server;
the demo town fits in about 2 KB. Names can be hidden: tables, columns, schemas, indexes and keys become `table_1`,
`col_1`, …, and custom types `custom type`, while row counts, sizes, keys and indexes stay. They're hidden by default
for your own database, and shown by default for the demo town. A shared city isn't saved in the browser that opens it.

It deploys to GitHub Pages from `.github/workflows/pages.yml` on every push to `main`: tests, then a build under the
repository's Pages path. Turn it on once in Settings → Pages → Source: GitHub Actions. To check a Pages build
locally: `npm run build -- --base=/rowtown/ && npx vite preview --base=/rowtown/`, then open
http://localhost:4173/rowtown/.

To see your own database, run the catalog query and open the result with "Open your Postgres database…" in the panel
(paste it, choose the file, or drop it anywhere on the page):

```sh
psql "$DATABASE_URL" -XAtf sql/catalog.sql > catalog.json
```

The dialog can also copy or download the query, for any SQL editor (in the Supabase SQL editor, copy the one value
it returns). The catalog stays in your browser: it is remembered there until "Forget this database".

To watch a query travel your city, run it with `EXPLAIN (ANALYZE, FORMAT JSON)` in front and paste the result into
"Play your own query plan…". ANALYZE really runs the query, so wrap writes in `BEGIN; … ROLLBACK;`. The demo town
has four recorded queries ready to play, three with a fix to compare.

"Run the town for real" builds the demo town in a Postgres inside the browser (PGlite in a worker, kept in IndexedDB:
about 20 s the first time, a few seconds after). Then its queries run live, a fix is applied to the town (an index
adds an elevator, and can pave a dirt road) before the query runs again, and your own SQL runs too: a query plays as
a trip (always rolled back), anything else (CREATE INDEX, ALTER TABLE, CREATE STATISTICS, ANALYZE) changes the town
and the city is redrawn from it: a new column widens a building, a new foreign key is a dirt road until you index it.
A played UPDATE or DELETE is rolled back but leaves dead rows behind, and the health inspector says so until you
VACUUM. "Rebuild the town" undoes every change.

**Over time: history and traffic.** "Watch the town being built" replays the demo town's own migration history
(`src/demo/migrations.ts`: 21 made-up but plausible migrations that end exactly at the seed's schema) and plays it as
a time-lapse: each migration that changes the city is a frame, new tables rise while the rest stand, and a caption
says what changed ("New road: orders → customers, dirt: no index on it yet", "Indexes on …: paves 2 dirt roads",
"Torn down: wishlists"). Every frame is laid out on the plot of the whole history, so nothing moves but what the
migration changed. "Play your migration history…" does the same for a folder of your own `.sql` files (Supabase,
Flyway, Prisma, dbmate, goose, golang-migrate, sqitch or plain numbered files; down, undo and seed files are left
out): they run in order on an empty PGlite in the worker, never on your database, one statement at a time, so a
statement PGlite can't run (an extension it lacks) is skipped and named, and the rest still runs. Supabase's own
`auth.users`, `storage.*` and roles get stand-ins when a migration mentions them. The replay knows each moment's
shape but not its rows: heights are today's, from the database open now when it's the same one.

"Send traffic through town" runs the marketplace's application workload (`src/traffic/workload.ts`, mostly lookups
by key, a few on dirt roads, one rare report that reads every order line) in the live town, where
`pg_stat_statements` counts it for real, and reads it back every two seconds with `sql/traffic.sql`. Each statement is
a line from the dock to the tables it names; cars leave as often as it runs and drive as fast as it runs, slow ones
(25 ms or more) in the warning colour, and the busiest buildings carry their share of the database's time. Index
`order_items (sku)` while it runs and watch the throughput jump. For your own database, run `sql/traffic.sql` (it
needs `pg_stat_statements`, on by default on Supabase, Neon and RDS) and paste the result in "Show your traffic…":
one paste is averaged since the counters were reset; paste again later and you see what happened in between.

```sh
psql "$DATABASE_URL" -XAtf sql/traffic.sql > traffic.json
```

The **health inspector** in the panel lists what a city needs, each problem a button that points at its building:
dirt roads (foreign keys with no index), unused indexes (never scanned since statistics were reset, and not
enforcing anything), tables full of dead rows, tables with no primary key, and tables never analyzed. Small cases
are named in one line under each heading. The city draws them too (`healthMarks` in `layout/health.ts` says what
each building shows): taped-off elevators, heaps of dead rows, boarded doors, question-mark boards. A catalog from before these checks gets the dirt roads only, and a note to
run the query again. The demo town's index use is left out: counts from its seed say nothing.

Once the town runs live, the **puzzles** open up. Each level is a delivery, a query you may not change, with a goal:
visit fewer than so many floors (rows read), make the trip without stopping to sort, never go into a table (read
everything from an index), or get the planner's guess at a table close to the truth. You change the
town with your own SQL until "Try the delivery" meets the goal. The delivery has to bring back the same rows as
before, so emptying a table doesn't count. Each level has hints and one answer behind a fold. The six levels so far
teach paving a dirt road (indexing a foreign key), an index that removes a sort, a two-column index, a partial index,
a covering index and extended statistics.

Code map:

- `src/demo/seed.ts`: the demo town's schema and seed, from Plan Yard
- `src/catalog/share.ts` and `anonymize.ts`: a catalog in a link and back (checked like anything pasted), and the
  same catalog with every name taken out
- `src/catalog/`: the catalog format (`types.ts`), reading a pasted one (`parse.ts`: unwraps what SQL clients give
  back, checks the shape, explains what's wrong), the demo town's catalog, generated from the seed, and a seeded
  synthetic catalog of any size (`synthetic.ts`; open the app with `?tables=300`) for testing big cities
  (`demo-town.json`, never edited by hand)
- `sql/catalog.sql`: the read-only catalog query that produces that format from a real database
- `src/layout/`: catalog → city layout. Pure, deterministic, no rendering. `health.ts` is the health inspector's
  checks
- `src/styles/`: the style interface and the styles. Each has its name, legend and hint in `index.ts` and its
  drawing in `view.ts`, loaded only when the style is shown, so three.js stays out of the first download (about
  90 kB of app, then the style's view). `papercraft/` is the first style (three.js). Its buildings are city blocks
  (`block.ts`) whose prints are shared by size and tinted per building, built a few per frame nearest first, and
  baked into one mesh per print once they stop moving (`freeze.ts`), so a few hundred tables stay at frame rate
- `src/trips/`: a query plan acted out on the city. `analyze.ts` reads the plan (Plan Yard's reading, typed:
  real and planned rows, loops, own time, where a misestimate starts, when each node hands rows up); `trip.ts`
  places it (scans at their buildings, joins, sorts and aggregates at street corners, the result at a dock), routes
  rows along the streets and times the show; `tripState(trip, t)` says what is where at any moment, so styles only
  draw a state and the player can scrub. Recorded demo plans in `fixtures/`
- `src/live/`: the demo town's live Postgres. `town.ts` seeds it, plays a query under EXPLAIN ANALYZE inside a
  rolled-back transaction, runs changes and reads the catalog back; `worker.ts` runs that off the main thread;
  `client.ts` is the page's handle
- `src/history/`: the time-lapse. `files.ts` puts a folder of migration files in running order, `split.ts` splits
  them into statements (dollar quotes, nested comments, up halves), `replay.ts` runs them on an empty PGlite and
  reads the catalog after each, and `timelapse.ts` turns those catalogs into frames on one plot, each with a sentence
  on what changed. Pure apart from the replay
- `src/traffic/`: traffic. `snapshot.ts` reads `sql/traffic.sql`'s output and turns one or two snapshots into rates,
  `tables.ts` reads which tables a statement names, `traffic.ts` makes lines and cars (`trafficState(traffic, t)`,
  like trips), and `workload.ts` is the demo town's application
- `src/puzzles/`: the puzzle levels (query, goal, answer hash, hints, one solution) and judging a run against its
  goal. Pure; the live tests check that every level starts unsolved and that its solution solves it
- `src/app/`: panel, legend, hover card, the importer, the trip list and player, the puzzle levels, the time-lapse
  and traffic players (`history.ts`, `traffic.ts`), and sharing
  (`poster.ts` draws the poster from the style's snapshot and the page's own signs); they read
  the layout and trips, never the style's internals

## The metaphor

| Database | City |
| --- | --- |
| Table | Building |
| Column count | Footprint (width) |
| Row count (`reltuples`) | Height, on a log scale |
| Foreign key | Road between two buildings |
| Highly referenced table | Downtown: where the roads meet |
| Schema | District |
| Index | Elevator or express lane, straight to the right floor |
| View | Billboard |
| Partitioned table | Campus of several buildings |
| TOAST storage | Basement |
| RLS policy | Gated fence |
| Trigger | Tripwire at the door |

Queries (later milestones):

| Plan node | Trip |
| --- | --- |
| Seq Scan | A truck that stops at every floor |
| Index Scan | An elevator straight to the floors it needs |
| Hash Join | A depot where two routes meet and get sorted |
| Sort / Aggregate | A warehouse where crates are stacked and counted |
| Bad row estimate | A truck sized for 20 crates that arrives with 1,902 |

## Art styles

Look and data are kept separate. The city is laid out once, as plain data (lots, roads, heights). A **style**
decides how it's drawn and how it moves.

- **Papercraft** (default, the first style): a pop-up paper city built on the papercraft kit (vendored in
  `src/styles/papercraft/kit/`, MIT, the same kit Plan Yard used). Buildings are printed card prisms that rise on
  hinges, nearest first; streets, districts and dirt roads are printed into one paper ground; the kit's paper light,
  soft coloured shadows and lens give the look. The lens is kept mild, and labels sit over it unblurred: a city you
  can read comes before a miniature you admire.
- **Plan**: an architect's site plan, drawn from above in SVG. Footprints are darker the taller, and each casts a
  shadow as long as the building is tall; streets are white bands, dirt roads dashed brown tracks with a cone. Flat,
  still and fast (300 tables in about 25 ms): the style to read a big schema in. No three.js, which shows the style
  interface doesn't assume a renderer.
- Candidates for later: hand-drawn doodle, flat-ink screen print, motion-graphics styles.

Pick a style in the panel, or with `?style=plan`; the last one picked is remembered. A style
(`src/styles/style.ts`) provides:

- `mount(host, layout)`, which draws the city and returns a view the panel talks to: `pick` (what's under the
  pointer), `highlight` (a building and its roads), the district colours, `trip` (a scene that draws a trip's
  state: routes, crates, scans, depots; tags come from `trips/tags.ts`, the same in every style), `traffic` (a scene
  that draws traffic's cars at any moment), `viewpoint` (where
  it's looking, so a redraw after a change keeps your view), optionally `update` (show another city on the same
  plot in place, as a time-lapse frame does: what stands stays, what's new rises) and `dispose`
- a legend: its own words and swatch for each fact a city shows (table, road, dirt road, index, extended
  statistics, row-level security, trigger, TOAST, and the health inspector's unused index, dead rows, no primary key
  and never analyzed). The type makes every style cover every fact, so switching styles never hides one
- a one-line hint on how to move around

Shared pieces live in `src/styles/shared/` (the building and district labels, the panel inset). Page colours follow
the style through `body[data-style]` in `app.css`.

Switching styles should never change the layout. Anything that depends on the data lives in the layout, never in
a style.

## Where the data comes from

1. **The demo town** (built in): a 12-table marketplace seeded in the browser with PGlite, about 1.8 million
   rows, with realistic traps planted on purpose: an unindexed SKU column, correlated columns the planner gets
   wrong, a skewed expression. Nothing to install.
2. **Your database** (read-only): one catalog query returns the shape of your schema as JSON, built from
   `pg_class`, `pg_attribute`, `pg_constraint`, `pg_index` and `pg_stat_user_tables`. It reads metadata and
   statistics only, never row data. Run it with psql or any SQL editor and paste, choose or drop the result in the
   app; it never leaves the browser.

## Roadmap

- **M0 Static city.** Catalog JSON → layout → papercraft render of the demo town. No interaction yet.
  The question this answers: is it fun to look at?
- **M1 Style option.** Pull the papercraft look behind the style interface and add a second style to prove the
  separation holds. Style picker in the UI. *Done: papercraft and plan.*
- **M2 Your database.** The catalog query, a JSON importer, and layouts that stay readable from 5 tables up to 500.
  *Done: importer (paste, file, drop), layout of 500 tables in about 0.6 s, signs that thin out at a distance.*
- **M3 Trips.** Run a query in PGlite, take its `EXPLAIN ANALYZE` plan, and act it out as traffic.
  Reuse Plan Yard's plan parser and choreographer. *Done: recorded demo plans and pasted plans, played in both
  styles with a scrubbable player, captions and tags that name the misestimate; the demo town runs live in PGlite.*
- **M4 Learning mode.** Edit tables, add indexes and statistics, and watch the city and the routes change.
  *Done: fixes and your own SQL change the live town, the city redraws from it where you were looking
  (extended statistics show as surveyor's flags), and a run after a fix is compared with the run before: time, rows
  read, and how far off the planner's worst guess was. Six puzzle levels ("get this delivery under N floors
  visited", "no stop to sort", "never go into the table", "get the planner's guess within 2×"), judged live.
  Tables can be edited too (ALTER TABLE: columns and keys), and the city follows.*
  Next: levels about designing tables, not only indexing them.
- **M5 Health inspector.** Unindexed foreign keys, unused indexes, dead rows, missing primary keys and tables never
  analyzed, listed in the panel, marked on the buildings' signs, and drawn in the city in both styles: a dark elevator
  taped off for an unused index, a heap of rubbish bags for dead rows, a boarded-up door for a missing primary key,
  and a surveyor's board with a question mark for a table never analyzed. *Done.* Open with `?tables=40` to see every
  kind on a synthetic city.
- **M6 Over time.** A time-lapse of migration history (the demo town's own, or a folder of yours, replayed in
  PGlite) and traffic from `pg_stat_statements` (live in the demo town, pasted for yours). *Done.*

## Hard problems to solve early

- **Height scale.** Row counts run from single digits to millions, so height needs a log scale with readable
  labels. On a linear scale you get one skyscraper and a field of sheds.
- **Layout.** Turning a foreign-key graph into a street grid that still reads as a city. First attempt: a
  force-directed layout snapped to a grid, with districts per schema and the most referenced tables at the centre.
- **Legibility.** Names, row counts and key relationships still need to be readable at a glance. A pretty city
  you can't read isn't worth much.

## Carried over from Plan Yard

Rowtown grew out of Plan Yard, an earlier project that acted out query plans for a live demo. From it:

- The PGlite seed for the demo town and its planted traps
- The `EXPLAIN` plan parser and choreographer, plus recorded plan fixtures for four queries
- The papercraft rendering approach and its fold transitions

Not carried over: the phone/projector pairing, Realtime and the Worker deploy. Those were for a live demo.

## Prior art

- **CodeCity** (Richard Wettel): classes as buildings. It shows the city metaphor works for software structure.
- **Gource**: version history as an animation.
- **SQL Murder Mystery**, the **Zachtronics** puzzle games: learning by solving.

## License

[MIT](LICENSE). The papercraft kit in `src/styles/papercraft/kit/` is vendored under its own MIT license (see the
`LICENSE` file in that folder).
