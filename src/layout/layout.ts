// Catalog -> city layout. Pure and deterministic: the same catalog always gives the same city.
//
// Placement: tables go on a grid of blocks, one table per block. The most referenced table is placed
// first, at the centre; each next table is the one with the most links to tables already placed, and it
// takes the free neighbouring block that is cheapest. Then a local search swaps and moves blocks while that
// lowers the total cost. The cost is road length, plus a pull toward the centre that grows with how
// referenced a table is, plus a penalty for blocks of different schemas touching.
//
// Roads: streets run between blocks. Each foreign key is routed along the streets with a shortest-path
// search that prefers streets already in use, so busy links bundle into arterials.

import type { Catalog, CatalogForeignKey, CatalogTable } from '../catalog/types';
import { floorsForRows, formatCount, widthForColumns } from './scale';
import { healthProblems } from './health';
import type {
  Bounds,
  Building,
  Cell,
  CityLayout,
  District,
  Driveway,
  HeightTick,
  Point,
  Road,
  StreetSegment,
} from './types';

export interface LayoutOptions {
  /** Size of one grid cell (block plus one street), in world units. */
  pitch?: number;
  /** Size of the buildable block inside a cell. */
  blockSize?: number;
  floorHeight?: number;
  /** Ground-floor lobby under the floors, so a one-floor table still stands up. */
  lobbyHeight?: number;
  /**
   * Where each table goes, from another layout (a time-lapse lays every moment out on the plot of the whole history,
   * so nothing moves between frames). Used only if it places every table; otherwise tables are placed as usual.
   */
  cells?: Map<string, Cell>;
  /** The ground to draw, if larger than this city's own (the whole history's). */
  bounds?: Bounds;
}

const DEFAULTS = { pitch: 12, blockSize: 8, floorHeight: 0.36, lobbyHeight: 0.5 };

const COST = {
  /** Per foreign key, per cell of Manhattan distance between the two tables. */
  link: 1,
  /** Per cell of distance from the centre, times (1 + incoming foreign keys). */
  centre: 0.12,
  /** Per touching block (8-neighbourhood) from a different schema. */
  foreignNeighbour: 0.45,
  /** Per touching block from the same schema (negative: a reward). */
  sameNeighbour: -0.25,
};

/** An unindexed foreign key on a table this small costs a scan nobody will notice. */
export const MINOR_SCAN_ROWS = 10_000;

export function tableId(t: { schema: string; name: string }): string {
  return `${t.schema}.${t.name}`;
}

interface Link {
  id: string;
  fk: CatalogForeignKey;
  from: string;
  to: string;
  indexed: boolean;
}

/** True if some plain, non-partial index starts with exactly the foreign key's columns (in any order). */
export function isForeignKeyIndexed(table: CatalogTable, columns: string[]): boolean {
  const want = new Set(columns);
  return table.indexes.some((ix) => {
    if (ix.expression || ix.partial || ix.columns.length < want.size) return false;
    const lead = ix.columns.slice(0, want.size);
    return lead.every((c) => want.has(c));
  });
}

