// Plan: the database as an architect's site plan, drawn from above in SVG.
//
// The same city as papercraft, read the way a plan is read: footprints in poché, darker the taller, each casting a
// shadow to the south-east as long as the building is tall; streets as white bands between washed blocks; dirt roads
// dashed in brown with a cone where they meet the street. Flat, still and quick: it draws a few hundred tables in a
// few milliseconds, and it is the style to read a big schema in.
//
// No three.js: the style interface asks only for pick, highlight, swatches and dispose.

import type { Building, CityLayout, Point, Road } from '../../layout/types';
import { healthMarks } from '../../layout/health';
import { LabelLayer, insetLeft, insets } from '../shared/labels';
import type { Project } from '../shared/labels';
import type { CameraSnapshot, CityView, PrintRequest, PrintScene, StyleOptions, TrafficScene, TripScene } from '../style';
import type { Traffic, TrafficState } from '../../traffic/traffic';
import { trafficTags } from '../../traffic/traffic';
import { C } from './palette';
import type { Trip, TripState } from '../../trips/trip';
import { tripTags } from '../../trips/tags';

const NS = 'http://www.w3.org/2000/svg';


/** Shadow length per unit of height, and its direction (sun from the north-west). */
const SHADOW = { k: 0.5, dx: 0.8, dz: 0.6 };

/** Draw the city in this style. Loaded only when the style is shown (index.ts: Style.load). */
export function mount(host: HTMLElement, layout: CityLayout, options: StyleOptions): CityView {
  return new PlanView(host, layout, options);
}

function mix(a: string, b: string, t: number): string {
  const p = (h: string) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
  const [x, y] = [p(a), p(b)];
  return `rgb(${x.map((v, i) => Math.round(v + (y[i] - v) * t)).join(' ')})`;
}

function svg<K extends keyof SVGElementTagNameMap>(tag: K, attrs: Record<string, string | number> = {}, parent?: Element) {
  const e = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, String(v));
  parent?.append(e);
  return e;
}

class PlanView implements CityView {
  private root: SVGSVGElement;
  private world: SVGGElement;
  private routes: SVGGElement;
  private labels: LabelLayer;
  private buildingEls = new Map<string, SVGGElement>();
  /** World to screen: X = ox + x * s, Y = oy + z * s (CSS pixels in the host). */
  private s = 1;
  private ox = 0;
  private oy = 0;
  private fitScale = 1;
  private moved = false;
  private resizeObserver: ResizeObserver;
  private frame = 0;
  private abort = new AbortController();

  constructor(
    private host: HTMLElement,
    private layout: CityLayout,
    options: StyleOptions, // the viewpoint, and new buildings to fade in: nothing else moves on its own here
  ) {
    this.root = svg('svg', { class: 'city-canvas plan-canvas', role: 'img', 'aria-label': `Site plan of ${layout.database}` });
    this.root.style.background = C.ground;
    host.append(this.root);
    this.world = svg('g', {}, this.root);
    this.labels = new LabelLayer(host, 'plan', options.reducedMotion);

    this.drawDefs();
    this.drawGround();
    this.drawStreets();
    this.routes = svg('g', { class: 'routes' }, this.world); // under the buildings, over the streets
    this.drawBuildings();
    this.drawLabels();
    // A time-lapse's new tables: their footprints are inked in (app.css: .building.rising), the rest stand.
    for (const id of options.rising ?? []) this.buildingEls.get(id)?.classList.add('rising');

    this.fit();
    const cam = options.viewpoint;
    if (cam?.style === 'plan' && typeof cam.s === 'number' && typeof cam.ox === 'number' && typeof cam.oy === 'number') {
      [this.s, this.ox, this.oy] = [cam.s, cam.ox, cam.oy];
      this.moved = true;
      this.apply();
    }
    this.listen();
    // Signs now, not a frame later: a redraw of the same city must not show it without them for a frame.
    this.labels.place(this.project);
    this.resizeObserver = new ResizeObserver(() => {
      if (!this.moved) this.fit();
      else this.apply();
    });
    this.resizeObserver.observe(host);
  }

