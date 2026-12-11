// A trip: an EXPLAIN ANALYZE plan acted out on the city.
//
// Where things happen: a scan happens at its table's building (a seq scan stops at every floor, an index scan takes
// the elevator). A node that combines rows (a join, sort, aggregate, hash) is a depot on the street corner where its
// inputs meet. The query leaves from a dock at the edge of town and the result comes back to it. Rows ride from each
// node to its parent along the streets, in crates: one per half decade of rows, never one per row.
//
// When: the order and the overlaps are Postgres's (Plan Yard's reading of the plan, ./analyze). Show time is not real
// time: each phase between two real moments gets at least MIN_PHASE seconds so short ones stay visible, and msAt(t)
// maps the show clock back to real milliseconds.
//
// Pure: no DOM, no renderer. tripState(trip, t) says what is where at show time t, so a style only draws a state,
// and the player can scrub.

import type { Building, CityLayout, Point } from '../layout/types';
import { formatCount } from '../layout/scale';
import { analyze, makeWarp } from './analyze';
import type { Analyzed } from './analyze';

export type ScanKind = 'seq' | 'index' | 'indexOnly' | 'bitmap' | 'bitmapIndex';

export interface TripNode {
  /** The node's path in the plan tree ("0.1.0"). */
  id: string;
  type: string;
  /** Short name for tags: "Seq Scan", "Hash Join". */
  label: string;
  parent: string | null;
  /** Where it happens: its building's centre for a scan, a street corner for a depot. */
  point: Point;
  building: string | null;
  scan: ScanKind | null;
  relation: string | null;
  index: string | null;
  rows: number;
  plannedRows: number;
  loops: number;
  plannedLoops: number;
  /** Rows read and thrown away by a filter (a seq scan's wasted floors). */
  removed: number;
  /** An index-only scan's visits to the table, for rows the visibility map couldn't vouch for (null: not one). */
  heapFetches: number | null;
  /** Share of the execution time spent in this node itself. */
  share: number;
  blocking: boolean;
  /** The row estimate is 10x off or worse (`origin`: the first such node from the bottom). */
  bad: boolean;
  origin: boolean;
  factor: number;
  under: boolean;
  /** Show seconds while it hands rows up. */
  window: [number, number];
  /** For a blocking node: while its input arrives (it holds everything until then). */
  fill: [number, number] | null;
}

export interface Leg {
  from: string;
  /** Parent node id, or 'dock' for the result. */
  to: string;
  path: Point[];
  length: number;
  /** Crates leave from t0 to t1; each takes `travel` seconds. */
  t0: number;
  t1: number;
  travel: number;
  rows: number;
  plannedRows: number;
  crates: number;
  plannedCrates: number;
  /** The leg is inside one building (a bitmap index handing its bitmap to the heap scan): nothing to draw. */
  inside: boolean;
}

export interface Caption {
  t: number;
  node: string | null;
  text: string;
  tone: 'info' | 'miss' | 'done';
}

export interface Trip {
  title: string;
  nodes: TripNode[];
  legs: Leg[];
  /** Request slips: the plan asking its children for rows, before any rows move (legs travelled backwards). */
  requests: { leg: number; t0: number; travel: number }[];
  dock: Point;
  /** Show seconds, end to end. */
  duration: number;
  /** Show second when execution starts (the clock reads 0 ms until then). */
  start: number;
  executionMs: number;
  planningMs: number;
  captions: Caption[];
  /** The misestimate worth naming, if any. */
  headline: { node: string; rows: number; plannedRows: number; factor: number; relation: string | null } | null;
  /** Tables the plan names that the city doesn't have (another database, a temp table). */
  missing: string[];
  msAt(t: number): number;
}

export const TRIP_DEFAULTS = {
  dispatch: 1.2, // the query's drive from the dock to the top node
  slipGap: 0.3, // between request slips
  minPhase: 0.6, // show seconds for the shortest phase
  realScale: 13, // show seconds the whole run would get if every phase were long
  speed: 26, // world units per show second
  tail: 1.5,
};

