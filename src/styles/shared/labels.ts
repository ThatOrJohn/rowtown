// HTML labels over a drawn city, for any style: building signs and district names, placed each frame from the
// style's own projection, highest priority first, a sign that would overlap one already placed hidden.
//
// A big city would be a carpet of signs, so a sign shows only when it is worth its room: the TOP most important
// always, any other once its building is MIN_PX wide on screen (zoom in to read more), and the hovered building's
// and its neighbours' whatever their size.

import { formatCount } from '../../layout/scale';
import type { Building } from '../../layout/types';
import type { TripTag } from '../../trips/tags';

export interface Anchor {
  x: number;
  y: number;
  z: number;
}

/** Where an anchor falls in the host, in CSS pixels; null when it is behind the camera. */
export type Project = (a: Anchor) => { x: number; y: number } | null;

/** Signs that show at any zoom, by priority. */
export const TOP = 12;
/** On-screen width a building needs before its sign shows (CSS px). */
export const MIN_PX = 26;

/** What a sign says and where it stands, for drawing it somewhere other than the page (a print). */
export interface LabelSpec {
  district: boolean;
  /** The district's schema, or the building's table name. */
  text: string;
  /** Building signs: id, row count line, a major problem, footprint width (world units), rank by priority. */
  id?: string;
  rows?: string;
  problem?: boolean;
  size?: number;
  rank?: number;
  anchor: Anchor;
}

interface Label {
  el: HTMLElement;
  /** Building id and footprint width (world units); none for districts. */
  id?: string;
  size?: number;
  rank?: number;
  anchor: Anchor;
  priority: number;
  w: number;
  h: number;
  ready: () => boolean;
  district: boolean;
}

export class LabelLayer {
  readonly el: HTMLElement;
  private labels: Label[] = [];
  private sorted = true;
  private focused: Set<string> | null = null;
  private tagEls = new Map<string, HTMLElement>();
  private tags: { tag: TripTag; anchor: Anchor; el: HTMLElement }[] = [];
  private instant: boolean;

  /**
   * `flavour` is a class on the layer, for a style's own label look (.label-layer.<flavour> in CSS). `instant`: a
   * redraw of a city already on screen, so the signs that show at the first placing appear at once instead of fading
   * in (later ones still fade).
   */
  constructor(host: HTMLElement, flavour: string, instant = false) {
    this.el = document.createElement('div');
    this.el.className = `label-layer ${flavour}${instant ? ' instant' : ''}`;
    this.instant = instant;
    this.el.setAttribute('aria-hidden', 'true');
    host.append(this.el);
    document.fonts.addEventListener('loadingdone', this.remeasure);
  }

  /** The signs' font arrived after they were measured in its stand-in: measure and place them again. */
  private remeasure = () => {
    for (const l of this.labels) l.w = 0;
    if (this.placedBy) this.place(this.placedBy);
  };
  private placedBy: Project | null = null;

  /** A building's sign: its name and row count, marked if it has a problem worth fixing. */
  building(b: Building, anchor: Anchor, ready: () => boolean = () => true) {
    const el = document.createElement('div');
    el.className = 'building-label';
    el.style.setProperty('--tilt', `${(b.seed - 0.5) * 4}deg`);
    const name = document.createElement('span');
    name.className = 'name';
    name.textContent = b.name;
    const rows = document.createElement('span');
    rows.className = 'rows';
    rows.textContent = `${formatCount(b.rows)} rows`;
    el.append(name, rows);
    if (b.problems.some((p) => p.severity === 'major')) el.classList.add('has-problem');
    this.add(el, anchor, 1 + b.centrality + b.rows / 1e9, ready, false);
    const label = this.labels[this.labels.length - 1];
    label.id = b.id;
    label.size = Math.max(b.width, b.depth);
  }

  /** Buildings whose signs show whatever their size, placed first (the hovered one and its neighbours); null clears. */
  focus(ids: Set<string> | null) {
    this.focused = ids && ids.size > 0 ? ids : null;
  }

  /** A district's name, left-aligned at its anchor; never hidden by signs. */
  district(schema: string, anchor: Anchor) {
    const el = document.createElement('div');
    el.className = 'district-label';
    el.textContent = schema;
    this.add(el, anchor, -1, () => true, true);
  }

  private add(el: HTMLElement, anchor: Anchor, priority: number, ready: () => boolean, district: boolean) {
    this.el.append(el);
    this.labels.push({ el, anchor, priority, w: 0, h: 0, ready, district });
    this.sorted = false;
  }

  /**
   * Trip tags to show (replacing the last set), each at an anchor the style chose. They are placed before any sign
   * and never hidden by one. Pass [] to clear.
   */
  setTags(tags: { tag: TripTag; anchor: Anchor }[]) {
    const keep = new Set(tags.map((t) => t.tag.key));
    for (const [key, el] of this.tagEls) {
      if (!keep.has(key)) {
        el.remove();
        this.tagEls.delete(key);
      }
    }
    this.tags = tags.map(({ tag, anchor }) => {
      let el = this.tagEls.get(tag.key);
      if (!el) {
        el = document.createElement('div');
        el.append(document.createElement('strong'), document.createElement('span'));
        this.el.append(el);
        this.tagEls.set(tag.key, el);
      }
      el.className = `trip-tag ${tag.tone}`;
      (el.firstChild as HTMLElement).textContent = tag.title;
      (el.lastChild as HTMLElement).textContent = tag.detail;
      return { tag, anchor, el };
    });
  }

