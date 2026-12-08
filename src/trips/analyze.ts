// Reading an EXPLAIN (ANALYZE, FORMAT JSON) plan: real and planned rows, loops, time, where a misestimate starts,
// and when each node hands rows to its parent. Ported from Plan Yard (src/choreograph.js, analyze), unchanged in
// what it computes; typed here. Pure: no DOM, no city.

/** One node of a JSON plan, as Postgres writes it. Only the fields Rowtown reads are typed. */
export interface PlanNode {
  'Node Type': string;
  'Relation Name'?: string;
  Schema?: string;
  Alias?: string;
  'Index Name'?: string;
  Strategy?: string;
  'Join Type'?: string;
  'Parent Relationship'?: string;
  'Plan Rows'?: number;
  'Actual Rows'?: number;
  'Actual Loops'?: number;
  'Actual Startup Time'?: number;
  'Actual Total Time'?: number;
  'Rows Removed by Filter'?: number;
  'Rows Removed by Index Recheck'?: number;
  'Rows Removed by Join Filter'?: number;
  Plans?: PlanNode[];
  [k: string]: unknown;
}

export interface PlanDocument {
  Plan: PlanNode;
  'Planning Time'?: number;
  'Execution Time'?: number;
  [k: string]: unknown;
}

export interface Analyzed {
  /** Depth-first, outer side first: the order Postgres first asks its nodes for rows. */
  i: number;
  n: PlanNode;
  par: Analyzed | null;
  kids: Analyzed[];
  /** "0", "0.1", "0.1.0": where it sits in the tree. */
  path: string;
  idx: number;
  type: string;
  loops: number;
  /** Rows per loop, and in total over all loops; planned likewise. */
  aRows: number;
  aTot: number;
  pRows: number;
  pTot: number;
  /** Loops the planner expected (an inner side of a nested loop runs once per outer row). */
  pLoops: number;
  /** Time including children, and its own, in ms over all loops; share = own time / execution time. */
  incl: number;
  excl: number;
  share: number;
  blocking: boolean;
  /** How far off the row estimate was (>= 1), which way, and whether that's bad (10x) and where it starts. */
  factor: number;
  under: boolean;
  bad: boolean;
  origin: boolean;
  /** Real ms when this node hands rows to its parent. */
  span: [number, number];
}

const BLOCKING = new Set(['Sort', 'Hash', 'Incremental Sort', 'Materialize']);

/** Blocking nodes take all their input before handing anything up. A Sorted (group) aggregate streams instead. */
export const isBlocking = (n: PlanNode) =>
  BLOCKING.has(n['Node Type']) || (n['Node Type'] === 'Aggregate' && n.Strategy !== 'Sorted');

/** The plan document, whatever a client wrapped it in: [ { Plan } ], { Plan }, a "QUERY PLAN" row, or a string. */
export function planDocument(input: unknown, depth = 0): PlanDocument {
  if (depth > 4) throw new Error('No "Plan" found: paste the whole EXPLAIN (ANALYZE, FORMAT JSON) output.');
  if (typeof input === 'string') {
    let parsed: unknown;
    try {
      parsed = JSON.parse(input);
    } catch {
      throw new Error('That is not JSON. Use EXPLAIN (ANALYZE, FORMAT JSON) and paste its output as it came back.');
    }
    return planDocument(parsed, depth + 1);
  }
  if (Array.isArray(input) && input.length > 0) return planDocument(input[0], depth + 1);
  if (input && typeof input === 'object') {
    const o = input as Record<string, unknown>;
    if (o.Plan && typeof o.Plan === 'object') return o as PlanDocument;
    if ('QUERY PLAN' in o) return planDocument(o['QUERY PLAN'], depth + 1);
  }
  throw new Error('No "Plan" found: paste the whole EXPLAIN (ANALYZE, FORMAT JSON) output.');
}

