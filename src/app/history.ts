// The time-lapse in the app: the demo town's own history, or a folder of your migrations, replayed in the town's
// worker (on an empty database of its own) and played back frame by frame in the player bar. The frames are pure
// data (../history/timelapse); the page draws each one through `show`. Its code loads on first use.

import type { Catalog } from '../catalog/types';
import type { Migration, MigrationFile } from '../history/files';
import type { Frame, Timelapse } from '../history/timelapse';
import type { CityLayout } from '../layout/types';
import type { LiveTown } from '../live/client';

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;

export interface HistoryOptions {
  live: LiveTown;
  reducedMotion: boolean;
  /** What is showing now: its catalog gives the time-lapse its heights; `demo` if it's the demo town. */
  current(): { catalog: Catalog; demo: boolean };
  /** A time-lapse is starting: other shows (trips, traffic) should end. */
  onStart(): void;
  /** Draw a frame: its layout, the buildings that rise in it, and a note for the panel. */
  show(layout: CityLayout, rising: string[], note: string): void;
  /** The time-lapse ended: draw the city as it was before. */
  restore(): void;
}

export interface History {
  /** A new city is showing; `demo` if it's the demo town (its own history applies). */
  setCity(demo: boolean): void;
  /** End the time-lapse and draw the city as it was. */
  stop(): void;
  /** End the time-lapse without drawing anything (another city is being opened). */
  abandon(): void;
  readonly playing: boolean;
}

