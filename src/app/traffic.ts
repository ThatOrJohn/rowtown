// Traffic in the app: the demo town's live traffic (its application's workload run in the town's Postgres, read back
// from pg_stat_statements every two seconds), or a snapshot of your own pasted in the dialog. The traffic itself is
// pure data (../traffic/traffic, loaded on first use); the view draws its cars every frame.

import trafficSql from '../../sql/traffic.sql?raw';
import type { CityLayout } from '../layout/types';
import type { LiveTown } from '../live/client';
import type { CityView, TrafficScene } from '../styles/style';
import { parseTraffic, trafficRates } from '../traffic/snapshot';
import type { Rates, TrafficSnapshot } from '../traffic/snapshot';
import type { Traffic } from '../traffic/traffic';

/** The traffic model (routing, cars), loaded on first use. */
type Model = typeof import('../traffic/traffic');
let model: Model | null = null;
const loadModel = async () => (model ??= await import('../traffic/traffic'));

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;

function el<K extends keyof HTMLElementTagNameMap>(tag: K, className?: string, text?: string) {
  const e = document.createElement(tag);
  if (className) e.className = className;
  if (text !== undefined) e.textContent = text;
  return e;
}

const POLL_MS = 2000;
/** Rates are measured over about this long: long enough to be steady, short enough to show a fix within seconds. */
const WINDOW_MS = 8000;
/** The workload runs for WORK_MS, then rests for REST_MS: the town's Postgres stays responsive to your own SQL. */
const WORK_MS = 90;
const REST_MS = 110;
const SNAPSHOT_KEY = 'rowtown.traffic';

export interface TrafficOptions {
  live: LiveTown;
  reducedMotion: boolean;
  /** Make the demo town run live: true once it does. */
  ensureLive(): Promise<boolean>;
  /** Traffic is starting: other shows (trips, a time-lapse) should end. */
  onStart(): void;
}

export interface TrafficView {
  /** A new city is showing (or the same one redrawn after a change); `demo` if it's the demo town. */
  setCity(layout: CityLayout, demo: boolean): void;
  /** The view is about to go: let go of its scene. */
  detach(): void;
  /** A new view is up: show the traffic on it. */
  attach(view: CityView): void;
  /** Stop showing traffic (and stop the demo town's workload). */
  stop(): void;
  /** Open a pasted or dropped snapshot (from the page-wide drop). Resolves to an error, or null. */
  open(text: string): Promise<string | null>;
}

const ms = (x: number) => (x >= 100 ? `${Math.round(x)} ms` : x >= 1 ? `${x.toFixed(1)} ms` : `${x.toFixed(2)} ms`);
const ago = (seconds: number) =>
  seconds < 90 ? `${Math.round(seconds)} s` : seconds < 5400 ? `${Math.round(seconds / 60)} min` : seconds < 172800 ? `${Math.round(seconds / 3600)} h` : `${Math.round(seconds / 86400)} days`;