  // -------------------------------------------------------------------------------------------------------
  // Drawing

  private drawDefs() {
    const defs = svg('defs', {}, this.root);
    const hatch = svg('pattern', { id: 'plan-hatch-red', width: 0.3, height: 0.3, patternUnits: 'userSpaceOnUse', patternTransform: 'rotate(45)' }, defs);
    svg('rect', { width: 0.3, height: 0.3, fill: '#f6e3df' }, hatch);
    svg('rect', { width: 0.13, height: 0.3, fill: C.red }, hatch);
  }

  private drawGround() {
    const { pitch, blockSize, buildings } = this.layout;
    const g = svg('g', { class: 'ground' }, this.world);
    for (const d of this.layout.districts) {
      const fill = C.districts[d.index % C.districts.length];
      for (const c of d.cells) {
        // A hair of overlap so neighbouring cells don't show a seam.
        svg('rect', { x: (c.i - 0.5) * pitch - 0.02, y: (c.j - 0.5) * pitch - 0.02, width: pitch + 0.04, height: pitch + 0.04, fill }, g);
      }
    }
    for (const b of buildings) {
      const s = blockSize * 0.92;
      svg('rect', { x: b.center.x - s / 2, y: b.center.z - s / 2, width: s, height: s, fill: C.lot }, g);
    }
  }

  private drawStreets() {
    const g = svg('g', { class: 'streets', 'stroke-linecap': 'square' }, this.world);
    const widthFor = (load: number) => Math.min(2.6, 1.4 + 0.4 * (load - 1));
    for (const s of this.layout.streets) {
      svg('line', { x1: s.a.x, y1: s.a.z, x2: s.b.x, y2: s.b.z, stroke: C.street, 'stroke-width': widthFor(s.load) }, g);
    }
    for (const s of this.layout.streets) {
      if (s.load < 2) continue;
      svg('line', { x1: s.a.x, y1: s.a.z, x2: s.b.x, y2: s.b.z, stroke: C.dash, 'stroke-width': 0.1, 'stroke-dasharray': '0.6 0.5', 'stroke-linecap': 'butt' }, g);
    }
    for (const road of this.layout.roads) {
      for (const d of [road.start, road.end]) {
        if (d.paved) {
          svg('line', { x1: d.from.x, y1: d.from.z, x2: d.to.x, y2: d.to.z, stroke: C.street, 'stroke-width': 0.7 }, g);
        } else {
          svg('line', { x1: d.from.x, y1: d.from.z, x2: d.to.x, y2: d.to.z, stroke: C.dirt, 'stroke-width': 0.5, 'stroke-dasharray': '0.45 0.3', 'stroke-linecap': 'butt' }, g);
        }
      }
      if (!road.indexed) this.drawCone(road.start.to, road.start.from, g);
    }
  }

  /** A cone where a dirt road meets the street: an orange triangle pointing up the track. */
  private drawCone(at: Point, from: Point, parent: Element) {
    const ux = Math.sign(at.x - from.x);
    const uz = Math.sign(at.z - from.z);
    const cx = at.x - ux * 0.4 + uz * 0.75;
    const cz = at.z - uz * 0.4 + ux * 0.75;
    const r = 0.38;
    svg('polygon', { points: `${cx},${cz - r} ${cx + r * 0.87},${cz + r * 0.5} ${cx - r * 0.87},${cz + r * 0.5}`, fill: C.cone, stroke: C.ink, 'stroke-width': 0.05 }, parent);
  }