export function layoutCity(catalog: Catalog, options: LayoutOptions = {}): CityLayout {
  const { pitch, blockSize, floorHeight, lobbyHeight } = { ...DEFAULTS, ...options };
  const streetWidth = pitch - blockSize;

  const tables = catalog.tables
    .filter((t) => t.kind === 'table' || t.kind === 'partitioned')
    .slice()
    .sort((a, b) => cmp(tableId(a), tableId(b)));
  const byId = new Map(tables.map((t) => [tableId(t), t]));

  // Resolve foreign keys to links between known tables.
  const links: Link[] = [];
  const usedIds = new Set<string>();
  for (const fk of catalog.foreignKeys) {
    const from = tableId({ schema: fk.from.schema, name: fk.from.table });
    const to = tableId({ schema: fk.to.schema, name: fk.to.table });
    const fromTable = byId.get(from);
    if (!fromTable || !byId.has(to)) continue;
    let id = `${from}:${fk.name}`;
    for (let n = 2; usedIds.has(id); n++) id = `${from}:${fk.name}#${n}`;
    usedIds.add(id);
    links.push({ id, fk, from, to, indexed: isForeignKeyIndexed(fromTable, fk.from.columns) });
  }
  links.sort((a, b) => cmp(a.id, b.id));

  const inDeg = new Map<string, number>();
  const outDeg = new Map<string, number>();
  const selfRefs = new Map<string, number>();
  const weights = new Map<string, Map<string, number>>();
  for (const id of byId.keys()) weights.set(id, new Map());
  for (const l of links) {
    if (l.from === l.to) {
      selfRefs.set(l.from, (selfRefs.get(l.from) ?? 0) + 1);
      continue;
    }
    inDeg.set(l.to, (inDeg.get(l.to) ?? 0) + 1);
    outDeg.set(l.from, (outDeg.get(l.from) ?? 0) + 1);
    const wf = weights.get(l.from)!;
    const wt = weights.get(l.to)!;
    wf.set(l.to, (wf.get(l.to) ?? 0) + 1);
    wt.set(l.from, (wt.get(l.from) ?? 0) + 1);
  }

  const pinned = options.cells;
  const cells = pinned && [...byId.keys()].every((id) => pinned.has(id))
    ? new Map([...byId.keys()].map((id) => [id, pinned.get(id)!]))
    : placeTables({
        ids: [...byId.keys()],
        schemaOf: (id) => byId.get(id)!.schema,
        rowsOf: (id) => byId.get(id)!.rows,
        inDeg: (id) => inDeg.get(id) ?? 0,
        outDeg: (id) => outDeg.get(id) ?? 0,
        weights,
      });

  // Buildings.
  const maxIn = Math.max(1, ...inDeg.values());
  const buildings: Building[] = [];
  for (const [id, t] of byId) {
    const cell = cells.get(id)!;
    const width = widthForColumns(t.columns.length, blockSize);
    const floors = floorsForRows(t.rows);
    buildings.push({
      id,
      schema: t.schema,
      name: t.name,
      cell,
      center: { x: cell.i * pitch, z: cell.j * pitch },
      width,
      depth: Math.min(blockSize * 0.7, width * 0.82 + 0.5),
      floors,
      height: lobbyHeight + floors * floorHeight,
      rows: t.rows,
      bytes: t.bytes,
      toastBytes: t.toastBytes,
      columns: t.columns.length,
      elevators: t.indexes.filter((ix) => !ix.primary).length,
      hasPrimaryKey: t.indexes.some((ix) => ix.primary),
      rls: t.rls,
      triggers: t.triggers,
      statistics: (t.statistics ?? []).map((s) => `${s.name} on ${[...s.columns, ...s.expressions].join(', ')}`),
      selfReferences: selfRefs.get(id) ?? 0,
      referencedBy: inDeg.get(id) ?? 0,
      references: outDeg.get(id) ?? 0,
      centrality: (inDeg.get(id) ?? 0) / maxIn,
      seed: hash01(id),
      problems: [],
    });
  }
  const buildingById = new Map(buildings.map((b) => [b.id, b]));

  // Roads.
  const { roads, streets } = routeRoads(links, cells, buildingById, pitch);

  for (const l of links) {
    if (l.indexed) continue;
    const from = buildingById.get(l.from)!;
    const to = buildingById.get(l.to)!;
    const cols = l.fk.from.columns.join(', ');
    from.problems.push({
      kind: 'unindexed-fk',
      severity: from.rows < MINOR_SCAN_ROWS ? 'minor' : 'major',
      cost: from.rows,
      roadId: l.from === l.to ? undefined : l.id,
      message:
        `${from.name}.${cols} has no index. Finding the ${from.name} rows that point at one row of ${to.name} ` +
        `(a join, or a delete there) reads all ${formatCount(from.rows)}.`,
    });
  }

  // The health inspector's findings, from each table's own statistics.
  for (const [id, t] of byId) buildingById.get(id)!.problems.push(...healthProblems(t, catalog.statsSince));

  // Districts.
  const bySchema = new Map<string, Cell[]>();
  for (const b of buildings) {
    const list = bySchema.get(b.schema) ?? [];
    list.push(b.cell);
    bySchema.set(b.schema, list);
  }
  const districts: District[] = [...bySchema.entries()]
    .sort((a, b) => b[1].length - a[1].length || cmp(a[0], b[0]))
    .map(([schema, cs], index) => ({ schema, cells: cs, index }));

  const own = boundsOf([...cells.values()], pitch);
  const bounds = options.bounds
    ? {
        minX: Math.min(own.minX, options.bounds.minX),
        maxX: Math.max(own.maxX, options.bounds.maxX),
        minZ: Math.min(own.minZ, options.bounds.minZ),
        maxZ: Math.max(own.maxZ, options.bounds.maxZ),
      }
    : own;
  const maxRows = Math.max(0, ...buildings.map((b) => b.rows));

  return {
    database: catalog.database,
    pitch,
    blockSize,
    streetWidth,
    floorHeight,
    lobbyHeight,
    buildings,
    roads,
    streets,
    districts,
    bounds,
    heightTicks: heightTicks(maxRows, floorHeight, lobbyHeight),
    totals: {
      tables: buildings.length,
      rows: buildings.reduce((s, b) => s + b.rows, 0),
      roads: links.filter((l) => l.from !== l.to).length,
      dirtRoads: links.filter((l) => l.from !== l.to && !l.indexed).length,
    },
    // Older catalogs lack what the health inspector reads beyond foreign keys: say so rather than give a clean bill.
    healthChecked: catalog.tables.some((t) => t.deadRows !== undefined),
  };
}