export function mountTraffic(options: TrafficOptions): TrafficView {
  const { live, reducedMotion } = options;
  let layout: CityLayout | null = null;
  let view: CityView | null = null;
  let demoShowing = false;
  let scene: TrafficScene | null = null;
  let traffic: Traffic | null = null;
  let rates: Rates | null = null;
  let mode: 'live' | 'pasted' | null = null;
  let t = 0;
  let frame = 0;
  let last = 0;
  /** Bumped whenever live traffic starts or stops, so an old loop knows to quit. */
  let run = 0;
  let snapshots: TrafficSnapshot[] = [];

  const bar = $('traffic-bar');
  const title = $('traffic-title');
  const clock = $('traffic-clock');
  const caption = $('traffic-caption');
  const listEl = $('traffic-list');
  const note = $('traffic-note');
  const demoButton = $<HTMLButtonElement>('traffic-demo');
  const error = $('motion-error');
  const sayError = (msg: string | null) => {
    error.textContent = msg ?? '';
    error.hidden = !msg;
  };

  const tick = (now: number) => {
    frame = 0;
    if (!traffic || !scene) return;
    t += Math.min(0.1, (now - last) / 1000);
    last = now;
    scene.draw(model!.trafficState(traffic, t));
    frame = requestAnimationFrame(tick);
  };
  const animate = () => {
    cancelAnimationFrame(frame);
    frame = 0;
    if (!traffic || !scene) return;
    if (reducedMotion) {
      // Still: the cars where they'd be a few seconds in, not moving.
      scene.draw(model!.trafficState(traffic, 12));
      return;
    }
    last = performance.now();
    frame = requestAnimationFrame(tick);
  };

  const describe = () => {
    if (!traffic || !rates) return;
    title.textContent = mode === 'live' ? 'Traffic · live' : 'Traffic';
    clock.textContent = `${model!.formatRate(traffic.perSecond)} · ${model!.formatLoad(traffic.msPerSecond)}`;
    clock.title = 'Statements a second, and time spent on them a second';
    const top = traffic.loads[0];
    const slowest = [...traffic.lines].sort((a, b) => b.perSecond * b.meanMs - a.perSecond * a.meanMs)[0];
    if (!top || !slowest) {
      caption.textContent = traffic.elsewhere.statements
        ? 'None of these statements touch a table in this city. Is this traffic from the database the city shows?'
        : 'No traffic yet.';
      caption.dataset.tone = 'info';
    } else {
      const name = top.id.split('.').slice(1).join('.');
      const share = Math.round(((slowest.perSecond * slowest.meanMs) / Math.max(traffic.msPerSecond, 1e-9)) * 100);
      // One statement taking a large share of the time is the story, slow or not.
      const hog = share >= 40 && traffic.lines.length >= 3;
      caption.textContent =
        slowest.slow || hog
          ? `${slowest.label} takes ${share}% of the database's time: ${ms(slowest.meanMs)} a run, ${model!.formatRate(slowest.perSecond)}.`
          : `Busiest: ${name}, ${Math.round(top.share * 100)}% of the time. Nothing slow: every statement takes under ${model!.SLOW_MS} ms.`;
      caption.dataset.tone = slowest.slow ? 'miss' : hog ? 'info' : 'done';
    }
    listEl.replaceChildren();
    for (const line of [...traffic.lines].sort((a, b) => b.perSecond * b.meanMs - a.perSecond * a.meanMs).slice(0, 5)) {
      const li = el('li', line.slow ? 'slow' : '');
      li.title = line.query;
      li.append(el('span', 'traffic-label', line.label), el('span', 'traffic-num', `${model!.formatRate(line.perSecond)} · ${ms(line.meanMs)}`));
      li.addEventListener('pointerenter', () => view?.highlight(line.buildings[0] ?? null));
      li.addEventListener('pointerleave', () => view?.highlight(null));
      listEl.append(li);
    }
    const parts: string[] = [];
    if (mode === 'live') parts.push(`pg_stat_statements on the town, over the last ${ago(Math.min(rates.seconds, WINDOW_MS / 1000))}.`);
    else if (rates.between) parts.push(`What happened in the ${ago(rates.seconds)} between your two snapshots.`);
    else parts.push(`Averaged over the ${ago(rates.seconds)} since the counters were reset. Paste it again later to see what happens in between.`);
    if (traffic.touching > traffic.drawn) parts.push(`The ${traffic.drawn} busiest of ${traffic.touching} statements are drawn.`);
    const away = traffic.elsewhere.statements;
    if (away) parts.push(`${away === 1 ? 'One statement touches' : `${away} statements touch`} no table in this city.`);
    note.textContent = parts.join(' ');
    note.hidden = false;
  };

  /** Build the traffic for this city from the rates, and put it on the view (replacing what was there). */
  const show = () => {
    if (!layout || !rates) return;
    traffic = model!.buildTraffic(rates, layout);
    scene?.dispose();
    scene = view ? view.traffic(traffic) : null;
    bar.hidden = false;
    describe();
    animate();
  };

  const stop = () => {
    run++;
    mode = null;
    cancelAnimationFrame(frame);
    frame = 0;
    scene?.dispose();
    scene = null;
    traffic = null;
    rates = null;
    snapshots = [];
    bar.hidden = true;
    demoButton.setAttribute('aria-pressed', 'false');
    demoButton.textContent = 'Send traffic through town';
  };

  // The demo town's live traffic: the workload in a loop, and pg_stat_statements read every two seconds.
  const startLive = async () => {
    sayError(null);
    demoButton.setAttribute('aria-busy', 'true');
    try {
      if (!(await options.ensureLive())) return;
      options.onStart();
      stop();
      const me = ++run;
      mode = 'live';
      demoButton.setAttribute('aria-pressed', 'true');
      demoButton.textContent = 'Stop the traffic';
      await Promise.all([live.trafficReset(), loadModel()]);
      void (async () => {
        while (run === me) {
          try {
            await live.work(WORK_MS);
          } catch (e) {
            if (run === me) sayError(`The traffic stopped: ${e instanceof Error ? e.message : String(e)}`);
            if (run === me) stop();
            return;
          }
          await new Promise((r) => setTimeout(r, REST_MS));
        }
      })();
      while (run === me) {
        await new Promise((r) => setTimeout(r, snapshots.length ? POLL_MS : 1200));
        if (run !== me) return;
        const now = await live.traffic();
        if (run !== me) return;
        snapshots.push(now);
        const at = Date.parse(now.sampledAt);
        // The oldest snapshot within the window is the one to measure from; drop older ones.
        while (snapshots.length > 1 && at - Date.parse(snapshots[1].sampledAt) >= WINDOW_MS) snapshots.shift();
        rates = trafficRates(now, snapshots.length > 1 ? snapshots[0] : null);
        show();
      }
    } catch (e) {
      sayError(`The traffic couldn't start: ${e instanceof Error ? e.message : String(e)}`);
      stop();
    } finally {
      demoButton.removeAttribute('aria-busy');
    }
  };
  demoButton.addEventListener('click', () => (mode === 'live' ? stop() : void startLive()));
  $('traffic-close').addEventListener('click', stop);

  // Your own traffic, pasted.
  const open = async (text: string): Promise<string | null> => {
    const parsed = parseTraffic(text);
    if (!parsed.ok) return parsed.error;
    await loadModel();
    let before: TrafficSnapshot | null = null;
    try {
      const kept = localStorage.getItem(SNAPSHOT_KEY);
      const p = kept ? parseTraffic(kept) : null;
      if (p?.ok && p.snapshot.sampledAt !== parsed.snapshot.sampledAt) before = p.snapshot;
    } catch {
      // nothing kept
    }
    try {
      localStorage.setItem(SNAPSHOT_KEY, JSON.stringify(parsed.snapshot));
    } catch {
      // too big to keep: the next paste averages since the reset instead
    }
    options.onStart();
    stop();
    mode = 'pasted';
    rates = trafficRates(parsed.snapshot, before);
    show();
    return null;
  };

  const dialog = $<HTMLDialogElement>('traffic-dialog');
  const text = $<HTMLTextAreaElement>('traffic-text');
  const file = $<HTMLInputElement>('traffic-file');
  const dialogError = $('traffic-error');
  const status = $('traffic-copy-status');
  const showDialogError = (msg: string | null) => {
    dialogError.textContent = msg ?? '';
    dialogError.hidden = !msg;
  };
  $('open-traffic').addEventListener('click', () => {
    showDialogError(null);
    status.textContent = '';
    dialog.showModal();
    text.focus();
  });
  $('traffic-cancel').addEventListener('click', () => dialog.close());
  dialog.addEventListener('click', (e) => {
    if (e.target === dialog) dialog.close();
  });
  text.addEventListener('input', () => showDialogError(null));
  $<HTMLFormElement>('traffic-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!text.value.trim()) return showDialogError('Nothing to show: paste what the traffic query returned.');
    const failed = await open(text.value);
    if (failed) return showDialogError(failed);
    text.value = '';
    dialog.close();
  });
  file.addEventListener('change', async () => {
    const f = file.files?.[0];
    file.value = '';
    if (!f) return;
    const failed = await open(await f.text());
    if (failed) showDialogError(failed);
    else dialog.close();
  });
  $('traffic-copy').addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(trafficSql);
      status.textContent = 'Copied.';
    } catch {
      status.textContent = 'Copy was blocked: use the download instead.';
    }
  });
  $('traffic-download').addEventListener('click', () => {
    const url = URL.createObjectURL(new Blob([trafficSql], { type: 'application/sql' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = 'traffic.sql';
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  });

  return {
    setCity(next, demo) {
      const sameTown = demo === demoShowing;
      layout = next;
      demoShowing = demo;
      $('traffic-demo-item').hidden = !demo;
      // Another database: its traffic isn't this one's. The same town redrawn (an index added): carry on.
      if (!sameTown || (mode === 'live' && !demo)) stop();
      else if (rates) {
        scene?.dispose();
        scene = null;
        traffic = model!.buildTraffic(rates, next);
        describe();
      }
    },
    detach() {
      cancelAnimationFrame(frame);
      frame = 0;
      scene?.dispose();
      scene = null;
    },
    attach(next) {
      view = next;
      if (traffic) {
        scene = view.traffic(traffic);
        animate();
      }
    },
    stop,
    open,
  };
}
