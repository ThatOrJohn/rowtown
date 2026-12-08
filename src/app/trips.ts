// Trips in the app: the list of queries to play, the player bar (play, pause, scrub, speed, captions), and the
// dialog for a plan of your own. The trip itself is pure data (../trips/trip); the view draws it.

import type { CityLayout } from '../layout/types';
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

export function mountTrips({ reducedMotion }: { reducedMotion: boolean }): Trips {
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

  // The demo town's queries: each with its story, and its fix when there is one.
  const renderList = (demo: boolean) => {
    const list = $('trip-list');
    list.replaceChildren();
    if (!demo) {
      list.append(el('li', 'trip-empty', 'Play a query plan from this database to see it travel the city.'));
      return;
    }
    for (const q of DEMO_QUERIES) {
      const li = el('li', 'trip-item');
      const head = el('div', 'trip-head');
      const run = el('button', 'trip-play', q.title);
      run.type = 'button';
      run.setAttribute('aria-pressed', 'false');
      run.addEventListener('click', () => play(q.plan, q.title, run));
      head.append(run);
      li.append(head, el('p', 'trip-story', q.story));
      if (q.fix) {
        const fix = el('button', 'trip-fix', q.fix.label);
        fix.type = 'button';
        fix.title = q.fix.sql;
        fix.setAttribute('aria-pressed', 'false');
        fix.addEventListener('click', () => play(q.fix!.plan, `${q.title}, ${q.fix!.label.toLowerCase()}`, fix));
        const says = el('p', 'trip-fix-says', q.fix.says);
        li.append(fix, says);
      }
      const sql = el('details', 'trip-sql');
      sql.append(el('summary', undefined, 'SQL'), el('pre', undefined, q.sql));
      li.append(sql);
      list.append(li);
    }
  };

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
      renderList(demo);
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