/** Crates for a row count: one per half decade (~2 per log10 step), never one per row. */
export const crateCount = (rows: number) => (rows <= 0 ? 0 : Math.max(1, Math.ceil(2 * Math.log10(rows + 1))));

const SCANS: Record<string, ScanKind> = {
  'Seq Scan': 'seq',
  'Parallel Seq Scan': 'seq',
  'Index Scan': 'index',
  'Index Only Scan': 'indexOnly',
  'Bitmap Heap Scan': 'bitmap',
  'Bitmap Index Scan': 'bitmapIndex',
};

const r3 = (x: number) => Math.round(x * 1000) / 1000;

// ---------------------------------------------------------------------------------------------------------
// Streets as a graph, for routing crates
//
// Every cell boundary is a street (lines at odd multiples of half a pitch); the ones roads use are drawn as streets
// in every style, so a route prefers them. Nodes sit every half pitch along the lines, so a building's centre (an
// even multiple) is one straight hop from the four streets around its block.

export class Streets {
  private readonly h: number;
  private readonly a0: number;
  private readonly b0: number;
  private readonly na: number;
  private readonly nb: number;
  private drawn = new Set<string>();

  constructor(layout: CityLayout) {
    const h = (this.h = layout.pitch / 2);
    const { minX, maxX, minZ, maxZ } = layout.bounds;
    this.a0 = Math.round(minX / h);
    this.b0 = Math.round(minZ / h);
    this.na = Math.round(maxX / h) - this.a0;
    this.nb = Math.round(maxZ / h) - this.b0;
    for (const st of layout.streets) {
      const [a1, b1, a2, b2] = [st.a.x, st.a.z, st.b.x, st.b.z].map((v) => Math.round(v / h));
      for (let a = Math.min(a1, a2); a < Math.max(a1, a2); a++) this.drawn.add(`${a},${b1}>${a + 1},${b1}`);
      for (let b = Math.min(b1, b2); b < Math.max(b1, b2); b++) this.drawn.add(`${a1},${b}>${a1},${b + 1}`);
    }
  }

  private odd = (k: number) => Math.abs(k % 2) === 1;
  private id = (a: number, b: number) => (a - this.a0) * (this.nb + 1) + (b - this.b0);
  private inside = (a: number, b: number) => a >= this.a0 && a <= this.a0 + this.na && b >= this.b0 && b <= this.b0 + this.nb;
  private pt = (a: number, b: number): Point => ({ x: a * this.h, z: b * this.h });

  /** The street node nearest p. */
  corner(p: Point): Point {
    let best = this.pt(this.a0, this.b0);
    let bd = Infinity;
    const ca = Math.round(p.x / this.h);
    const cb = Math.round(p.z / this.h);
    for (let a = ca - 2; a <= ca + 2; a++) {
      for (let b = cb - 2; b <= cb + 2; b++) {
        if (!this.inside(a, b) || !(this.odd(a) || this.odd(b))) continue;
        const q = this.pt(a, b);
        const d = (q.x - p.x) ** 2 + (q.z - p.z) ** 2;
        if (d < bd - 1e-9) {
          bd = d;
          best = q;
        }
      }
    }
    return best;
  }

  /** Ways onto the streets from p: to the line on either side of it, both ways, at a right angle where p allows. */
  private ramps(p: Point): { a: number; b: number; hop: Point[] }[] {
    const clampA = (a: number) => Math.min(this.a0 + this.na, Math.max(this.a0, a));
    const clampB = (b: number) => Math.min(this.b0 + this.nb, Math.max(this.b0, b));
    const fa = p.x / this.h;
    const fb = p.z / this.h;
    const near = (f: number) => {
      const lo = Math.floor(f);
      const odd = this.odd(lo) ? lo : lo - 1;
      return Math.abs(f - Math.round(f)) < 1e-6 && this.odd(Math.round(f)) ? [Math.round(f)] : [odd, odd + 2];
    };
    const out: { a: number; b: number; hop: Point[] }[] = [];
    for (const a of near(fa).map(clampA)) {
      const b = clampB(Math.round(fb));
      out.push({ a, b, hop: [p, { x: p.x, z: b * this.h }, this.pt(a, b)] });
    }
    for (const b of near(fb).map(clampB)) {
      const a = clampA(Math.round(fa));
      out.push({ a, b, hop: [p, { x: a * this.h, z: p.z }, this.pt(a, b)] });
    }
    return out.filter((r) => this.odd(r.a) || this.odd(r.b));
  }

