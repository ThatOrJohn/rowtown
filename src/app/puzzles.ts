// Puzzle levels in the panel: each a delivery to run, a goal, hints, and one answer kept behind a fold. You change
// the town with your own SQL (the box under the trips); "Try the delivery" runs the query live and judges it.
// Solved levels are remembered in this browser.

import { goalText, PUZZLES } from '../puzzles/puzzles';
import type { Puzzle, Verdict } from '../puzzles/puzzles';

const SOLVED_KEY = 'rowtown.puzzles';

function el<K extends keyof HTMLElementTagNameMap>(tag: K, className?: string, text?: string) {
  const e = document.createElement(tag);
  if (className) e.className = className;
  if (text !== undefined) e.textContent = text;
  return e;
}

export interface PuzzlesOptions {
  /** Run a level's query on the live town, play it, and judge it. Null if it couldn't run (the error is shown). */
  attempt(puzzle: Puzzle, button: HTMLElement): Promise<Verdict | null>;
  /** Put SQL in the "Your SQL" box, ready to run. */
  draft(sql: string): void;
}

export interface Puzzles {
  /** Draw the levels: shown with the demo town; playable once it runs live. */
  render(demo: boolean, live: boolean): void;
  /** The town changed: the last verdicts are about the town as it was, so drop them. */
  townChanged(): void;
}

export function mountPuzzles({ attempt, draft }: PuzzlesOptions): Puzzles {
  const section = document.getElementById('puzzles')!;
  const list = document.getElementById('puzzle-list')!;
  const off = document.getElementById('puzzles-off')!;
  const solved = new Set<string>(readSolved());
  /** The last verdict of each level, kept across redraws of the list (a change redraws the city and the panel). */
  const verdicts = new Map<string, Verdict>();

  function readSolved(): string[] {
    try {
      const v = JSON.parse(localStorage.getItem(SOLVED_KEY) ?? '[]');
      return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];
    } catch {
      return [];
    }
  }

  let lastDemo = false;
  let lastLive = false;

  const render = (demo: boolean, live: boolean) => {
    lastDemo = demo;
    lastLive = live;
    section.hidden = !demo;
    off.hidden = live;
    list.replaceChildren();
    if (!demo) return;
    for (const p of PUZZLES) {
      const li = el('li', 'puzzle');
      li.dataset.solved = String(solved.has(p.id));
      const head = el('div', 'puzzle-head');
      head.append(el('strong', 'puzzle-title', p.title));
      if (solved.has(p.id)) head.append(el('span', 'puzzle-done', 'Solved'));
      li.append(head, el('p', 'trip-story', p.brief), el('p', 'puzzle-goal', goalText(p.goal)));

      const sql = el('details', 'trip-sql');
      sql.append(el('summary', undefined, 'The delivery (you may not change it)'), el('pre', undefined, p.sql));
      li.append(sql);

      const run = el('button', 'trip-play', 'Try the delivery');
      run.type = 'button';
      run.disabled = !live;
      run.setAttribute('aria-pressed', 'false');
      const verdict = el('p', 'puzzle-verdict');
      verdict.setAttribute('aria-live', 'polite');
      const v = verdicts.get(p.id);
      verdict.hidden = !v;
      if (v) {
        verdict.textContent = v.says;
        verdict.dataset.solved = String(v.solved);
      }
      run.addEventListener('click', async () => {
        const result = await attempt(p, run);
        if (!result) return;
        verdicts.set(p.id, result);
        if (result.solved && !solved.has(p.id)) {
          solved.add(p.id);
          localStorage.setItem(SOLVED_KEY, JSON.stringify([...solved]));
        }
        render(lastDemo, lastLive);
      });
      li.append(run, verdict);
      if (solved.has(p.id)) li.append(el('p', 'trip-fix-says', p.lesson));

      const hints = el('details', 'trip-sql');
      const ul = el('ul', 'puzzle-hints');
      for (const h of p.hints) ul.append(el('li', undefined, h));
      hints.append(el('summary', undefined, p.hints.length > 1 ? 'Hints' : 'Hint'), ul);
      const answer = el('details', 'trip-sql');
      const use = el('button', 'link-button', 'Put it in the SQL box');
      use.type = 'button';
      use.disabled = !live;
      use.addEventListener('click', () => draft(p.solution));
      answer.append(el('summary', undefined, 'Show an answer'), el('pre', undefined, p.solution), use);
      li.append(hints, answer);
      list.append(li);
    }
  };

  return { render, townChanged: () => verdicts.clear() };
}