  private drawBuildings() {
    const { buildings } = this.layout;
    const maxH = Math.max(...buildings.map((b) => b.height));
    const shadows = svg('g', { class: 'shadows' }, this.world);
    const blocks = svg('g', { class: 'buildings' }, this.world);
    const ink = { stroke: C.ink, 'stroke-width': 1, 'vector-effect': 'non-scaling-stroke' };
    for (const b of buildings) {
      const x0 = b.center.x - b.width / 2;
      const x1 = b.center.x + b.width / 2;
      const z0 = b.center.z - b.depth / 2;
      const z1 = b.center.z + b.depth / 2;
      const L = b.height * SHADOW.k;
      const dx = SHADOW.dx * L;
      const dz = SHADOW.dz * L;
      svg('polygon', { points: `${x0},${z0} ${x1},${z0} ${x1 + dx},${z0 + dz} ${x1 + dx},${z1 + dz} ${x0 + dx},${z1 + dz} ${x0},${z1}`, fill: C.shadow }, shadows);

      const g = svg('g', { class: 'building' }, blocks);
      this.buildingEls.set(b.id, g);
      if (b.rls) {
        const m = 0.7;
        svg('rect', { x: x0 - m, y: z0 - m, width: b.width + 2 * m, height: b.depth + 2 * m, fill: 'none', ...ink, 'stroke-dasharray': '4 3' }, g);
      }
      svg('rect', { x: x0, y: z0, width: b.width, height: b.depth, fill: mix(C.low, C.high, b.height / maxH), ...ink }, g);
      // Indexes: small squares along the north edge, inside. An unused one is grey and struck through, first in line.
      const marks = healthMarks(b);
      const n = Math.min(6, b.elevators);
      const q = 0.42;
      for (let k = 0; k < n; k++) {
        const x = x0 + 0.25 + k * (q + 0.18);
        const y = z0 + 0.25;
        const idle = k < marks.idleElevators;
        svg('rect', { x, y, width: q, height: q, fill: idle ? C.idle : C.index, ...ink }, g);
        if (idle) svg('path', { d: `M${x},${y + q} L${x + q},${y}`, ...ink, fill: 'none' }, g);
      }
      if (n < b.elevators) {
        const t = svg('text', { x: x0 + 0.3 + n * (q + 0.18), y: z0 + 0.62, 'font-size': 0.45, fill: '#fff', 'font-weight': 700 }, g);
        t.textContent = `+${b.elevators - n}`;
      }
      // Extended statistics: green flags just outside the north-east corner, one each (up to three).
      b.statistics.slice(0, 3).forEach((_, k) => {
        const fx = x1 + 0.35 + k * 0.75;
        const fz = z0 - 0.2;
        svg('path', { d: `M${fx},${fz + 0.9} V${fz - 0.5}`, ...ink, fill: 'none' }, g);
        svg('polygon', { points: `${fx},${fz - 0.5} ${fx + 0.65},${fz - 0.25} ${fx},${fz}`, fill: C.flag, ...ink }, g);
      });
      // Trigger: a red hatched band along the south (front) edge.
      if (b.triggers > 0) svg('rect', { x: x0, y: z1 - 0.38, width: b.width, height: 0.38, fill: 'url(#plan-hatch-red)', ...ink }, g);
      // TOAST: an opening to the basement, a square with a cross, beside the lot's west side.
      if (b.toastBytes > 0) {
        const hx = x0 - 1.3;
        const hz = z0 + 0.2;
        svg('rect', { x: hx, y: hz, width: 0.9, height: 0.9, fill: '#fff', ...ink }, g);
        svg('path', { d: `M${hx},${hz} l0.9,0.9 M${hx + 0.9},${hz} l-0.9,0.9`, ...ink, fill: 'none' }, g);
      }
      // No primary key: a boarded-up doorway inside the south (front) edge, west end, clear of the driveways and above
      // a trigger's band.
      if (marks.boarded) {
        const w = 0.8;
        const h = 0.6;
        const dx = x0 + 0.3;
        const dz = z1 - (b.triggers > 0 ? 0.48 : 0.1) - h;
        svg('rect', { x: dx, y: dz, width: w, height: h, fill: C.doorway, ...ink }, g);
        for (const [a, c] of [[dz + 0.1, dz + h - 0.1], [dz + h - 0.1, dz + 0.1]]) {
          svg('line', { x1: dx + 0.04, y1: a, x2: dx + w - 0.04, y2: c, stroke: C.board, 'stroke-width': 0.16, 'stroke-linecap': 'butt' }, g);
        }
      }
      // Dead rows: a heap of bags in the yard by the east wall.
      if (marks.deadRows) {
        const hx = x1 + 0.65;
        const hz = b.center.z + b.depth * 0.15;
        const bags: [number, number][] = [[0, 0], [0.42, 0.3], [-0.05, 0.55], [0.45, -0.32], [-0.1, -0.45], [0.05, 0.98], [0.5, 0.78]];
        for (const [dx, dz] of bags.slice(0, marks.deadRows === 'major' ? 7 : 3)) {
          svg('circle', { cx: hx + dx * 0.9, cy: hz + dz * 0.9, r: 0.26, fill: C.bag, ...ink }, g);
        }
      }
      // Never analyzed: a question mark on a board in front, south-east (nobody has counted its rows).
      if (marks.unsurveyed) {
        const sx = b.center.x + b.width * 0.32;
        const sz = z1 + 0.9;
        svg('circle', { cx: sx, cy: sz, r: 0.5, fill: '#fff', ...ink }, g);
        const t = svg('text', { x: sx, y: sz + 0.25, 'font-size': 0.75, 'font-weight': 700, 'text-anchor': 'middle', fill: C.red }, g);
        t.textContent = '?';
      }
      // A self-reference: a ring road at the lot's south-west corner.
      if (b.selfReferences > 0) {
        svg('circle', { cx: x0 - 1.1, cy: z1 + 1.1, r: 0.7, fill: 'none', stroke: C.street, 'stroke-width': 0.4 }, g);
        svg('circle', { cx: x0 - 1.1, cy: z1 + 1.1, r: 0.7, fill: 'none', stroke: C.dash, 'stroke-width': 0.06 }, g);
      }
    }
  }