  /** Street path from p to r: onto the streets, the shortest way along them (drawn ones preferred), and off again. */
  between(p: Point, r: Point): Point[] {
    const n = (this.na + 1) * (this.nb + 1);
    const dist = new Float64Array(n).fill(Infinity);
    const prev = new Int32Array(n).fill(-1);
    const from = new Map<number, Point[]>();
    const heap = new MinHeap();
    for (const ramp of this.ramps(p)) {
      const k = this.id(ramp.a, ramp.b);
      const d = pathLength(ramp.hop);
      if (d < dist[k]) {
        dist[k] = d;
        from.set(k, ramp.hop);
        heap.push(d, k);
      }
    }
    const ends = new Map<number, { hop: Point[]; d: number }>();
    for (const ramp of this.ramps(r)) {
      const k = this.id(ramp.a, ramp.b);
      const hop = [...ramp.hop].reverse();
      const d = pathLength(hop);
      if (!ends.has(k) || ends.get(k)!.d > d) ends.set(k, { hop, d });
    }
    let best = -1;
    let bestD = Infinity;
    const W = this.nb + 1;
    while (heap.size) {
      const [d, u] = heap.pop();
      if (d > dist[u]) continue;
      if (d >= bestD) break;
      const end = ends.get(u);
      if (end && d + end.d < bestD) {
        bestD = d + end.d;
        best = u;
      }
      const a = Math.floor(u / W) + this.a0;
      const b = (u % W) + this.b0;
      // Along a street line only: x varies on a z-line (b odd), z varies on an x-line (a odd).
      const steps: [number, number][] = [];
      if (this.odd(b)) steps.push([a - 1, b], [a + 1, b]);
      if (this.odd(a)) steps.push([a, b - 1], [a, b + 1]);
      for (const [a2, b2] of steps) {
        if (!this.inside(a2, b2)) continue;
        const key = a2 > a || b2 > b ? `${a},${b}>${a2},${b2}` : `${a2},${b2}>${a},${b}`;
        const w = this.h * (this.drawn.has(key) ? 1 : 1.6);
        const v = this.id(a2, b2);
        if (d + w < dist[v] - 1e-9) {
          dist[v] = d + w;
          prev[v] = u;
          heap.push(dist[v], v);
        }
      }
    }
    if (best < 0) return [p, { x: p.x, z: r.z }, r];
    const mid: Point[] = [];
    let u = best;
    for (; prev[u] >= 0; u = prev[u]) mid.push(this.pt(Math.floor(u / W) + this.a0, (u % W) + this.b0));
    mid.reverse();
    return [...from.get(u)!, ...mid, ...ends.get(best)!.hop];
  }
}

class MinHeap {
  private d: number[] = [];
  private v: number[] = [];
  get size() {
    return this.d.length;
  }
  push(d: number, v: number) {
    let i = this.d.length;
    this.d.push(d);
    this.v.push(v);
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (this.d[p] <= d) break;
      this.d[i] = this.d[p];
      this.v[i] = this.v[p];
      i = p;
    }
    this.d[i] = d;
    this.v[i] = v;
  }
  pop(): [number, number] {
    const top: [number, number] = [this.d[0], this.v[0]];
    const d = this.d.pop()!;
    const v = this.v.pop()!;
    if (this.d.length) {
      let i = 0;
      for (;;) {
        const l = 2 * i + 1;
        if (l >= this.d.length) break;
        const c = l + 1 < this.d.length && this.d[l + 1] < this.d[l] ? l + 1 : l;
        if (this.d[c] >= d) break;
        this.d[i] = this.d[c];
        this.v[i] = this.v[c];
        i = c;
      }
      this.d[i] = d;
      this.v[i] = v;
    }
    return top;
  }
}