  /** Every district name and building sign, highest priority first (whether showing now or not). */
  specs(): LabelSpec[] {
    this.sort();
    return this.labels.map((l) =>
      l.district
        ? { district: true, text: l.el.textContent ?? '', anchor: { ...l.anchor } }
        : {
            district: false,
            text: l.el.querySelector('.name')?.textContent ?? '',
            rows: l.el.querySelector('.rows')?.textContent ?? '',
            problem: l.el.classList.contains('has-problem'),
            id: l.id,
            size: l.size,
            rank: l.rank,
            anchor: { ...l.anchor },
          },
    );
  }

  private sort() {
    if (this.sorted) return;
    this.labels.sort((a, b) => b.priority - a.priority);
    let rank = 0;
    for (const l of this.labels) if (!l.district) l.rank = rank++;
    this.sorted = true;
  }

  /** Place every label (call once a frame, or after the view moves). */
  place(project: Project) {
    this.placedBy = project;
    this.sort();
    const focused = this.focused;
    const order = focused
      ? [...this.labels.filter((l) => l.id && focused.has(l.id)), ...this.labels.filter((l) => !(l.id && focused.has(l.id)))]
      : this.labels;
    const placed: { x0: number; y0: number; x1: number; y1: number }[] = [];
    for (const { anchor, el } of this.tags) {
      const p = project(anchor);
      el.hidden = !p;
      if (!p) continue;
      // Tags are a few per frame and change size with their text: measure each time.
      const w = el.offsetWidth;
      const h = el.offsetHeight;
      // Two tags in one place stack upward rather than cover each other.
      let y = p.y;
      const hits = (b: { x0: number; y0: number; x1: number; y1: number }) =>
        b.x0 < p.x + w / 2 && b.x1 > p.x - w / 2 && b.y0 < y && b.y1 > y - h;
      for (let k = 0; k < 6; k++) {
        const hit = placed.find(hits);
        if (!hit) break;
        y = hit.y0 - 3;
      }
      el.style.translate = `${Math.round(p.x)}px ${Math.round(y)}px`;
      placed.push({ x0: p.x - w / 2, y0: y - h, x1: p.x + w / 2, y1: y });
    }
    for (const label of order) {
      if (label.w === 0) {
        label.w = label.el.offsetWidth;
        label.h = label.el.offsetHeight;
      }
      const p = project(label.anchor);
      if (!p) {
        label.el.classList.remove('visible');
        continue;
      }
      const box = label.district
        ? { x0: p.x, y0: p.y - label.h / 2, x1: p.x + label.w, y1: p.y + label.h / 2 }
        : { x0: p.x - label.w / 2, y0: p.y - label.h, x1: p.x + label.w / 2, y1: p.y };
      const clash = !label.district && placed.some((q) => box.x0 < q.x1 && box.x1 > q.x0 && box.y0 < q.y1 && box.y1 > q.y0);
      const visible = label.ready() && !clash && this.worthShowing(label, p, project);
      label.el.classList.toggle('visible', visible);
      label.el.style.translate = `${Math.round(p.x)}px ${Math.round(p.y)}px`;
      if (visible && !label.district) placed.push(box);
    }
    if (this.instant) {
      // Commit the first placing without transitions, then let later changes fade as usual.
      this.instant = false;
      void this.el.offsetWidth;
      this.el.classList.remove('instant');
    }
  }

  /** Districts always; a building's sign if it's focused, among the most important, or its building is big enough. */
  private worthShowing(label: Label, at: { x: number; y: number }, project: Project): boolean {
    if (label.district || label.size === undefined) return true;
    if (this.focused?.has(label.id!) || label.rank! < TOP) return true;
    const edge = project({ x: label.anchor.x + label.size, y: label.anchor.y, z: label.anchor.z });
    return edge !== null && Math.hypot(edge.x - at.x, edge.y - at.y) >= MIN_PX;
  }

  dispose() {
    document.fonts.removeEventListener('loadingdone', this.remeasure);
    this.placedBy = null;
    this.el.remove();
    this.labels = [];
    this.tags = [];
    this.tagEls.clear();
  }
}

/** The width of the panel overlapping the host's left edge (CSS --city-inset-left), capped at half the host. */
export function insetLeft(host: HTMLElement): number {
  const v = parseFloat(getComputedStyle(host).getPropertyValue('--city-inset-left')) || 0;
  return Math.min(host.clientWidth * 0.5, v);
}

/** The room the page's own furniture takes from the host's edges, in CSS px. */
export interface Insets {
  left: number;
  top: number;
  bottom: number;
}

/**
 * What covers the host's left, top and bottom edges (CSS --city-inset-*: the panel or the welcome, the player, a small
 * screen's sheet). A city is framed in what's left, which is never less than a third of the height.
 */
export function insets(host: HTMLElement): Insets {
  const cs = getComputedStyle(host);
  const px = (name: string) => parseFloat(cs.getPropertyValue(name)) || 0;
  let top = px('--city-inset-top');
  let bottom = px('--city-inset-bottom');
  const most = host.clientHeight * (2 / 3);
  if (top + bottom > most) {
    const k = most / (top + bottom);
    top *= k;
    bottom *= k;
  }
  return { left: insetLeft(host), top, bottom };
}