  private drawLabels() {
    const { pitch } = this.layout;
    // One schema is no news, as in the legend: its name would only crowd the signs.
    for (const d of this.layout.districts.length > 1 ? this.layout.districts : []) {
      const first = [...d.cells].sort((a, b) => a.j - b.j || a.i - b.i)[0];
      this.labels.district(d.schema, { x: (first.i - 0.5) * pitch + 0.5, y: 0, z: (first.j - 0.5) * pitch + 0.5 });
    }
    for (const b of this.layout.buildings) this.labels.building(b, { x: b.center.x, y: 0, z: b.center.z - b.depth / 2 - 0.3 });
  }

  // -------------------------------------------------------------------------------------------------------
  // View: fit, pan, zoom

  private project: Project = (a) => ({ x: this.ox + a.x * this.s, y: this.oy + a.z * this.s });

  /** Fit the whole town into the area the page leaves free. */
  private fit() {
    const w = this.host.clientWidth;
    const h = this.host.clientHeight;
    if (w === 0 || h === 0) return;
    const { left: inset, top: above, bottom } = insets(this.host);
    this.inset = inset;
    // North of town leaves room for a trip's dock (trips/trip.ts puts it there).
    const { bounds: b, pitch } = this.layout;
    const bounds = { ...b, minZ: b.minZ - pitch * 0.7 };
    const bw = bounds.maxX - bounds.minX;
    const bh = bounds.maxZ - bounds.minZ;
    const top = above + 40; // room for the northmost signs
    this.s = Math.min(((w - inset) * 0.9) / bw, ((h - top - bottom) * 0.9) / bh);
    this.fitScale = this.s;
    this.ox = inset + (w - inset) / 2 - ((bounds.minX + bounds.maxX) / 2) * this.s;
    this.oy = top + (h - top - bottom) / 2 - ((bounds.minZ + bounds.maxZ) / 2) * this.s;
    this.apply();
  }