/** Drop repeated points and points in the middle of straight runs. */
export function tidy(points: Point[]): Point[] {
  const out: Point[] = [];
  for (const p of points) {
    const last = out[out.length - 1];
    if (last && Math.abs(last.x - p.x) < 1e-6 && Math.abs(last.z - p.z) < 1e-6) continue;
    out.push(p);
  }
  for (let i = out.length - 2; i > 0; i--) {
    const [a, b, c] = [out[i - 1], out[i], out[i + 1]];
    const cross = (b.x - a.x) * (c.z - b.z) - (b.z - a.z) * (c.x - b.x);
    if (Math.abs(cross) < 1e-6) out.splice(i, 1);
  }
  return out;
}

export const pathLength = (p: Point[]) => p.reduce((s, q, i) => (i ? s + Math.hypot(q.x - p[i - 1].x, q.z - p[i - 1].z) : 0), 0);

// ---------------------------------------------------------------------------------------------------------

function nodeLabel(o: Analyzed): string {
  const n = o.n;
  if (o.type === 'Aggregate' && n.Strategy) return `${n.Strategy === 'Plain' ? '' : `${n.Strategy} `}Aggregate`.trim();
  if (n['Join Type'] && n['Join Type'] !== 'Inner' && /Join|Loop/.test(o.type)) return `${o.type} (${n['Join Type']})`;
  return o.type;
}

function describe(node: TripNode, o: Analyzed): string {
  const rows = formatCount(node.rows);
  const rel = node.relation ?? 'a table';
  switch (node.scan) {
    case 'seq': {
      const read = node.rows + node.removed;
      return node.removed > 0
        ? `Seq Scan on ${rel}: stops at every floor, reads ${formatCount(read)} rows to keep ${rows}.`
        : `Seq Scan on ${rel}: stops at every floor, ${rows} rows.`;
    }
    case 'index':
    case 'indexOnly': {
      const how = node.scan === 'indexOnly' ? 'index only, never the floors themselves' : 'elevator straight to the rows';
      const trips = node.loops > 1 ? `, ${formatCount(node.loops)} trips` : '';
      return `${node.type} on ${rel} (${node.index}): ${how}, ${rows} rows${trips}.`;
    }
    case 'bitmap':
      return `Bitmap Heap Scan on ${rel}: the index marks the floors, then ${rows} rows are fetched in floor order.`;
    case 'bitmapIndex':
      return `Bitmap Index Scan (${node.index}): marks ${rows} rows in the index.`;
  }
  switch (o.type) {
    case 'Hash':
      return `Hash: a lookup table of ${rows} rows, built before anything leaves.`;
    case 'Hash Join':
    case 'Merge Join':
      return `${node.label}: two routes meet, ${rows} rows leave matched.`;
    case 'Nested Loop': {
      const inner = o.kids[1];
      return inner
        ? `Nested Loop: one trip to the inner side for each outer row, ${formatCount(inner.loops)} trips, ${rows} rows.`
        : `Nested Loop: ${rows} rows.`;
    }
    case 'Sort':
    case 'Incremental Sort':
      return `${o.type}: all ${formatCount(o.kids.reduce((s, k) => s + k.aTot, 0))} rows stacked before the first one leaves.`;
    case 'Aggregate':
      return `${node.label}: ${formatCount(o.kids.reduce((s, k) => s + k.aTot, 0))} rows counted into ${rows}.`;
    case 'Limit':
      return `Limit: the first ${rows} rows, then stop.`;
    case 'Memoize':
      return `Memoize: remembers answers, so repeat trips (${formatCount(node.loops)}) skip the drive.`;
    case 'Materialize':
      return `Materialize: keeps a copy of ${rows} rows for the trips that come back for them.`;
    default:
      return `${node.label}: ${rows} rows.`;
  }
}