export function mountHistory(options: HistoryOptions): History {
  const { live, reducedMotion } = options;
  const bar = $('lapse');
  const title = $('lapse-title');
  const clock = $('lapse-clock');
  const caption = $('lapse-caption');
  const note = $('lapse-note');
  const toggle = $<HTMLButtonElement>('lapse-toggle');
  const scrub = $<HTMLInputElement>('lapse-scrub');
  const speedSel = $<HTMLSelectElement>('lapse-speed');
  const demoButton = $<HTMLButtonElement>('history-demo');
  const busy = $('motion-busy');
  const progress = $<HTMLProgressElement>('motion-progress');
  const status = $('motion-status');
  const error = $('motion-error');

  let lapse: Timelapse | null = null;
  let k = 0;
  let playing = false;
  let timer = 0;
  let replaying = false;

  const sayError = (msg: string | null) => {
    error.textContent = msg ?? '';
    error.hidden = !msg;
  };

  const dwell = () => Number(speedSel.value) * 1000 || 1900;

  const describe = (f: Frame, i: number, of: number) => {
    title.textContent = f.date ? `${f.date} · ${f.title}` : f.title;
    clock.textContent = `${i + 1} of ${of}`;
    caption.textContent = f.says;
    caption.dataset.tone = 'info';
    const parts: string[] = [];
    if (i === 0 && lapse?.before.length) parts.push(`Before it, ${lapse.before.length === 1 ? 'one migration' : `${lapse.before.length} migrations`} with nothing to draw (${lapse.before.slice(0, 2).join(', ')}${lapse.before.length > 2 ? '…' : ''}).`);
    if (f.quiet.length) parts.push(`Then ${f.quiet.join(', ')}: nothing to draw.`);
    if (f.skipped.length) {
      const s = f.skipped[0];
      parts.push(
        `${f.skipped.length === 1 ? 'One statement' : `${f.skipped.length} statements`} couldn't run in this browser's Postgres and ${f.skipped.length === 1 ? 'was' : 'were'} skipped: ${s.statement} (${s.error})${f.skipped.length > 1 ? '…' : ''}`,
      );
    }
    note.textContent = parts.join(' ');
    note.hidden = parts.length === 0;
  };

  /** Draw frame i; `rise`: its new tables go up (a step forward, not a jump). */
  const go = (i: number, rise: boolean) => {
    if (!lapse) return;
    k = Math.max(0, Math.min(lapse.frames.length - 1, i));
    const f = lapse.frames[k];
    const of = lapse.frames.length;
    const skipped = lapse.skipped ? ` ${lapse.skipped} statements couldn't run here.` : '';
    options.show(
      f.layout,
      rise && !reducedMotion ? f.rising : [],
      `Time-lapse: ${lapse.migrations} migrations, ${of} that changed the city. Frame ${k + 1}${f.date ? `, ${f.date}` : ''}.${skipped}`,
    );
    describe(f, k, of);
    scrub.value = String(k);
    toggle.textContent = playing ? 'Pause' : k >= of - 1 ? 'Replay' : 'Play';
  };

  const schedule = () => {
    clearTimeout(timer);
    if (!playing || !lapse) return;
    timer = window.setTimeout(() => {
      if (!lapse) return;
      if (k >= lapse.frames.length - 1) {
        playing = false;
        go(k, false);
        return;
      }
      go(k + 1, true);
      schedule();
    }, dwell());
  };

  const setPlaying = (on: boolean) => {
    playing = on && !!lapse;
    if (lapse) toggle.textContent = playing ? 'Pause' : k >= lapse.frames.length - 1 ? 'Replay' : 'Play';
    schedule();
  };

  const close = (restore: boolean) => {
    clearTimeout(timer);
    playing = false;
    const was = lapse;
    lapse = null;
    bar.hidden = true;
    demoButton.setAttribute('aria-pressed', 'false');
    if (was && restore) options.restore();
  };

  toggle.addEventListener('click', () => {
    if (!lapse) return;
    if (!playing && k >= lapse.frames.length - 1) go(0, true);
    setPlaying(!playing);
  });
  scrub.addEventListener('input', () => {
    if (!lapse) return;
    const i = Number(scrub.value);
    setPlaying(false);
    go(i, i === k + 1);
  });
  speedSel.addEventListener('change', schedule);
  $('lapse-close').addEventListener('click', () => close(true));

  /** Replay migrations in the worker and start playing. Returns an error to show, or null. */
  const start = async (migrations: Migration[], database: string, button?: HTMLElement): Promise<string | null> => {
    if (replaying) return 'A replay is already running.';
    if (!migrations.length) return 'No migrations to play: choose a folder with .sql files in it.';
    replaying = true;
    sayError(null);
    button?.setAttribute('aria-busy', 'true');
    busy.hidden = false;
    progress.value = 0;
    status.textContent = 'Starting an empty Postgres for the replay';
    const before = live.onProgress;
    live.onProgress = (p) => {
      progress.value = p.of ? p.step / p.of : 0;
      status.textContent = p.of > 1 ? `${p.text} (${p.step} of ${p.of - 1})` : p.text;
    };
    try {
      const { buildTimelapse } = await import('../history/timelapse');
      const steps = await live.replay(migrations);
      const { catalog, demo } = options.current();
      const next = buildTimelapse(steps, catalog, demo ? 'demo_town' : database);
      if (!next.frames.length) {
        const skipped = steps.flatMap((s) => s.skipped);
        return skipped.length
          ? `No table could be built. The first statement that failed: ${skipped[0].statement} (${skipped[0].error})`
          : 'These migrations make no tables, so there is no city to draw.';
      }
      options.onStart();
      close(false);
      lapse = next;
      scrub.max = String(next.frames.length - 1);
      bar.hidden = false;
      button?.setAttribute('aria-pressed', 'true');
      go(0, true);
      setPlaying(!reducedMotion);
      return null;
    } catch (e) {
      return `The replay couldn't run: ${e instanceof Error ? e.message : String(e)}`;
    } finally {
      live.onProgress = before;
      busy.hidden = true;
      button?.removeAttribute('aria-busy');
      replaying = false;
    }
  };

  demoButton.addEventListener('click', async () => {
    if (lapse) return close(true);
    const [{ migrationsFromFiles }, { DEMO_MIGRATIONS }] = await Promise.all([import('../history/files'), import('../demo/migrations')]);
    const { migrations } = migrationsFromFiles(DEMO_MIGRATIONS.map((m) => ({ path: m.path, text: m.sql })));
    const failed = await start(migrations, 'demo_town', demoButton);
    if (failed) sayError(failed);
  });

  // Your own migrations: a folder (or files) chosen in the dialog.
  const dialog = $<HTMLDialogElement>('history-dialog');
  const folder = $<HTMLInputElement>('history-folder');
  const files = $<HTMLInputElement>('history-files');
  const picked = $('history-picked');
  const playButton = $<HTMLButtonElement>('history-play');
  const dialogError = $('history-error');
  let chosen: { migrations: Migration[]; name: string } | null = null;
  const showDialogError = (msg: string | null) => {
    dialogError.textContent = msg ?? '';
    dialogError.hidden = !msg;
  };

  const choose = async (list: FileList | null) => {
    showDialogError(null);
    const all = [...(list ?? [])];
    const read: MigrationFile[] = await Promise.all(
      all.filter((f) => /\.sql$/i.test(f.name)).map(async (f) => ({ path: f.webkitRelativePath || f.name, text: await f.text() })),
    );
    const { migrationsFromFiles } = await import('../history/files');
    const { migrations, leftOut } = migrationsFromFiles(read);
    const root = all[0]?.webkitRelativePath.split('/')[0];
    chosen = migrations.length ? { migrations, name: root || 'your migrations' } : null;
    playButton.disabled = !chosen;
    if (!migrations.length) {
      picked.textContent = '';
      showDialogError(all.length ? 'No migrations there: Rowtown looks for .sql files (down, undo and seed files are left out).' : null);
      return;
    }
    const first = migrations[0];
    const last = migrations[migrations.length - 1];
    picked.textContent =
      `${migrations.length} migration${migrations.length === 1 ? '' : 's'}, from ${first.date ?? first.title} to ${last.date ?? last.title}.` +
      (leftOut.length ? ` Left out: ${leftOut.length} (${leftOut.slice(0, 3).map((p) => p.split('/').pop()).join(', ')}${leftOut.length > 3 ? '…' : ''}).` : '');
  };
  folder.addEventListener('change', () => void choose(folder.files));
  files.addEventListener('change', () => void choose(files.files));

  $('open-history').addEventListener('click', () => {
    showDialogError(null);
    dialog.showModal();
  });
  $('history-cancel').addEventListener('click', () => dialog.close());
  dialog.addEventListener('click', (e) => {
    if (e.target === dialog) dialog.close();
  });
  $<HTMLFormElement>('history-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!chosen) return;
    dialog.close();
    const failed = await start(chosen.migrations, chosen.name);
    if (failed) sayError(failed);
  });

  return {
    setCity(demo) {
      $('history-demo-item').hidden = !demo;
    },
    stop: () => close(true),
    abandon: () => close(false),
    get playing() {
      return lapse !== null;
    },
  };
}
