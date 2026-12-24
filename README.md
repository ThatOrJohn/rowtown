# Rowtown

**Your Postgres database, as a city.** Tables are buildings, foreign keys are roads, and every query is a trip across town.

**[Open the demo town](https://thatorjohn.github.io/rowtown/)** · [User guide](docs/guide.md) · [Development](docs/development.md) · [Roadmap](docs/roadmap.md)

![A query scans 874,000 rows in the papercraft city to find 35 matching order lines](public/rowtown.jpg)

## Take your first trip

Choose **Watch a query cross town** to play **Who bought SKU-4242?** The trip stops at
every floor of `order_items` to find just 35 matching rows. When it ends, choose
**Now with an index on sku**.
Compare the rows read on both trips. With the index, Postgres can go straight
to the matching rows.

The demo opens with four recorded queries. Choose **Run the town for real** to start
Postgres in your browser, try your own SQL, and solve six delivery puzzles. You can
also replay the town's migration history, watch live traffic, or follow a dirt road
to a foreign key without a supporting index.

## Open your own database

Choose **Open your database…** to copy the read-only catalog query, or run
it from a checkout with `psql` against Postgres 14 or later.

```sh
psql "$DATABASE_URL" -XAtf sql/catalog.sql > catalog.json
```

Drop `catalog.json` onto the page. Rowtown draws the city from schema metadata and
statistics. It never needs your credentials or table contents. The catalog stays in
your browser until you choose **Forget this database**.

The [user guide](docs/guide.md) covers query plans, health checks, migration replay,
traffic snapshots, and what a shared link reveals.

## Run locally

With Node.js 22.18 or later, run these commands from the repository root.

```sh
npm ci
npm run dev
```

Open [localhost:5173](http://localhost:5173). See the [development guide](docs/development.md)
for tests, the code map, and GitHub Pages deployment.

## Credits and license

Rowtown grew out of Plan Yard, which supplied the demo marketplace, recorded queries,
plan playback, and papercraft rendering. Other inspirations include Richard Wettel's
CodeCity, Gource, SQL Murder Mystery, and the puzzle games of Zachtronics.

Rowtown uses the [MIT license](LICENSE). The [papercraft kit](src/styles/papercraft/kit/)
has its own [MIT license](src/styles/papercraft/kit/LICENSE). The signs and the page
are set in [Overpass](https://github.com/RedHatOfficial/Overpass), bundled under the
[SIL Open Font License](src/fonts/OFL.txt).
