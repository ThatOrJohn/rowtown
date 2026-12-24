// Trips in the app: the list of queries to play, the player bar (play, pause, scrub, speed, captions), and the
// dialog for a plan of your own. The trip itself is pure data (../trips/trip); the view draws it.

import type { Catalog } from '../catalog/types';
import type { CityLayout } from '../layout/types';
import { LiveTown } from '../live/client';
import { isPlayable, stripComments } from '../live/sql';
import type { CityView, TripScene } from '../styles/style';
import { DEMO_QUERIES } from '../trips/demo-queries';
import { buildTrip, compareWork, tripState, tripWork } from '../trips/trip';
import type { Trip, TripWork } from '../trips/trip';
import { judge } from '../puzzles/puzzles';
import { mountPuzzles } from './puzzles';

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;

function el<K extends keyof HTMLElementTagNameMap>(tag: K, className?: string, text?: string) {
  const e = document.createElement(tag);
  if (className) e.className = className;
  if (text !== undefined) e.textContent = text;
  return e;
}

/** Two layouts of one town with every building and road where it was: a trip on one plays on the other. */
function sameGround(a: CityLayout, b: CityLayout): boolean {
  const ground = (l: CityLayout) =>
    JSON.stringify([l.buildings.map((x) => [x.id, x.center, x.width, x.depth, x.height]), l.roads.map((r) => [r.id, r.path])]);
  return ground(a) === ground(b);
}

export interface Trips {
  /** A new city is showing; `demo` if it's the demo town (its recorded queries apply). Ends any trip. */
  setCity(layout: CityLayout, demo: boolean): void;
  /** The view is about to go (a style switch): let go of its scene. */
  detach(): void;
  /** A new view is up: show the running trip on it. */
  attach(view: CityView): void;
  /** Play one of the demo town's queries, as its button in the list would. */
  playDemo(id: string): void;
  /** End any trip (another show is starting). */
  stop(): void;
  /** The demo town's Postgres (a worker), shared with the time-lapse and traffic. */
  live: LiveTown;
  /** Make the demo town run live if it doesn't yet (seeding it the first time): true once it does. */
  ensureLive(): Promise<boolean>;
  /** The live town's catalog changed outside a trip (traffic's fix, say): read it again and redraw. */
  refresh(): Promise<void>;
}

const LIVE_KEY = 'rowtown.live';

/** Which demo query a run is, with or without its fix; `changed`: run right after the fix went in or came out. */
interface RunTag {
  id: string;
  withFix: boolean;
  changed?: boolean;
}

export interface TripsOptions {
  reducedMotion: boolean;
  /** The live demo town's catalog changed (an index added, a rebuild): redraw the demo town from it, quietly. */
  onDemoCatalog(catalog: Catalog): void;
  /** A trip is starting: other shows (time-lapse, traffic) should end. */
  onPlay(): void;
  /** The reader wants to open their own database (offered once a query and its fix have both played). */
  onOpenDatabase(): void;
  /** The live town is being rebuilt from scratch: anything running on it should stop. */
  onRebuild(): void;
}

