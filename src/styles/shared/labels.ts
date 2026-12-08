// HTML labels over a drawn city, for any style: building signs and district names, placed each frame from the
// style's own projection, highest priority first, a sign that would overlap one already placed hidden.

import { formatCount } from '../../layout/scale';
import type { Building } from '../../layout/types';

export interface Anchor {
  x: number;
  y: number;
  z: number;
}

/** Where an anchor falls in the host, in CSS pixels; null when it is behind the camera. */
export type Project = (a: Anchor) => { x: number; y: number } | null;

interface Label {
  el: HTMLElement;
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

  /** `flavour` is a class on the layer, for a style's own label look (.label-layer.<flavour> in CSS). */
  constructor(host: HTMLElement, flavour: string) {
    this.el = document.createElement('div');
    this.el.className = `label-layer ${flavour}`;
    this.el.setAttribute('aria-hidden', 'true');
    host.append(this.el);
  }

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

  /** Place every label (call once a frame, or after the view moves). */
  place(project: Project) {
    if (!this.sorted) {
      this.labels.sort((a, b) => b.priority - a.priority);
      this.sorted = true;
    }
    const placed: { x0: number; y0: number; x1: number; y1: number }[] = [];
    for (const label of this.labels) {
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
      const visible = label.ready() && !clash;
      label.el.classList.toggle('visible', visible);
      label.el.style.translate = `${Math.round(p.x)}px ${Math.round(p.y)}px`;
      if (visible && !label.district) placed.push(box);
    }
  }

  dispose() {
    this.el.remove();
    this.labels = [];
  }
}

/** The width of the panel overlapping the host's left edge (CSS --city-inset-left), capped at half the host. */
export function insetLeft(host: HTMLElement): number {
  const v = parseFloat(getComputedStyle(host).getPropertyValue('--city-inset-left')) || 0;
  return Math.min(host.clientWidth * 0.5, v);
}