  /** The panel inset the view was last framed for. */
  private inset = 0;

  reframe() {
    if (!this.moved) return this.fit();
    const inset = insetLeft(this.host);
    this.ox += (inset - this.inset) / 2;
    this.inset = inset;
    this.apply();
  }

  private apply() {
    this.world.setAttribute('transform', `matrix(${this.s} 0 0 ${this.s} ${this.ox} ${this.oy})`);
    // Labels after layout: their sizes are measured the first time.
    cancelAnimationFrame(this.frame);
    this.frame = requestAnimationFrame(() => this.labels.place(this.project));
  }

  private listen() {
    const signal = this.abort.signal;
    let drag: { x: number; y: number } | null = null;
    this.root.addEventListener(
      'pointerdown',
      (e) => {
        drag = { x: e.clientX, y: e.clientY };
        this.root.setPointerCapture(e.pointerId);
      },
      { signal },
    );
    this.root.addEventListener(
      'pointermove',
      (e) => {
        if (!drag) return;
        this.ox += e.clientX - drag.x;
        this.oy += e.clientY - drag.y;
        drag = { x: e.clientX, y: e.clientY };
        this.moved = true;
        this.apply();
      },
      { signal },
    );
    const end = () => (drag = null);
    this.root.addEventListener('pointerup', end, { signal });
    this.root.addEventListener('pointercancel', end, { signal });
    this.root.addEventListener(
      'wheel',
      (e) => {
        e.preventDefault();
        const box = this.root.getBoundingClientRect();
        const cx = e.clientX - box.left;
        const cy = e.clientY - box.top;
        const k = Math.exp(-e.deltaY * 0.0015);
        const s = Math.min(this.fitScale * 12, Math.max(this.fitScale * 0.5, this.s * k));
        // Zoom about the cursor: the world point under it stays under it.
        this.ox = cx - ((cx - this.ox) * s) / this.s;
        this.oy = cy - ((cy - this.oy) * s) / this.s;
        this.s = s;
        this.moved = true;
        this.apply();
      },
      { signal, passive: false },
    );
  }

  // -------------------------------------------------------------------------------------------------------
  // CityView

  pick(clientX: number, clientY: number): string | null {
    const box = this.root.getBoundingClientRect();
    const x = (clientX - box.left - this.ox) / this.s;
    const z = (clientY - box.top - this.oy) / this.s;
    const pad = 4 / this.s; // a few pixels of slack round small buildings
    let best: Building | null = null;
    for (const b of this.layout.buildings) {
      if (Math.abs(x - b.center.x) <= b.width / 2 + pad && Math.abs(z - b.center.z) <= b.depth / 2 + pad) best = b;
    }
    return best?.id ?? null;
  }

  highlight(buildingId: string | null) {
    this.routes.replaceChildren();
    const related = new Set<string>();
    if (buildingId) {
      related.add(buildingId);
      for (const road of this.layout.roads) {
        if (road.from !== buildingId && road.to !== buildingId) continue;
        related.add(road.from).add(road.to);
        this.drawRoute(road);
      }
    }
    for (const [id, g] of this.buildingEls) {
      g.classList.toggle('dim', buildingId !== null && !related.has(id));
      g.classList.toggle('focus', id === buildingId);
    }
    this.root.classList.toggle('highlighting', buildingId !== null);
    this.labels.focus(buildingId ? related : null);
    this.labels.place(this.project);
  }

  /** A road traced in highlighter along its streets. */
  private drawRoute(road: Road) {
    const pts = [road.start.from, road.start.to, ...road.path, road.end.to, road.end.from];
    svg(
      'polyline',
      {
        points: pts.map((p) => `${p.x},${p.z}`).join(' '),
        fill: 'none',
        stroke: road.indexed ? C.highlight : C.highlightDirt,
        'stroke-width': 0.55,
        'stroke-linejoin': 'round',
        'stroke-linecap': 'round',
        opacity: 0.85,
      },
      this.routes,
    );
  }

