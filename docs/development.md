# Developing Rowtown

[Rowtown](../README.md) · [User guide](guide.md) · [Roadmap](roadmap.md)

## Local setup

Use Node.js 22.18 or later. The catalog generator runs TypeScript directly under
Node. From the repository root, run `npm ci` and `npm run dev`.

| Command | Purpose |
| --- | --- |
| `npm test` | Run the default Vitest suite. |
| `npm run test:live` | Seed the marketplace in PGlite and run the live tests, including puzzle solutions. |
| `npm run typecheck` | Check TypeScript without emitting files. |
| `npm run build` | Type-check and build the static site in `dist/`. |
| `npm run preview` | Serve the production build locally. |
| `npm run gen:catalog` | Regenerate [demo-town.json](../src/catalog/demo-town.json) from the demo seed. |

After changing the [seed](../src/demo/seed.ts) or [catalog query](../sql/catalog.sql),
regenerate the catalog instead of editing the JSON by hand. Keep the final schema
in the [demo migrations](../src/demo/migrations.ts) aligned with the seed.

## From catalog to city

[main.ts](../src/main.ts) connects the current catalog, layout, style, and panel.
A first visit starts at the welcome ([arrival.ts](../src/app/arrival.ts)). An inline
script in `index.html` decides that before the first paint. To see it again, clear
`rowtown.visited` from local storage.
The same catalog should produce the same street grid in every style.

1. [Catalog](../src/catalog/) defines the JSON format in `types.ts`. The importer
   in `parse.ts` unwraps SQL client output and validates it. Shared links go through
   `share.ts` and the same validation. Name replacement lives in `anonymize.ts`.
2. [Layout](../src/layout/layout.ts) places the most referenced table downtown,
   adds connected tables on nearby blocks, then swaps and moves blocks to shorten
   roads and group schemas. Shortest-path routing favours streets already in use.
   [Scale](../src/layout/scale.ts) maps row and column counts to building dimensions.
   [Health](../src/layout/health.ts) computes findings and building marks.
3. [Styles](../src/styles/) render the resulting `CityLayout`. The [app](../src/app/)
   handles the panel, imports, playback, and sharing. For a poster, `poster.ts`
   combines the view's snapshot with the page's signs.

For a quick visual check, open [40 synthetic tables](http://localhost:5173/?tables=40)
to see the health markers or [300 tables in Plan](http://localhost:5173/?tables=300&style=plan)
to check label density and navigation.

## Rendering a style

The [style interface](../src/styles/style.ts) keeps placement and data interpretation
in the layout. Each style supplies a name, navigation hint, and legend swatch for
every `Meaning`. Register styles in [styles/index.ts](../src/styles/index.ts) and
load the renderer on demand so Plan users can skip three.js.

- [Papercraft](../src/styles/papercraft/) uses three.js and the vendored paper
  kit. Blocks share prints by size, rise nearest first, and merge into static
  meshes once the motion stops. See `block.ts` and `freeze.ts`.
- [Plan](../src/styles/plan/) draws SVG footprints, shadows, and streets from above.
- [Shared helpers](../src/styles/shared/) handle labels and the page's insets: the
  `--city-inset-*` lengths in `app.css` say how much of each edge the welcome, panel,
  or player covers. Change one, then call the view's `reframe`.
  Page colours follow `body[data-style]` in [app.css](../src/app.css).

A renderer's `mount(host, layout, options)` returns a `CityView`. It handles
picking, highlighting, district swatches, reframing, camera snapshots, poster
capture, trip and traffic scenes, and cleanup. Implement `update` to redraw a
time-lapse frame on the same plot in place. Returning `false` asks the app to
mount a fresh view. The optional `print` method renders a crop at print resolution.

## Queries and changes over time

| Module | Where to start |
| --- | --- |
| [Trips](../src/trips/) | `analyze.ts` reads plan nodes, loops, timing, and estimates. `trip.ts` routes rows and computes `tripState(trip, t)` so the player can scrub. `fixtures/` holds recorded plans. |
| [Live town](../src/live/) | `client.ts` talks to `worker.ts`. In the worker, `town.ts` seeds PGlite, rolls back played queries, applies changes, and reads the updated catalog. |
| [Puzzles](../src/puzzles/) | Each level defines a query, goal, answer hash, hints, and solution. Live tests verify that each level starts unsolved and its solution works. |
| [History](../src/history/) | `files.ts` orders migrations and `split.ts` separates statements. `replay.ts` runs them in PGlite. `timelapse.ts` puts all frames on one plot and describes each change. |
| [Traffic](../src/traffic/) | `workload.ts` drives the demo. `snapshot.ts` computes rates from [traffic.sql](../sql/traffic.sql) results. `tables.ts` identifies tables and `traffic.ts` computes routes and car positions. |

## GitHub Pages

Set **Settings → Pages → Build and deployment → Source** to **GitHub Actions**.
The [Pages workflow](../.github/workflows/pages.yml) runs the default tests,
builds with the configured base path, and publishes `dist/` on pushes to `main`
or a manual run.

Files in `public/` (the sitemap, icons, share image, and README screenshot) are copied to the site as they are.
The sitemap, canonical link, and Open Graph tags in `index.html` name
`https://thatorjohn.github.io/rowtown/`, so update them if the site moves.

To preview the repository path locally, run the following and open
[localhost:4173/rowtown/](http://localhost:4173/rowtown/).

```sh
npm run build -- --base=/rowtown/ && npm run preview -- --base=/rowtown/
```
