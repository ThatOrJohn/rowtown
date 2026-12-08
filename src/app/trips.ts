// Trips in the app: the list of queries to play, the player bar (play, pause, scrub, speed, captions), and the
// dialog for a plan of your own. The trip itself is pure data (../trips/trip); the view draws it.

import type { Catalog } from '../catalog/types';
import type { CityLayout } from '../layout/types';
import { LiveTown } from '../live/client';
import { isPlayable } from '../live/sql';
import type { CityView, TripScene } from '../styles/style';
import { DEMO_QUERIES } from '../trips/demo-queries';
import { buildTrip, tripState } from '../trips/trip';
import type { Trip } from '../trips/trip';

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;

function el<K extends keyof HTMLElementTagNameMap>(tag: K, className?: string, text?: string) {
  const e = document.createElement(tag);
  if (className) e.className = className;
  if (text !== undefined) e.textContent = text;
  return e;
}

export interface Trips {
  /** A new city is showing; `demo` if it's the demo town (its recorded queries apply). Ends any trip. */
  setCity(layout: CityLayout, demo: boolean): void;
  /** The view is about to go (a style switch): let go of its scene. */
  detach(): void;
  /** A new view is up: show the running trip on it. */
  attach(view: CityView): void;
}

const LIVE_KEY = 'rowtown.live';

export interface TripsOptions {
  reducedMotion: boolean;
  /** The live demo town's catalog changed (an index added, a rebuild): redraw the demo town from it, quietly. */
  onDemoCatalog(catalog: Catalog): void;
}

export function mountTrips({ reducedMotion, onDemoCatalog }: TripsOptions): Trips {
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
    player.hidden = true;
    for (const b of document.querySelectorAll('.trip-list button[aria-pressed]')) b.setAttribute('aria-pressed', 'false');
  };

  /** Build a trip for this city and start it. Returns an error to show, or null. */
  const play = (plan: unknown, name: string, button?: HTMLElement): string | null => {
    if (!layout || !view) return 'No city to play it on yet.';
    let next: Trip;
    try {
      next = buildTrip(plan, layout, { title: name });
    } catch (e) {
      return e instanceof Error ? e.message : String(e);
    }
    end();
    trip = next;
    scene = view.trip(trip);
    t = 0;
    title.textContent = name;
    player.hidden = false;
    if (trip.missing.length) {
      title.textContent = `${name} (not in this city: ${trip.missing.join(', ')})`;
    }
    button?.setAttribute('aria-pressed', 'true');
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
    setPlaying(false);
    t = (Number(scrub.value) / 1000) * trip.duration;
    draw();
  });
  speedSel.addEventListener('change', () => (speed = Number(speedSel.value) || 1));
  $('player-close').addEventListener('click', end);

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
    onDemoCatalog(catalog as Catalog);
  };

  const goLive = async (rebuild = false) => {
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

  /** Run a query on the live town and play it. Errors are Postgres's own words, shown under the switch. */
  const playLive = async (sql: string, name: string, button?: HTMLElement) => {
    button?.setAttribute('aria-busy', 'true');
    sayLive(null);
    try {
      const plan = await live.explain(sql);
      const failed = play(plan, name, button);
      if (failed) sayLive(failed);
    } catch (e) {
      sayLive(e instanceof Error ? e.message : String(e));
    } finally {
      button?.removeAttribute('aria-busy');
    }
  };

  // The demo town's queries: each with its story, and its fix when there is one. Recorded plans until the town
  // runs live; then each runs for real, and a fix is applied to (or taken from) the town before it runs again.
  const renderList = () => {
    const list = $('trip-list');
    list.replaceChildren();
    showLive();
    if (!demoShowing) {
      list.append(el('li', 'trip-empty', 'Play a query plan from this database to see it travel the city.'));
      return;
    }
    const on = liveState === 'on';
    for (const q of DEMO_QUERIES) {
      const li = el('li', 'trip-item');
      const head = el('div', 'trip-head');
      const run = el('button', 'trip-play', q.title);
      run.type = 'button';
      run.setAttribute('aria-pressed', 'false');
      run.addEventListener('click', () => (on ? playLive(q.sql, q.title, run) : play(q.plan, q.title, run)));
      head.append(run);
      li.append(head, el('p', 'trip-story', q.story));
      if (q.fix) {
        const fix = q.fix;
        const isOn = on && fixed.get(q.id) === true;
        const label = on ? (isOn ? `Undo: ${fix.label.toLowerCase()}` : `Apply: ${fix.label.toLowerCase()}`) : fix.label;
        const button = el('button', 'trip-fix', label);
        button.type = 'button';
        button.title = isOn ? fix.undo : fix.sql;
        button.dataset.on = String(isOn);
        button.setAttribute('aria-pressed', 'false');
        button.addEventListener('click', async () => {
          if (!on) return play(fix.plan, `${q.title}, ${fix.label.toLowerCase()}`, button);
          button.setAttribute('aria-busy', 'true');
          sayLive(null);
          try {
            await live.run(isOn ? fix.undo : fix.sql);
            await refreshCity(); // redraws, and renders this list again
            const again = [...document.querySelectorAll<HTMLElement>('.trip-play')][DEMO_QUERIES.indexOf(q)];
            await playLive(q.sql, isOn ? q.title : `${q.title}, ${fix.label.toLowerCase()}`, again);
          } catch (e) {
            sayLive(e instanceof Error ? e.message : String(e));
            button.removeAttribute('aria-busy');
          }
        });
        li.append(button, el('p', 'trip-fix-says', fix.says));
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
  $<HTMLFormElement>('plan-form').addEventListener('submit', (e) => {
    e.preventDefault();
    if (!text.value.trim()) return showError('Nothing to play: paste the output of EXPLAIN (ANALYZE, FORMAT JSON).');
    const failed = play(text.value, name.value.trim() || 'Your query');
    if (failed) return showError(failed);
    dialog.close();
  });

  return {
    setCity(next, demo) {
      end();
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
  };
}