  trip(trip: Trip): TripScene {
    const byId = new Map(this.layout.buildings.map((b) => [b.id, b]));
    const g = svg('g', { class: 'trip' }, this.world); // over the buildings
    const ink = { stroke: C.ink, 'stroke-width': 1, 'vector-effect': 'non-scaling-stroke' };

    // The plan's routes, faint, for the whole trip: where rows will ride.
    const routes = svg('g', { opacity: 0.55 }, g);
    for (const leg of trip.legs) {
      if (leg.inside) continue;
      svg('polyline', {
        points: leg.path.map((p) => `${p.x},${p.z}`).join(' '),
        fill: 'none',
        stroke: C.route,
        'stroke-width': 0.32,
        'stroke-dasharray': '0.9 0.5',
        'stroke-linejoin': 'round',
      }, routes);
    }
    svg('rect', { x: trip.dock.x - 1.2, y: trip.dock.z - 0.7, width: 2.4, height: 1.4, rx: 0.2, fill: C.ink }, g);

    // Per node: a scan's overlay on its building (outline and a sweeping band), a depot's ring and its stack.
    type Mark = { outline?: SVGElement; band?: SVGRectElement; ring?: SVGCircleElement; stack?: SVGCircleElement; z0: number; depth: number; x0: number; width: number };
    const marks = trip.nodes.map((n): Mark | null => {
      if (n.scan === 'bitmapIndex') return null; // drawn by its heap scan
      const b = n.building ? byId.get(n.building) : undefined;
      if (b && n.scan) {
        const x0 = b.center.x - b.width / 2;
        const z0 = b.center.z - b.depth / 2;
        const outline = svg('rect', { x: x0 - 0.25, y: z0 - 0.25, width: b.width + 0.5, height: b.depth + 0.5, fill: 'none', stroke: C.scan, 'stroke-width': 0.35, visibility: 'hidden' }, g);
        const band = svg('rect', { x: x0, y: z0, width: b.width, height: Math.max(0.3, b.depth * 0.14), fill: C.scan, opacity: 0.85, visibility: 'hidden' }, g);
        return { outline, band, z0, depth: b.depth, x0, width: b.width };
      }
      if (n.point === trip.dock) return null;
      const ring = svg('circle', { cx: n.point.x, cy: n.point.z, r: 0.9, fill: '#fff', ...ink }, g);
      const stack = svg('circle', { cx: n.point.x, cy: n.point.z, r: 0, fill: C.crate }, g);
      return { ring, stack, z0: 0, depth: 0, x0: 0, width: 0 };
    });

    const vehicles = svg('g', {}, g);
    const pool: SVGElement[] = [];
    const vehicle = (k: number) => {
      while (pool.length <= k) {
        const v = svg('g', {}, vehicles);
        svg('rect', { x: -0.55, y: -0.34, width: 1.1, height: 0.68, rx: 0.14, ...ink }, v);
        svg('circle', { r: 0.3, fill: '#fff', ...ink }, v);
        pool.push(v);
      }
      return pool[k];
    };

    const draw = (state: TripState) => {
      state.nodes.forEach((st, i) => {
        const m = marks[i];
        const n = trip.nodes[i];
        if (!m) return;
        if (m.band && m.outline) {
          const show = st.active ? 'visible' : 'hidden';
          m.outline.setAttribute('visibility', show);
          m.band.setAttribute('visibility', show);
          const h = Number(m.band.getAttribute('height'));
          // A seq scan sweeps every floor in turn; an index scan jumps straight to a few.
          const f = n.scan === 'seq' || n.scan === 'bitmap' ? st.progress : (Math.floor(st.progress * Math.min(12, n.loops * 3 + 2)) * 0.618) % 1;
          m.band.setAttribute('y', String(m.z0 + f * (m.depth - h)));
        }
        if (m.ring && m.stack) {
          m.ring.setAttribute('stroke', st.active ? (n.bad ? C.miss : C.crate) : C.ink);
          const r = n.fill ? 0.75 * (st.done ? 1 : st.fill) : st.active ? 0.4 : 0;
          m.stack.setAttribute('r', String(r));
          m.stack.setAttribute('fill', n.bad ? C.miss : C.crate);
        }
      });
      state.vehicles.forEach((v, k) => {
        const el = vehicle(k);
        el.setAttribute('display', '');
        el.setAttribute('transform', `translate(${v.x} ${v.z}) rotate(${(v.heading * 180) / Math.PI})`);
        const [rect, dot] = [el.firstChild as SVGElement, el.lastChild as SVGElement];
        rect.setAttribute('display', v.kind === 'rows' ? '' : 'none');
        rect.setAttribute('fill', v.miss ? C.miss : C.crate);
        dot.setAttribute('display', v.kind === 'request' ? '' : 'none');
      });
      for (let k = state.vehicles.length; k < pool.length; k++) pool[k].setAttribute('display', 'none');
      this.labels.setTags(
        tripTags(trip, state).map((tag) => {
          const b = tag.building ? byId.get(tag.building) : undefined;
          return { tag, anchor: b ? { x: b.center.x, y: 0, z: b.center.z - b.depth / 2 - 0.3 } : { x: tag.at.x, y: 0, z: tag.at.z - 1.1 } };
        }),
      );
      this.labels.place(this.project);
    };

    return {
      draw,
      dispose: () => {
        g.remove();
        this.labels.setTags([]);
        this.labels.place(this.project);
      },
    };
  }