// ---------------------------------------------------------------------------------------------------------
// Placement

interface PlaceInput {
  ids: string[];
  schemaOf: (id: string) => string;
  rowsOf: (id: string) => number;
  inDeg: (id: string) => number;
  outDeg: (id: string) => number;
  weights: Map<string, Map<string, number>>;
}

const NEIGHBOURS_8: [number, number][] = [
  [-1, -1], [0, -1], [1, -1],
  [-1, 0], [1, 0],
  [-1, 1], [0, 1], [1, 1],
];

/** A cell as one number, for map keys (cells stay within +-16k of the centre). */
const key = (i: number, j: number) => (i + 16384) * 32768 + (j + 16384);

/** Up to this many tables, the local search tries every swap and every free cell; past it, only nearby ones. */
const EXHAUSTIVE = 80;
/** How far (in cells) a table looks for swaps and moves in a big schema. */
const REACH = 3;

export function placeTables(input: PlaceInput): Map<string, Cell> {
  const { ids, schemaOf, rowsOf, inDeg, outDeg, weights } = input;
  const at = new Map<string, Cell>(); // table -> cell
  const occupant = new Map<number, string>(); // cell key -> table

  const nodeCost = (id: string, c: Cell): number => {
    let cost = COST.centre * (1 + inDeg(id)) * (Math.abs(c.i) + Math.abs(c.j));
    for (const [other, w] of weights.get(id)!) {
      const oc = at.get(other);
      if (oc && other !== id) cost += COST.link * w * (Math.abs(c.i - oc.i) + Math.abs(c.j - oc.j));
    }
    const schema = schemaOf(id);
    for (const [di, dj] of NEIGHBOURS_8) {
      const other = occupant.get(key(c.i + di, c.j + dj));
      if (!other || other === id) continue;
      cost += schemaOf(other) === schema ? COST.sameNeighbour : COST.foreignNeighbour;
    }
    return cost;
  };

  const freeFrontier = (): Cell[] => {
    const seen = new Set<number>();
    const out: Cell[] = [];
    for (const c of at.values()) {
      for (const [di, dj] of NEIGHBOURS_8) {
        const k = key(c.i + di, c.j + dj);
        if (occupant.has(k) || seen.has(k)) continue;
        seen.add(k);
        out.push({ i: c.i + di, j: c.j + dj });
      }
    }
    return out.sort((a, b) => a.j - b.j || a.i - b.i);
  };

  const put = (id: string, c: Cell) => {
    at.set(id, c);
    occupant.set(key(c.i, c.j), id);
  };
  const lift = (id: string) => {
    const c = at.get(id)!;
    at.delete(id);
    occupant.delete(key(c.i, c.j));
  };

  // Greedy: most connected to what's already placed, then most referenced, then biggest.
  const remaining = new Set(ids);
  while (remaining.size > 0) {
    let best: string | null = null;
    let bestScore: number[] = [];
    for (const id of remaining) {
      let linked = 0;
      for (const [other, w] of weights.get(id)!) if (at.has(other)) linked += w;
      const score = [linked, inDeg(id), inDeg(id) + outDeg(id), rowsOf(id)];
      if (best === null || lexGreater(score, bestScore) || (lexEqual(score, bestScore) && id < best)) {
        best = id;
        bestScore = score;
      }
    }
    remaining.delete(best!);
    const candidates = at.size === 0 ? [{ i: 0, j: 0 }] : freeFrontier();
    let bestCell = candidates[0];
    let bestCost = Infinity;
    for (const c of candidates) {
      const cost = nodeCost(best!, c);
      if (cost < bestCost - 1e-9) {
        bestCost = cost;
        bestCell = c;
      }
    }
    put(best!, bestCell);
  }

  // Local search: swaps and moves while they lower the total cost. Each accepted step strictly lowers it,
  // so this ends; the pass cap keeps big schemas fast.
  const sorted = [...ids].sort(cmp);
  const exhaustive = sorted.length <= EXHAUSTIVE;
  const rank = new Map(sorted.map((id, k) => [id, k]));

  // Cells worth trying for `a` in a big schema: within REACH of where it is, and next to the tables it links to.
  const nearby = (a: string): Cell[] => {
    const ca = at.get(a)!;
    const seen = new Set<number>();
    const out: Cell[] = [];
    const visit = (i: number, j: number) => {
      const k = key(i, j);
      if (seen.has(k)) return;
      seen.add(k);
      out.push({ i, j });
    };
    for (let di = -REACH; di <= REACH; di++) for (let dj = -REACH; dj <= REACH; dj++) visit(ca.i + di, ca.j + dj);
    for (const other of weights.get(a)!.keys()) {
      const oc = at.get(other);
      if (oc && other !== a) for (const [di, dj] of NEIGHBOURS_8) visit(oc.i + di, oc.j + dj);
    }
    return out.sort((p, q) => p.j - q.j || p.i - q.i);
  };
  // Swap partners for `a`, each pair once (partners later in id order).
  const partners = (x: number): string[] => {
    if (exhaustive) return sorted.slice(x + 1);
    const a = sorted[x];
    const out: string[] = [];
    for (const c of nearby(a)) {
      const b = occupant.get(key(c.i, c.j));
      if (b && rank.get(b)! > x) out.push(b);
    }
    return out;
  };
  // Free cells `a` could move to, `a` already lifted: the whole frontier, or the nearby cells on it.
  const moves = (a: string, ca: Cell): Cell[] => {
    if (exhaustive) return freeFrontier();
    put(a, ca); // nearby() starts from a's cell
    const cells = nearby(a);
    lift(a);
    return cells.filter(
      (c) => !occupant.has(key(c.i, c.j)) && NEIGHBOURS_8.some(([di, dj]) => occupant.has(key(c.i + di, c.j + dj))),
    );
  };

  for (let pass = 0; pass < 24; pass++) {
    let improved = false;
    for (let x = 0; x < sorted.length; x++) {
      for (const b of partners(x)) {
        const a = sorted[x];
        const ca = at.get(a)!;
        const cb = at.get(b)!;
        const before = nodeCost(a, ca) + nodeCost(b, cb);
        lift(a);
        lift(b);
        put(a, cb);
        put(b, ca);
        const after = nodeCost(a, cb) + nodeCost(b, ca);
        if (after < before - 1e-9) {
          improved = true;
        } else {
          lift(a);
          lift(b);
          put(a, ca);
          put(b, cb);
        }
      }
    }
    for (const a of sorted) {
      const ca = at.get(a)!;
      const before = nodeCost(a, ca);
      lift(a);
      let bestCell = ca;
      let bestCost = before;
      for (const c of moves(a, ca)) {
        if (c.i === ca.i && c.j === ca.j) continue;
        const cost = nodeCost(a, c);
        if (cost < bestCost - 1e-9) {
          bestCost = cost;
          bestCell = c;
        }
      }
      put(a, bestCell);
      if (bestCell !== ca) improved = true;
    }
    if (!improved) break;
  }

  // Re-centre on the middle of the occupied area.
  const cs = [...at.values()];
  const mi = Math.round((Math.min(...cs.map((c) => c.i)) + Math.max(...cs.map((c) => c.i))) / 2);
  const mj = Math.round((Math.min(...cs.map((c) => c.j)) + Math.max(...cs.map((c) => c.j))) / 2);
  const out = new Map<string, Cell>();
  for (const [id, c] of at) out.set(id, { i: c.i - mi, j: c.j - mj });
  return out;
}