/** Where queries leave from and come back to: off the far (north) edge of town (the player bar sits on the near one). */
export function dockPoint(layout: CityLayout, streets: Streets): Point {
  const { bounds, pitch } = layout;
  const dockStreet = streets.corner({ x: (bounds.minX + bounds.maxX) / 2, z: bounds.minZ });
  return { x: dockStreet.x, z: Math.min(dockStreet.z, bounds.minZ) - pitch * 0.45 };
}

export interface TripOptions extends Partial<typeof TRIP_DEFAULTS> {
  title?: string;
}

/** Act a plan out on a city. Throws with a plain message if the input isn't an EXPLAIN ANALYZE plan. */
export function buildTrip(planJson: unknown, layout: CityLayout, options: TripOptions = {}): Trip {
  const O = { ...TRIP_DEFAULTS, ...options };
  const { nodes: an, T, planningMs } = analyze(planJson);
  const streets = new Streets(layout);

  // --- Where: buildings for scans, street corners for depots, the dock for the result.
  const byName = new Map<string, Building[]>();
  for (const b of layout.buildings) byName.set(b.name, [...(byName.get(b.name) ?? []), b]);
  const missing = new Set<string>();
  const buildingFor = (o: Analyzed): Building | null => {
    const rel = o.n['Relation Name'];
    if (!rel) return null;
    const all = byName.get(rel) ?? [];
    const b = all.find((x) => x.schema === o.n.Schema) ?? all.find((x) => x.schema === 'public') ?? all[0] ?? null;
    if (!b) missing.add(o.n.Schema ? `${o.n.Schema}.${rel}` : rel);
    return b;
  };
  const dock = dockPoint(layout, streets);
  const corner = (p: Point): Point => streets.corner(p);

  const point = new Map<Analyzed, Point>();
  const building = new Map<Analyzed, Building | null>();
  // Bitmap index scans happen inside the building of the heap scan above them.
  const heapAbove = (o: Analyzed): Analyzed | null => {
    for (let p = o.par; p; p = p.par) if (p.type === 'Bitmap Heap Scan') return p;
    return null;
  };
  for (let i = an.length - 1; i >= 0; i--) {
    const o = an[i];
    const own = buildingFor(o);
    if (own) {
      building.set(o, own);
      point.set(o, own.center);
      continue;
    }
    if (o.type === 'Bitmap Index Scan') {
      const heap = heapAbove(o);
      const hb = heap ? buildingFor(heap) : null;
      if (hb) {
        building.set(o, hb);
        point.set(o, hb.center);
        continue;
      }
    }
    building.set(o, null);
    const ins = o.kids.map((k) => point.get(k)!).filter(Boolean);
    if (ins.length === 0) point.set(o, dock);
    else {
      const c = { x: ins.reduce((s, p) => s + p.x, 0) / ins.length, z: ins.reduce((s, p) => s + p.z, 0) / ins.length };
      point.set(o, corner(c));
    }
  }

  // --- Legs: each node to its parent (the root to the dock), along the streets.
  const route = (a: Point, b: Point): Point[] => {
    return tidy(streets.between(a, b));
  };
  const legOf = new Map<Analyzed, Leg>();
  const legs: Leg[] = [];
  for (const o of an) {
    const from = point.get(o)!;
    const to = o.par ? point.get(o.par)! : dock;
    const inside = !!o.par && building.get(o) !== null && building.get(o) === building.get(o.par);
    const path = inside ? [from, to] : route(from, to);
    const length = pathLength(path);
    const leg: Leg = {
      from: o.path,
      to: o.par ? o.par.path : 'dock',
      path,
      length,
      t0: 0,
      t1: 0,
      travel: inside || length < 1e-6 ? 0.25 : Math.min(2.2, Math.max(0.5, length / O.speed)),
      rows: o.aTot,
      plannedRows: r3(o.pTot),
      crates: crateCount(o.aTot),
      plannedCrates: crateCount(o.pTot),
      inside: inside || length < 1e-6,
    };
    legOf.set(o, leg);
    legs.push(leg);
  }

  // --- When. First the query drives out and the plan asks its children for rows, depth first.
  const rootLeg = legOf.get(an[0])!;
  const requests: Trip['requests'] = [];
  let t = O.dispatch;
  let lastArrival = t;
  // Big plans send their slips closer together: asking never takes more than ~2.4 s of show.
  const gap = Math.min(O.slipGap, 2.4 / Math.max(1, an.length - 1));
  for (const o of an.slice(1)) {
    const leg = legOf.get(o)!;
    requests.push({ leg: legs.indexOf(leg), t0: r3(t), travel: leg.travel });
    lastArrival = Math.max(lastArrival, t + leg.travel);
    t += gap;
  }
  const start = r3(lastArrival + 0.3);
  const warp = makeWarp(an, T, start, O.minPhase, O.realScale);
  const S = warp.toShow;

  // Ride windows bottom-up, with crates' travel counted: a blocking node starts once its input's last crate has
  // arrived; a streaming one once its first input crate has, and it runs until its last one has.
  const ride = new Map<Analyzed, [number, number]>();
  for (let i = an.length - 1; i >= 0; i--) {
    const o = an[i];
    let t0 = S(o.span[0]);
    const kr = o.kids.map((k) => [ride.get(k)!, legOf.get(k)!.travel] as const);
    if (kr.length) {
      t0 = Math.max(t0, o.blocking ? Math.max(...kr.map(([r, tr]) => r[1] + tr)) : Math.min(...kr.map(([r, tr]) => r[0] + tr)));
    }
    let t1 = Math.max(S(o.span[1]), t0 + O.minPhase);
    if (kr.length && !o.blocking) t1 = Math.max(t1, ...kr.map(([r, tr]) => r[1] + tr));
    ride.set(o, [r3(t0), r3(t1)]);
  }
  for (const o of an) {
    const [t0, t1] = ride.get(o)!;
    const leg = legOf.get(o)!;
    leg.t0 = t0;
    leg.t1 = t1;
  }
  const end = r3(ride.get(an[0])![1] + rootLeg.travel);

  // --- Nodes, with the facts a tag or caption needs.
  const nodes: TripNode[] = an.map((o) => {
    const b = building.get(o) ?? null;
    const kids = o.kids.map((k) => [ride.get(k)!, legOf.get(k)!.travel] as const);
    return {
      id: o.path,
      type: o.type,
      label: nodeLabel(o),
      parent: o.par ? o.par.path : null,
      point: point.get(o)!,
      building: b ? b.id : null,
      scan: SCANS[o.type] ?? null,
      relation: o.n['Relation Name'] ?? null,
      index: o.n['Index Name'] ?? null,
      rows: o.aTot,
      plannedRows: r3(o.pTot),
      loops: o.loops,
      plannedLoops: r3(o.pLoops),
      removed: ((o.n['Rows Removed by Filter'] || 0) + (o.n['Rows Removed by Index Recheck'] || 0)) * o.loops,
      heapFetches: typeof o.n['Heap Fetches'] === 'number' ? o.n['Heap Fetches'] : null,
      share: r3(o.share),
      blocking: o.blocking,
      bad: o.bad,
      origin: o.origin,
      factor: r3(o.factor),
      under: o.under,
      window: ride.get(o)!,
      fill:
        o.blocking && kids.length
          ? [r3(Math.min(...kids.map(([r, tr]) => r[0] + tr))), r3(Math.max(...kids.map(([r, tr]) => r[1] + tr)))]
          : null,
    };
  });

  // --- Captions: what happens, in the order it starts.
  const captions: Caption[] = [];
  const root = nodes[0];
  captions.push({ t: 0, node: null, tone: 'info', text: `The query leaves the dock for ${root.label}${planningMs ? ` (planned in ${planningMs.toFixed(1)} ms)` : ''}.` });
  captions.push({ t: O.dispatch, node: null, tone: 'info', text: 'Each step asks the ones below it for rows.' });
  for (let i = an.length - 1; i >= 0; i--) {
    const o = an[i];
    const node = nodes[i];
    const at = node.fill ? node.fill[0] : node.window[0];
    captions.push({ t: r3(at), node: node.id, tone: 'info', text: describe(node, o) });
    if (o.origin) {
      captions.push({
        t: r3(at + 0.01),
        node: node.id,
        tone: 'miss',
        text: `The planner expected ${formatCount(node.plannedRows)} rows here and got ${formatCount(node.rows)}: ${Math.round(node.factor)}x ${node.under ? 'more' : 'fewer'}. Every step above planned for the wrong number.`,
      });
    }
  }
  captions.push({
    t: r3(ride.get(an[0])![1]),
    node: null,
    tone: 'done',
    text: `Back at the dock: ${formatCount(root.rows)} rows in ${T.toFixed(1)} ms.`,
  });
  captions.sort((a, b) => a.t - b.t);

  const origin = an.find((o) => o.origin);
  return {
    title: options.title ?? root.label,
    nodes,
    legs,
    requests,
    dock,
    duration: r3(end + O.tail),
    start,
    executionMs: T,
    planningMs,
    captions,
    headline: origin
      ? { node: origin.path, rows: origin.aTot, plannedRows: origin.pTot, factor: origin.factor, relation: origin.n['Relation Name'] ?? null }
      : null,
    missing: [...missing],
    msAt: (s: number) => (s <= start ? 0 : Math.min(T, warp.toMs(s))),
  };
}