  traffic(traffic: Traffic): TrafficScene {
    const g = svg('g', { class: 'traffic' }, this.world); // over the buildings
    const byId = new Map(this.layout.buildings.map((b) => [b.id, b]));
    const ink = { stroke: C.ink, 'stroke-width': 1, 'vector-effect': 'non-scaling-stroke' };

    // Each line, faint, as wide as it is busy: where the cars will run.
    const lines = svg('g', { opacity: 0.35 }, g);
    for (const line of traffic.lines) {
      svg('polyline', {
        points: line.path.map((p) => `${p.x},${p.z}`).join(' '),
        fill: 'none',
        stroke: line.slow ? C.miss : C.route,
        'stroke-width': Math.min(0.9, 0.18 + 0.16 * Math.log10(1 + line.perSecond)),
        'stroke-linejoin': 'round',
        'stroke-linecap': 'round',
      }, lines);
    }
    svg('rect', { x: traffic.dock.x - 1.2, y: traffic.dock.z - 0.7, width: 2.4, height: 1.4, rx: 0.2, fill: C.ink }, g);

    const cars = svg('g', {}, g);
    const pool: SVGRectElement[] = [];
    const car = (k: number) => {
      while (pool.length <= k) pool.push(svg('rect', { x: -0.42, y: -0.26, width: 0.84, height: 0.52, rx: 0.12, ...ink }, cars));
      return pool[k];
    };

    this.labels.setTags(
      trafficTags(traffic, this.layout).map((tag) => {
        const b = tag.building ? byId.get(tag.building) : undefined;
        return { tag, anchor: b ? { x: b.center.x, y: 0, z: b.center.z - b.depth / 2 - 0.3 } : { x: tag.at.x, y: 0, z: tag.at.z - 1.1 } };
      }),
    );
    this.labels.place(this.project);

    const draw = (state: TrafficState) => {
      state.cars.forEach((c, k) => {
        const el = car(k);
        el.setAttribute('display', '');
        el.setAttribute('transform', `translate(${c.x} ${c.z}) rotate(${(c.heading * 180) / Math.PI})`);
        el.setAttribute('fill', c.slow ? C.miss : C.car);
      });
      for (let k = state.cars.length; k < pool.length; k++) pool[k].setAttribute('display', 'none');
    };

    return {
      draw,
      dispose: () => {
        g.remove();
        this.labels.setTags([]);
        this.labels.place(this.project);
      },
    };
  }