// ---------------------------------------------------------------------------------------------------------
// Routing
//
// Routing works on a lattice in half-cell units. Cell (i, j) has its centre at (2i, 2j); streets run along
// odd x (north-south) and odd z (east-west). Moving along x is allowed only on odd z, and along z only on odd x.

type Side = 'e' | 'w' | 's' | 'n';
const SIDES: [Side, number, number][] = [
  ['e', 1, 0],
  ['w', -1, 0],
  ['s', 0, 1],
  ['n', 0, -1],
];

interface LatticePoint {
  x: number;
  z: number;
}

function routeRoads(
  links: Link[],
  cells: Map<string, Cell>,
  buildings: Map<string, Building>,
  pitch: number,
): { roads: Road[]; streets: StreetSegment[] } {
  const all = [...cells.values()];
  const minX = 2 * Math.min(...all.map((c) => c.i)) - 1;
  const maxX = 2 * Math.max(...all.map((c) => c.i)) + 1;
  const minZ = 2 * Math.min(...all.map((c) => c.j)) - 1;
  const maxZ = 2 * Math.max(...all.map((c) => c.j)) + 1;
  const half = pitch / 2;

  const load = new Map<string, { a: LatticePoint; axis: 'x' | 'z'; roadIds: string[] }>();
  const segKey = (a: LatticePoint, axis: 'x' | 'z') => `${a.x},${a.z},${axis}`;

  interface Routed {
    link: Link;
    points: LatticePoint[];
    startSide: Side;
    endSide: Side;
  }
  const routed: Routed[] = [];

  for (const link of links) {
    if (link.from === link.to) continue;
    const a = cells.get(link.from)!;
    const b = cells.get(link.to)!;
    const result = shortestStreetPath(a, b, { minX, maxX, minZ, maxZ }, (p, axis) =>
      load.has(segKey(p, axis)),
    );
    for (let k = 1; k < result.points.length; k++) {
      const p = result.points[k - 1];
      const q = result.points[k];
      const axis: 'x' | 'z' = p.z === q.z ? 'x' : 'z';
      const lo = axis === 'x' ? { x: Math.min(p.x, q.x), z: p.z } : { x: p.x, z: Math.min(p.z, q.z) };
      const k2 = segKey(lo, axis);
      const entry = load.get(k2) ?? { a: lo, axis, roadIds: [] };
      entry.roadIds.push(link.id);
      load.set(k2, entry);
    }
    routed.push({ link, points: result.points, startSide: result.startSide, endSide: result.endSide });
  }

  // Driveways: spread several driveways on one facade side so they don't overlap.
  const sideUse = new Map<string, string[]>(); // building:side -> road ids, in order
  const addSide = (building: string, side: Side, roadId: string) => {
    const k = `${building}:${side}`;
    const list = sideUse.get(k) ?? [];
    list.push(roadId);
    sideUse.set(k, list);
  };
  for (const r of routed) {
    addSide(r.link.from, r.startSide, r.link.id);
    addSide(r.link.to, r.endSide, r.link.id);
  }

  const driveway = (buildingId: string, side: Side, roadId: string, paved: boolean): Driveway => {
    const b = buildings.get(buildingId)!;
    const [, dx, dz] = SIDES.find((s) => s[0] === side)!;
    const users = sideUse.get(`${buildingId}:${side}`)!;
    const n = users.length;
    const k = users.indexOf(roadId);
    const facade = dx !== 0 ? b.depth : b.width;
    const spacing = Math.min(1.3, facade / (n + 1));
    const offset = (k - (n - 1) / 2) * spacing;
    const ox = dx !== 0 ? 0 : offset;
    const oz = dx !== 0 ? offset : 0;
    return {
      from: {
        x: b.center.x + dx * (b.width / 2) + ox,
        z: b.center.z + dz * (b.depth / 2) + oz,
      },
      to: { x: b.center.x + dx * half + ox, z: b.center.z + dz * half + oz },
      paved,
    };
  };

  const roads: Road[] = routed.map(({ link, points, startSide, endSide }) => {
    const start = driveway(link.from, startSide, link.id, link.indexed);
    const end = driveway(link.to, endSide, link.id, true);
    const street = simplify(points).map((p) => ({ x: p.x * half, z: p.z * half }));
    return {
      id: link.id,
      fkName: link.fk.name,
      from: link.from,
      to: link.to,
      fromColumns: link.fk.from.columns,
      toColumns: link.fk.to.columns,
      indexed: link.indexed,
      path: simplify([start.to, ...street, end.to]),
      start,
      end,
    };
  });

  const streets: StreetSegment[] = [...load.values()]
    .sort((p, q) => p.a.z - q.a.z || p.a.x - q.a.x || cmp(p.axis, q.axis))
    .map(({ a, axis, roadIds }) => ({
      a: { x: a.x * half, z: a.z * half },
      b: axis === 'x' ? { x: (a.x + 1) * half, z: a.z * half } : { x: a.x * half, z: (a.z + 1) * half },
      axis,
      load: roadIds.length,
      roadIds,
    }));

  return { roads, streets };
}