export function analyze(input: unknown): { nodes: Analyzed[]; T: number; planningMs: number } {
  const top = planDocument(input);
  const root = top.Plan;
  if (!root['Node Type']) throw new Error('No "Plan" found: paste the whole EXPLAIN (ANALYZE, FORMAT JSON) output.');
  if (root['Actual Loops'] == null) throw new Error('This plan has no actual numbers: use EXPLAIN ANALYZE, not plain EXPLAIN.');

  const nodes: Analyzed[] = [];
  const walk = (n: PlanNode, par: Analyzed | null, path: string, idx: number): Analyzed => {
    const loops = n['Actual Loops'] || 0;
    const aRows = n['Actual Rows'] || 0;
    const pRows = Math.max(n['Plan Rows'] || 0, 0);
    const pLoops =
      !par ? 1 : par.type === 'Nested Loop' && idx === 1 ? par.pLoops * Math.max(par.kids[0].pRows, 1) : par.pLoops;
    const o: Analyzed = {
      i: nodes.length,
      n,
      par,
      kids: [],
      path,
      idx,
      type: n['Node Type'],
      loops,
      aRows,
      aTot: aRows * loops,
      pRows,
      pTot: pRows * pLoops,
      pLoops,
      incl: (n['Actual Total Time'] || 0) * loops,
      excl: 0,
      share: 0,
      blocking: isBlocking(n),
      factor: 1,
      under: false,
      bad: false,
      origin: false,
      span: [0, 0],
    };
    nodes.push(o);
    (n.Plans || []).forEach((c, i) => o.kids.push(walk(c, o, `${path}.${i}`, i)));
    return o;
  };
  walk(root, null, '0', 0);

  const T = Math.max(top['Execution Time'] || root['Actual Total Time'] || 0, 0.001);
  for (const o of nodes) {
    o.excl = Math.max(0, o.incl - o.kids.reduce((s, k) => s + k.incl, 0));
    o.share = Math.min(1, o.excl / T);
    // Per trip, as the planner states it: an inner lookup that returns its 1 planned row per trip is a good guess,
    // even when it makes 100x the planned trips (that error belongs to its outer side).
    const a = Math.max(o.aRows, 1);
    const p = Math.max(o.pRows, 1);
    o.factor = a >= p ? a / p : p / a;
    o.under = a > p;
    o.bad = o.factor >= 10 && o.loops > 0;
  }
  const isDesc = (k: Analyzed, o: Analyzed) => {
    for (let p = k.par; p; p = p.par) if (p === o) return true;
    return false;
  };
  for (const o of nodes) o.origin = o.bad && !nodes.some((k) => k !== o && k.bad && isDesc(k, o));

  // Real emit span (ms): when each node hands rows to its parent.
  for (const o of nodes) {
    const n = o.n;
    const s = n['Actual Startup Time'] || 0;
    const e = n['Actual Total Time'] || 0;
    const p = o.par;
    if (o.type === 'Hash') o.span = [e, e]; // the lookup table is handed over whole, once it is full
    else if (!p) o.span = [s, e];
    else if (o.loops > 1) o.span = [p.span[0], p.span[1]]; // inner side of a loop: works across the parent's run
    else if (p.blocking) o.span = [s, Math.min(e, p.n['Actual Startup Time'] ?? e)];
    else o.span = [Math.max(s, p.span[0]), p.span[1]];
    if (o.span[1] < o.span[0]) o.span[1] = o.span[0];
  }
  // A blocking node never emits before its input ends, whatever rounding in the timings says. Bottom-up.
  for (let i = nodes.length - 1; i >= 0; i--) {
    const o = nodes[i];
    if (!o.blocking || !o.kids.length) continue;
    const inEnd = Math.max(...o.kids.map((k) => k.span[1]));
    if (o.span[0] < inEnd) o.span = [inEnd, Math.max(o.span[1], inEnd)];
  }
  // ...and a node never emits before the nodes it reads from start emitting.
  for (let i = nodes.length - 1; i >= 0; i--) {
    const o = nodes[i];
    if (!o.kids.length) continue;
    const inStart = Math.min(...o.kids.map((k) => k.span[0]));
    if (o.span[0] < inStart) o.span = [inStart, Math.max(o.span[1], inStart)];
  }
  return { nodes, T, planningMs: top['Planning Time'] || 0 };
}

/** Real ms <-> show seconds: every phase between two real moments gets at least `minPhase` seconds. */
export function makeWarp(nodes: Analyzed[], T: number, t0: number, minPhase: number, realScale: number) {
  const pts = [...new Set([0, T, ...nodes.flatMap((o) => o.span)])].filter((x) => x >= 0 && x <= T).sort((a, b) => a - b);
  const W: [number, number][] = [[pts[0], t0]];
  for (let i = 1; i < pts.length; i++) W.push([pts[i], W[i - 1][1] + Math.max(minPhase, ((pts[i] - pts[i - 1]) / T) * realScale)]);
  const lerp = (x: number, from: 0 | 1, to: 0 | 1) => {
    if (x <= W[0][from]) return W[0][to];
    for (let i = 1; i < W.length; i++) {
      if (x <= W[i][from]) {
        const a = W[i - 1];
        const b = W[i];
        return a[to] + (b[from] > a[from] ? (x - a[from]) / (b[from] - a[from]) : 1) * (b[to] - a[to]);
      }
    }
    return W[W.length - 1][to];
  };
  return { toShow: (ms: number) => lerp(ms, 0, 1), toMs: (t: number) => lerp(t, 1, 0) };
}