  async snapshot(scale: number): Promise<HTMLCanvasElement> {
    const [w, h] = [this.host.clientWidth, this.host.clientHeight];
    const copy = this.root.cloneNode(true) as SVGSVGElement;
    copy.setAttribute('xmlns', NS);
    copy.setAttribute('width', String(w));
    copy.setAttribute('height', String(h));
    copy.classList.remove('highlighting'); // drawn as a whole, nothing dimmed
    for (const e of copy.querySelectorAll('.dim')) e.classList.remove('dim');
    const url = URL.createObjectURL(new Blob([new XMLSerializer().serializeToString(copy)], { type: 'image/svg+xml' }));
    try {
      const img = new Image();
      img.src = url;
      await img.decode();
      const out = document.createElement('canvas');
      out.width = Math.round(w * scale);
      out.height = Math.round(h * scale);
      const g = out.getContext('2d')!;
      g.fillStyle = C.ground;
      g.fillRect(0, 0, out.width, out.height);
      g.drawImage(img, 0, 0, out.width, out.height);
      return out;
    } finally {
      URL.revokeObjectURL(url);
    }
  }

  /**
   * The same SVG, cropped to the frame and rasterised at the print's size: vector all the way, so a print gains every
   * pixel it asks for. Lines a screen pixel wide live are one poster unit wide in print.
   */
  async print({ frame, width, height, unit }: PrintRequest): Promise<PrintScene> {
    const copy = this.root.cloneNode(true) as SVGSVGElement;
    copy.setAttribute('xmlns', NS);
    copy.setAttribute('width', String(width));
    copy.setAttribute('height', String(height));
    copy.setAttribute('viewBox', `${frame.x} ${frame.y} ${frame.w} ${frame.h}`);
    copy.setAttribute('preserveAspectRatio', 'none');
    copy.classList.remove('highlighting');
    for (const e of copy.querySelectorAll('.dim, .focus, .rising')) e.classList.remove('dim', 'focus', 'rising');
    copy.querySelector('.routes')?.replaceChildren();
    // Hairlines: in world units now (an image has no screen to keep them a pixel on), `unit` output pixels wide.
    const k = width / frame.w; // output px per CSS px
    const perWorld = unit / (this.s * k);
    for (const e of copy.querySelectorAll('[vector-effect]')) {
      e.removeAttribute('vector-effect');
      e.setAttribute('stroke-width', String((Number(e.getAttribute('stroke-width')) || 1) * perWorld));
      const dash = e.getAttribute('stroke-dasharray');
      if (dash) e.setAttribute('stroke-dasharray', dash.split(/[\s,]+/).map((d) => Number(d) * perWorld).join(' '));
    }
    const url = URL.createObjectURL(new Blob([new XMLSerializer().serializeToString(copy)], { type: 'image/svg+xml' }));
    try {
      const img = new Image(width, height);
      img.src = url;
      await img.decode();
      const out = document.createElement('canvas');
      out.width = width;
      out.height = height;
      const g = out.getContext('2d')!;
      g.fillStyle = C.ground;
      g.fillRect(0, 0, width, height);
      g.drawImage(img, 0, 0, width, height);
      const [s, ox, oy] = [this.s, this.ox, this.oy];
      return { canvas: out, project: (a) => ({ x: ox + a.x * s, y: oy + a.z * s }), labels: this.labels.specs() };
    } finally {
      URL.revokeObjectURL(url);
    }
  }

  viewpoint(): CameraSnapshot | null {
    return this.moved ? { style: 'plan', s: this.s, ox: this.ox, oy: this.oy } : null;
  }

  districtSwatches() {
    return this.layout.districts.map((d) => ({ label: d.schema, color: C.districts[d.index % C.districts.length] }));
  }

  dispose() {
    cancelAnimationFrame(this.frame);
    this.abort.abort();
    this.resizeObserver.disconnect();
    this.root.remove();
    this.labels.dispose();
  }
}