interface PathResult {
  points: LatticePoint[];
  startSide: Side;
  endSide: Side;
}

/**
 * Dijkstra from the four street points beside cell `a` to any of the four beside cell `b`.
 * Streets already in use cost less, and turns cost extra, so roads bundle and run straight.
 */
function shortestStreetPath(
  a: Cell,
  b: Cell,
  box: { minX: number; maxX: number; minZ: number; maxZ: number },
  used: (p: LatticePoint, axis: 'x' | 'z') => boolean,
): PathResult {
  const W = box.maxX - box.minX + 1;
  const H = box.maxZ - box.minZ + 1;
  // State: point plus the axis we arrived on (0 none, 1 x, 2 z).
  const idx = (x: number, z: number, d: number) => ((z - box.minZ) * W + (x - box.minX)) * 3 + d;
  const dist = new Float64Array(W * H * 3).fill(Infinity);
  const prev = new Int32Array(W * H * 3).fill(-1);
  const heap = new MinHeap();

  const startSides = new Map<number, Side>();
  for (const [side, dx, dz] of SIDES) {
    const x = 2 * a.i + dx;
    const z = 2 * a.j + dz;
    const s = idx(x, z, 0);
    dist[s] = 0;
    startSides.set(s, side);
    heap.push(0, s);
  }
  const targets = new Map<string, Side>();
  for (const [side, dx, dz] of SIDES) targets.set(`${2 * b.i + dx},${2 * b.j + dz}`, side);

  const decode = (s: number) => {
    const d = s % 3;
    const cell = (s - d) / 3;
    return { x: (cell % W) + box.minX, z: Math.floor(cell / W) + box.minZ, d };
  };

  let found = -1;
  while (heap.size > 0) {
    const [cost, s] = heap.pop();
    if (cost > dist[s]) continue;
    const { x, z, d } = decode(s);
    if (targets.has(`${x},${z}`)) {
      found = s;
      break;
    }
    const moves: [number, number, 1 | 2][] = [];
    if (z % 2 !== 0) moves.push([1, 0, 1], [-1, 0, 1]);
    if (x % 2 !== 0) moves.push([0, 1, 2], [0, -1, 2]);
    for (const [dx, dz, axis] of moves) {
      const nx = x + dx;
      const nz = z + dz;
      if (nx < box.minX || nx > box.maxX || nz < box.minZ || nz > box.maxZ) continue;
      const lo = axis === 1 ? { x: Math.min(x, nx), z } : { x, z: Math.min(z, nz) };
      let step = used(lo, axis === 1 ? 'x' : 'z') ? 0.7 : 1;
      if (d !== 0 && d !== axis) step += 0.5;
      const t = idx(nx, nz, axis);
      if (cost + step < dist[t] - 1e-9) {
        dist[t] = cost + step;
        prev[t] = s;
        heap.push(dist[t], t);
      }
    }
  }
  if (found < 0) throw new Error(`no street path from ${a.i},${a.j} to ${b.i},${b.j}`);

  const points: LatticePoint[] = [];
  let s = found;
  let first = found;
  while (s >= 0) {
    const { x, z } = decode(s);
    points.push({ x, z });
    first = s;
    s = prev[s];
  }
  points.reverse();
  const end = points[points.length - 1];
  return {
    points,
    startSide: startSides.get(first)!,
    endSide: targets.get(`${end.x},${end.z}`)!,
  };
}