// ---------------------------------------------------------------------------------------------------------
// The state at a moment

export interface Vehicle {
  x: number;
  z: number;
  /** Direction of travel, radians in the x-z plane (atan2(dz, dx)). */
  heading: number;
  leg: number;
  kind: 'rows' | 'request';
  /** The rows it carries come from a node whose estimate was 10x off. */
  miss: boolean;
}

export interface NodeState {
  id: string;
  /** Working now: reading floors, holding, or handing rows up. */
  active: boolean;
  /** 0..1 through its work. */
  progress: number;
  /** A blocking node's stack, 0..1 of its input in. */
  fill: number;
  done: boolean;
}

export interface TripState {
  t: number;
  ms: number;
  vehicles: Vehicle[];
  nodes: NodeState[];
  caption: Caption | null;
}

export function along(path: Point[], f: number): { x: number; z: number; heading: number } {
  if (path.length === 1) return { ...path[0], heading: 0 };
  const total = pathLength(path);
  let d = Math.min(1, Math.max(0, f)) * total;
  for (let i = 1; i < path.length; i++) {
    const a = path[i - 1];
    const b = path[i];
    const L = Math.hypot(b.x - a.x, b.z - a.z);
    if (d <= L || i === path.length - 1) {
      const k = L > 0 ? Math.min(1, d / L) : 1;
      return { x: a.x + (b.x - a.x) * k, z: a.z + (b.z - a.z) * k, heading: Math.atan2(b.z - a.z, b.x - a.x) };
    }
    d -= L;
  }
  const last = path[path.length - 1];
  return { ...last, heading: 0 };
}