export function mountTrips({ reducedMotion, onDemoCatalog, onPlay, onOpenDatabase, onRebuild }: TripsOptions): Trips {
  let layout: CityLayout | null = null;
  let view: CityView | null = null;
  let trip: Trip | null = null;
  let scene: TripScene | null = null;
  let t = 0;
  let playing = false;
  let speed = 1;
  let frame = 0;
  let last = 0;

  const player = $('player');
  const title = $('player-title');
  const clock = $('player-clock');
  const caption = $('player-caption');
  const toggle = $<HTMLButtonElement>('player-toggle');
  const scrub = $<HTMLInputElement>('player-scrub');
  const speedSel = $<HTMLSelectElement>('player-speed');
  const compare = $('player-compare');
  const nextButton = $<HTMLButtonElement>('player-next');
  /** What to do once this trip is over, offered in the player when it ends. */
  let next: { label: string; go(): void } | null = null;
  /** The button that asked for the coming trip goes away with it: the keyboard moves to the player once it's up. */
  let focusPlayer = false;
  /** The last run of each demo query, with and without its fix: what a run is compared with. */
  const runs = new Map<string, TripWork>();
  const runKey = (id: string, withFix: boolean) => `${id}|${withFix}`;

  const draw = () => {
    if (!trip || !scene) return;
    const state = tripState(trip, t);
    scene.draw(state);
    clock.textContent = `${state.ms.toFixed(1)} of ${trip.executionMs.toFixed(1)} ms`;
    scrub.value = String(Math.round((t / trip.duration) * 1000));
    const c = state.caption;
    const text = c?.text ?? '';
    if (caption.textContent !== text) caption.textContent = text;
    caption.dataset.tone = c?.tone ?? 'info';
    toggle.textContent = playing ? 'Pause' : t >= trip.duration ? 'Replay' : 'Play';
    nextButton.hidden = !next || t < trip.duration;
  };

  const tick = (now: number) => {
    frame = 0;
    if (!trip || !playing) return;
    const dt = Math.min(0.1, (now - last) / 1000);
    last = now;
    t = Math.min(trip.duration, t + dt * speed);
    if (t >= trip.duration) playing = false;
    draw();
    if (playing) frame = requestAnimationFrame(tick);
  };

  const setPlaying = (on: boolean) => {
    playing = on && !!trip;
    cancelAnimationFrame(frame);
    frame = 0;
    if (playing) {
      last = performance.now();
      frame = requestAnimationFrame(tick);
    }
    draw();
  };

  const end = () => {
    setPlaying(false);
    scene?.dispose();
    scene = null;
    trip = null;
    next = null;
    player.hidden = true;
    for (const b of document.querySelectorAll('.trip-list button[aria-pressed], .puzzle-list button[aria-pressed]')) b.setAttribute('aria-pressed', 'false');
  };

  /** The demo query's own buttons in the list (it's rendered again whenever the town changes). */
  const listButton = (id: string, which: '.trip-play' | '.trip-fix') =>
    document.querySelector<HTMLButtonElement>(`#trip-list [data-query="${id}"] ${which}`);

  /** After a demo query, the same one with its fix; after that, a database of your own. */
  const nextAfter = (run?: RunTag): typeof next => {
    const fix = run && DEMO_QUERIES.find((q) => q.id === run.id)?.fix;
    if (!fix) return null;
    if (run.withFix) return { label: 'Open your own database', go: onOpenDatabase };
    return { label: `Now ${fix.label.replace(/^With /, 'with ')}`, go: () => listButton(run.id, '.trip-fix')?.click() };
  };

  /**
   * Build a trip for this city and start it. Returns an error to show, or null. `run`: which demo query this is,
   * with or without its fix, so it can be compared with the last run the other way.
   */
  const play = async (plan: unknown, name: string, button?: HTMLElement, run?: RunTag): Promise<string | null> => {
    if (!layout || !view) return 'No city to play it on yet.';
    let built: Trip;
    try {
      built = buildTrip(plan, layout, { title: name });
    } catch (e) {
      return e instanceof Error ? e.message : String(e);
    }
    end();
    onPlay();
    trip = built;
    scene = view.trip(trip);
    t = 0;
    next = nextAfter(run);
    nextButton.textContent = next?.label ?? '';
    title.textContent = name;
    player.hidden = false;
    if (focusPlayer) toggle.focus();
    focusPlayer = false;
    if (trip.missing.length) {
      title.textContent = `${name} (not in this city: ${trip.missing.join(', ')})`;
    }
    button?.setAttribute('aria-pressed', 'true');
    compare.hidden = true;
    if (run) {
      const q = DEMO_QUERIES.find((x) => x.id === run.id);
      const work = tripWork(trip);
      runs.set(runKey(run.id, run.withFix), work);
      let other = runs.get(runKey(run.id, !run.withFix));
      // Nothing run the other way yet (or not since a reload): after a fix goes in or comes out, the recording stands
      // in. Never on a plain first run, which should show the problem without a verdict.
      if (!other && (run.withFix || run.changed) && q?.fix && layout) {
        try {
          other = tripWork(buildTrip(await (run.withFix ? q.plan : q.fix.plan)(), layout));
        } catch {
          other = undefined;
        }
      }
      if (q?.fix && other) {
        const fixName = q.fix.label.replace(/^with /i, 'With ');
        compare.textContent = run.withFix
          ? compareWork(other, work, ['Before', fixName])
          : compareWork(other, work, [fixName, 'Without it']);
        compare.hidden = false;
      }
    }
    // Reduced motion: wait for a press of Play, or a scrub, rather than starting to move on its own.
    setPlaying(!reducedMotion);
    return null;
  };

  toggle.addEventListener('click', () => {
    if (!trip) return;
    if (!playing && t >= trip.duration) t = 0;
    setPlaying(!playing);
  });
  scrub.addEventListener('input', () => {
    if (!trip) return;
    // Read it first: pausing redraws, which puts the slider back where the trip was.
    const to = (Number(scrub.value) / 1000) * trip.duration;
    setPlaying(false);
    t = to;
    draw();
  });
  speedSel.addEventListener('change', () => (speed = Number(speedSel.value) || 1));
  $('player-close').addEventListener('click', end);
  nextButton.addEventListener('click', () => {
    focusPlayer = true;
    next?.go();
  });

  // The live town: off (recorded plans), opening (seeding the first time), or on (queries run for real).
  const live = new LiveTown();
  let liveState: 'off' | 'opening' | 'on' = 'off';
  let demoShowing = false;
  const fixed = new Map<string, boolean>();
  const liveError = $('live-error');
  const sayLive = (msg: string | null) => {
    liveError.textContent = msg ?? '';
    liveError.hidden = !msg;
  };
  const showLive = () => {
    $('live').hidden = !demoShowing;
    $('live-off').hidden = liveState !== 'off';
    $('live-busy').hidden = liveState !== 'opening';
    $('live-on').hidden = liveState !== 'on';
    $('live-sql').hidden = !demoShowing || liveState !== 'on';
  };
  live.onProgress = (p) => {
    $<HTMLProgressElement>('live-progress').value = p.of ? p.step / p.of : 0;
    $('live-status').textContent = p.of > 1 ? `${p.text} (${p.step + 1} of ${p.of})` : p.text;
  };

  /** Ask the live town for its catalog and which fixes are in, then redraw the demo town from it. */
  const refreshCity = async () => {
    const [catalog, ...states] = await Promise.all([
      live.catalog(),
      ...DEMO_QUERIES.map((q) => (q.fix ? live.exists(q.fix.check) : Promise.resolve(false))),
    ]);
    DEMO_QUERIES.forEach((q, i) => fixed.set(q.id, states[i] as boolean));
    puzzles.townChanged();
    onDemoCatalog(catalog as Catalog);
  };

  const goLive = async (rebuild = false) => {
    if (rebuild) onRebuild();
    liveState = 'opening';
    sayLive(null);
    end();
    showLive();
    try {
      await (rebuild ? live.reset() : live.open());
      liveState = 'on';
      localStorage.setItem(LIVE_KEY, '1');
      await refreshCity();
    } catch (e) {
      liveState = 'off';
      sayLive(`The town's Postgres couldn't start: ${e instanceof Error ? e.message : String(e)}`);
    }
    showLive();
    renderList();
  };
  $('live-start').addEventListener('click', () => goLive());
  $('live-reset').addEventListener('click', () => goLive(true));

  /**
   * Run a query on the live town and play it; returns the trip, or null if it didn't run. Errors are Postgres's own
   * words, shown under the switch.
   */
  const playLive = async (sql: string, name: string, button?: HTMLElement, run?: RunTag): Promise<Trip | null> => {
    button?.setAttribute('aria-busy', 'true');
    sayLive(null);
    try {
      const plan = await live.explain(sql);
      const failed = await play(plan, name, button, run);
      if (failed) sayLive(failed);
      return failed ? null : trip;
    } catch (e) {
      sayLive(e instanceof Error ? e.message : String(e));
      return null;
    } finally {
      button?.removeAttribute('aria-busy');
    }
  };

  // Puzzle levels: the delivery runs live, and is judged on what it did and whether it still brought the same rows.
  const puzzles = mountPuzzles({
    async attempt(p, button) {
      const ran = await playLive(p.sql, p.title, button);
      if (!ran) return null;
      try {
        return judge(p, ran, await live.answer(p.sql));
      } catch (e) {
        sayLive(e instanceof Error ? e.message : String(e));
        return null;
      }
    },
    draft(sql) {
      sqlText.value = sql;
      sqlText.focus();
      sqlText.scrollIntoView({ block: 'nearest', behavior: reducedMotion ? 'auto' : 'smooth' });
    },
  });

  // The demo town's queries: each with its story, and its fix when there is one. Recorded plans until the town
  // runs live; then each runs for real, and a fix is applied to (or taken from) the town before it runs again.
  const renderList = () => {
    const list = $('trip-list');
    list.replaceChildren();
    showLive();
    puzzles.render(demoShowing, liveState === 'on');
    if (!demoShowing) {
      list.append(el('li', 'trip-empty', 'Play a query plan from this database to see it travel the city.'));
      return;
    }
    const on = liveState === 'on';
    for (const q of DEMO_QUERIES) {
      const li = el('li', 'trip-item');
      li.dataset.query = q.id;
      const head = el('div', 'trip-head');
      const run = el('button', 'trip-play', q.title);
      run.type = 'button';
      run.setAttribute('aria-pressed', 'false');
      const isOn = on && fixed.get(q.id) === true;
      const tag = { id: q.id, withFix: isOn };
      run.addEventListener('click', async () => (on ? playLive(q.sql, q.title, run, tag) : play(await q.plan(), q.title, run, tag)));
      head.append(run);
      // Once its fix is in, the story is the fix's: the old one ("there is no index") is no longer true.
      li.append(head, el('p', 'trip-story', isOn && q.fix ? q.fix.says : q.story));
      if (q.fix) {
        const fix = q.fix;
        const label = on ? (isOn ? `Undo: ${fix.label.toLowerCase()}` : `Apply: ${fix.label.toLowerCase()}`) : fix.label;
        const button = el('button', 'trip-fix', label);
        button.type = 'button';
        button.title = isOn ? fix.undo : fix.sql;
        button.dataset.on = String(isOn);
        button.setAttribute('aria-pressed', 'false');
        button.addEventListener('click', async () => {
          if (!on) return play(await fix.plan(), `${q.title}, ${fix.label.toLowerCase()}`, button, { id: q.id, withFix: true });
          button.setAttribute('aria-busy', 'true');
          sayLive(null);
          try {
            await live.run(isOn ? fix.undo : fix.sql);
            await refreshCity(); // redraws, and renders this list again
            const again = [...document.querySelectorAll<HTMLElement>('.trip-play')][DEMO_QUERIES.indexOf(q)];
            await playLive(q.sql, isOn ? q.title : `${q.title}, ${fix.label.toLowerCase()}`, again, { id: q.id, withFix: !isOn, changed: true });
          } catch (e) {
            sayLive(e instanceof Error ? e.message : String(e));
            button.removeAttribute('aria-busy');
          }
        });
        li.append(button);
        if (!isOn) li.append(el('p', 'trip-fix-says', fix.says));
      }
      const sql = el('details', 'trip-sql');
      sql.append(el('summary', undefined, 'SQL'), el('pre', undefined, q.sql));
      li.append(sql);
      list.append(li);
    }
  };

  // Your own SQL on the live town: a query plays as a trip; anything else (CREATE INDEX…) changes the city.
  const sqlText = $<HTMLTextAreaElement>('live-sql-text');
  const sqlStatus = $('live-sql-status');
  $<HTMLFormElement>('live-sql').addEventListener('submit', async (e) => {
    e.preventDefault();
    const sql = sqlText.value.trim();
    if (!sql) return;
    const submit = (e.target as HTMLFormElement).querySelector('button')!;
    submit.setAttribute('aria-busy', 'true');
    sqlStatus.textContent = 'Running…';
    try {
      if (isPlayable(sql)) {
        await playLive(sql, 'Your query');
        sqlStatus.textContent = '';
        // Rolled back, but not without a trace: an UPDATE or DELETE leaves dead rows. Look again (the trip plays on).
        if (!/^\s*(select|values|table)\b/i.test(stripComments(sql))) await refreshCity();
      } else {
        await live.run(sql);
        await refreshCity();
        sqlStatus.textContent = 'Done. The city is redrawn from the town as it is now.';
      }
    } catch (err) {
      sqlStatus.textContent = '';
      sayLive(err instanceof Error ? err.message : String(err));
    } finally {
      submit.removeAttribute('aria-busy');
    }
  });

  // Your own plan.
  const dialog = $<HTMLDialogElement>('plan-dialog');
  const text = $<HTMLTextAreaElement>('plan-text');
  const name = $<HTMLInputElement>('plan-name');
  const error = $('plan-error');
  const showError = (msg: string | null) => {
    error.textContent = msg ?? '';
    error.hidden = !msg;
  };
  $('open-plan').addEventListener('click', () => {
    showError(null);
    dialog.showModal();
    text.focus();
  });
  $('plan-cancel').addEventListener('click', () => dialog.close());
  dialog.addEventListener('click', (e) => {
    if (e.target === dialog) dialog.close();
  });
  text.addEventListener('input', () => showError(null));
  $<HTMLFormElement>('plan-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!text.value.trim()) return showError('Nothing to play: paste the output of EXPLAIN (ANALYZE, FORMAT JSON).');
    const failed = await play(text.value, name.value.trim() || 'Your query');
    if (failed) return showError(failed);
    dialog.close();
  });

  return {
    setCity(next, demo) {
      // The same town redrawn with nothing moved (dead rows after a played UPDATE, say): the trip plays on.
      const keep = trip && layout && demo === demoShowing && sameGround(layout, next);
      if (!keep) end();
      layout = next;
      const first = !demoShowing && demo;
      demoShowing = demo;
      renderList();
      // Live last time in this browser: open it again (a few seconds once seeded).
      if (first && liveState === 'off' && localStorage.getItem(LIVE_KEY) === '1') void goLive();
    },
    detach() {
      scene?.dispose();
      scene = null;
    },
    attach(next) {
      view = next;
      if (trip) {
        scene = view.trip(trip);
        draw();
      }
    },
    playDemo(id) {
      $('tab-trips').click();
      focusPlayer = true;
      listButton(id, '.trip-play')?.click();
    },
    stop: end,
    live,
    async ensureLive() {
      if (liveState === 'on') return true;
      if (liveState === 'off') await goLive();
      else while (liveState === 'opening') await new Promise((r) => setTimeout(r, 200));
      return (liveState as string) === 'on';
    },
    refresh: refreshCity,
  };
}