class MinHeap {
  private keys: number[] = [];
  private vals: number[] = [];
  get size() {
    return this.keys.length;
  }
  push(k: number, v: number) {
    const { keys, vals } = this;
    keys.push(k);
    vals.push(v);
    let i = keys.length - 1;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (keys[p] < k || (keys[p] === k && vals[p] <= v)) break;
      keys[i] = keys[p];
      vals[i] = vals[p];
      i = p;
    }
    keys[i] = k;
    vals[i] = v;
  }
  pop(): [number, number] {
    const { keys, vals } = this;
    const top: [number, number] = [keys[0], vals[0]];
    const k = keys.pop()!;
    const v = vals.pop()!;
    if (keys.length > 0) {
      let i = 0;
      const n = keys.length;
      for (;;) {
        const l = 2 * i + 1;
        if (l >= n) break;
        const r = l + 1;
        const c = r < n && (keys[r] < keys[l] || (keys[r] === keys[l] && vals[r] < vals[l])) ? r : l;
        if (keys[c] > k || (keys[c] === k && vals[c] >= v)) break;
        keys[i] = keys[c];
        vals[i] = vals[c];
        i = c;
      }
      keys[i] = k;
      vals[i] = v;
    }
    return top;
  }
}

// ---------------------------------------------------------------------------------------------------------
// Helpers