export function tripState(trip: Trip, t: number): TripState {
  const vehicles: Vehicle[] = [];
  const nodeById = new Map(trip.nodes.map((n) => [n.id, n]));
  // Request slips: backwards along each leg, parent to child.
  for (const r of trip.requests) {
    const leg = trip.legs[r.leg];
    if (leg.inside || t < r.t0 || t > r.t0 + r.travel) continue;
    const p = along([...leg.path].reverse(), (t - r.t0) / r.travel);
    vehicles.push({ ...p, leg: r.leg, kind: 'request', miss: false });
  }
  // The query's own drive out to the top node.
  const rootLeg = trip.legs[0];
  if (t <= trip.requests[0]?.t0 || (trip.requests.length === 0 && t < trip.start)) {
    const f = Math.min(1, t / Math.max(0.01, trip.requests[0]?.t0 ?? trip.start));
    const p = along([...rootLeg.path].reverse(), f);
    vehicles.push({ ...p, leg: 0, kind: 'request', miss: false });
  }
  // Crates: departing evenly over each leg's window.
  trip.legs.forEach((leg, i) => {
    if (leg.inside || leg.crates === 0 || t < leg.t0 || t > leg.t1 + leg.travel) return;
    const miss = nodeById.get(leg.from)?.bad ?? false;
    for (let k = 0; k < leg.crates; k++) {
      const depart = leg.t0 + (leg.crates > 1 ? (k / (leg.crates - 1)) * (leg.t1 - leg.t0) : 0);
      const f = (t - depart) / leg.travel;
      if (f < 0 || f > 1) continue;
      vehicles.push({ ...along(leg.path, f), leg: i, kind: 'rows', miss });
    }
  });

  const nodes: NodeState[] = trip.nodes.map((n) => {
    const from = n.fill ? n.fill[0] : n.window[0] - (n.scan ? 0.4 : 0);
    const to = n.window[1];
    const progress = Math.min(1, Math.max(0, (t - from) / Math.max(0.01, to - from)));
    const fill = n.fill ? Math.min(1, Math.max(0, (t - n.fill[0]) / Math.max(0.01, n.fill[1] - n.fill[0]))) : 0;
    return { id: n.id, active: t >= from && t <= to, progress, fill, done: t > to };
  });

  let caption: Caption | null = null;
  for (const c of trip.captions) if (c.t <= t) caption = c;
  return { t, ms: trip.msAt(t), vehicles, nodes, caption };
}

// ---------------------------------------------------------------------------------------------------------
// Comparing two runs of a query (before and after a fix)

export interface TripWork {
  ms: number;
  /** Rows the scans read from tables, kept or thrown away: the floors visited. */
  read: number;
  /** Rows the query returned. */
  rows: number;
  /** The planner's worst row guess, as a factor (1 = right). */
  worstGuess: number;
}

export function tripWork(trip: Trip): TripWork {
  let read = 0;
  let worstGuess = 1;
  for (const n of trip.nodes) {
    if (n.scan && n.scan !== 'bitmapIndex') read += n.rows + n.removed;
    if (n.loops > 0) worstGuess = Math.max(worstGuess, n.factor);
  }
  return { ms: trip.executionMs, read, rows: trip.nodes[0]?.rows ?? 0, worstGuess };
}

/** One line comparing a run with the one before it: time, rows read, and the planner's guess if that changed. */
export function compareWork(before: TripWork, after: TripWork, labels: [string, string]): string {
  const ms = (x: number) => `${x < 10 ? x.toFixed(1) : Math.round(x)} ms`;
  const parts = [`${labels[0]}: ${ms(before.ms)}, ${formatCount(before.read)} rows read.`, `${labels[1]}: ${ms(after.ms)}, ${formatCount(after.read)} rows read.`];
  const r = before.ms / Math.max(after.ms, 0.001);
  const times = (x: number) => (x >= 10 ? String(Math.round(x)) : x.toFixed(1));
  if (r >= 1.5) parts.push(`${times(r)}× faster.`);
  else if (r <= 1 / 1.5) parts.push(`${times(1 / r)}× slower.`);
  else parts.push('About the same time.');
  const g = (x: number) => (x < 1.5 ? 'about right' : `${Math.round(x)}× off`);
  if (Math.max(before.worstGuess, after.worstGuess) >= 10 && g(before.worstGuess) !== g(after.worstGuess)) {
    parts.push(`The planner's worst guess: ${g(before.worstGuess)}, now ${g(after.worstGuess)}.`);
  }
  return parts.join(' ');
}