/** Drops repeated and collinear middle points. */
function simplify<T extends Point | LatticePoint>(points: T[]): T[] {
  const out: T[] = [];
  for (const p of points) {
    const last = out[out.length - 1];
    if (last && last.x === p.x && last.z === p.z) continue;
    if (out.length >= 2) {
      const a = out[out.length - 2];
      const b = last;
      const collinear = (a.x === b.x && b.x === p.x) || (a.z === b.z && b.z === p.z);
      if (collinear) out.pop();
    }
    out.push(p);
  }
  return out;
}

function boundsOf(cells: Cell[], pitch: number): Bounds {
  return {
    minX: (Math.min(...cells.map((c) => c.i)) - 0.5) * pitch,
    maxX: (Math.max(...cells.map((c) => c.i)) + 0.5) * pitch,
    minZ: (Math.min(...cells.map((c) => c.j)) - 0.5) * pitch,
    maxZ: (Math.max(...cells.map((c) => c.j)) + 0.5) * pitch,
  };
}

function heightTicks(maxRows: number, floorHeight: number, lobbyHeight: number): HeightTick[] {
  const ticks: HeightTick[] = [];
  for (let rows = 10; ; rows *= 10) {
    ticks.push({ rows, label: formatCount(rows), height: lobbyHeight + floorsForRows(rows) * floorHeight });
    if (rows >= maxRows) break;
  }
  return ticks;
}

function hash01(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0) / 0xffffffff;
}

function cmp(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function lexGreater(a: number[], b: number[]): boolean {
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return a[i] > b[i];
  return false;
}

function lexEqual(a: number[], b: number[]): boolean {
  return a.every((v, i) => v === b[i]);
}
