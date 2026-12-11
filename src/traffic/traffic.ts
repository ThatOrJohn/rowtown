// Traffic: pg_stat_statements acted out as cars on the city's streets.
//
// Each statement is a line, like a bus route: from the dock at the edge of town (where the application's
// connections come in) to each table it touches, in the order it names them. Cars leave the dock as often as the
// statement runs (on a log scale: a statement run a thousand times a second can't be a thousand cars), and drive as
// fast as it runs: a slow statement crawls, and one slow enough to notice is drawn in the warning colour. The busiest
// buildings carry a tag with their share of the database's time.
//
// Pure: trafficState(traffic, t) says where every car is at show time t, so a style only draws a state.

import { formatCount } from '../layout/scale';
import type { Building, CityLayout, Point } from '../layout/types';
import type { TripTag } from '../trips/tags';
import { Streets, along, dockPoint, pathLength, tidy } from '../trips/trip';
import type { Rates, StatementRate } from './snapshot';
import { tablesIn } from './tables';

/** A statement is slow (its cars in the warning colour) from this mean time: a lot for an application's query. */
export const SLOW_MS = 25;
const MAX_LINES = 40;
const MAX_CARS = 360;
const SPEED = 15; // world units per show second, for a statement that takes no time at all

export interface Line {
  id: string;
  query: string;
  /** A few words: the verb and the tables. */
  label: string;
  perSecond: number;
  meanMs: number;
  rowsPerCall: number;
  buildings: string[];
  path: Point[];
  length: number;
  /** Show seconds between two cars, and how long one takes end to end. */
  every: number;
  travel: number;
  /** Where in its interval the first car leaves (0..1), so lines don't leave in step. */
  phase: number;
  /** Sideways offset of its cars from the street's centre line, so lines sharing a street don't overlap. */
  lane: number;
  slow: boolean;
}

export interface BuildingLoad {
  id: string;
  /** Calls a second touching it, and milliseconds a second spent in statements that touch it. */
  perSecond: number;
  msPerSecond: number;
  /** Of the time spent on everything drawn, the share in statements touching it. */
  share: number;
  slow: boolean;
}

export interface Traffic {
  lines: Line[];
  dock: Point;
  /** Busiest first. */
  loads: BuildingLoad[];
  perSecond: number;
  msPerSecond: number;
  /** Statements that touch no table in this city (another schema, a function), and their calls a second. */
  elsewhere: { statements: number; perSecond: number };
  /** Statements drawn, of those that touch the city (the quietest are left out past MAX_LINES). */
  drawn: number;
  touching: number;
  seconds: number;
  between: boolean;
}

export interface Car {
  x: number;
  z: number;
  heading: number;
  line: number;
  slow: boolean;
}

export interface TrafficState {
  t: number;
  cars: Car[];
}

/** Find the buildings a statement names: schema-qualified exactly, else public first, else the only one by that name. */
export function buildingsFor(query: string, layout: CityLayout): string[] {
  const byName = new Map<string, Building[]>();
  for (const b of layout.buildings) byName.set(b.name.toLowerCase(), [...(byName.get(b.name.toLowerCase()) ?? []), b]);
  const ids: string[] = [];
  for (const r of tablesIn(query)) {
    const all = byName.get(r.name.toLowerCase()) ?? [];
    const b = r.schema
      ? all.find((x) => x.schema.toLowerCase() === r.schema!.toLowerCase())
      : (all.find((x) => x.schema === 'public') ?? (all.length === 1 ? all[0] : undefined));
    if (b && !ids.includes(b.id)) ids.push(b.id);
  }
  return ids;
}

/** A statement in a few words: "SELECT orders, customers". */
export function lineLabel(query: string, buildings: string[]): string {
  const verb = /^\s*(?:with\b[\s\S]*?\)\s*)?(select|insert|update|delete|merge|values|table)\b/i.exec(query)?.[1]?.toUpperCase() ?? 'SQL';
  const names = buildings.map((id) => id.split('.').slice(1).join('.'));
  return `${verb} ${names.slice(0, 3).join(', ')}${names.length > 3 ? ` +${names.length - 3}` : ''}`;
}

const hash01 = (s: string) => {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return ((h >>> 0) % 10007) / 10007;
};

export function buildTraffic(rates: Rates, layout: CityLayout): Traffic {
  const streets = new Streets(layout);
  const dock = dockPoint(layout, streets);
  const byId = new Map(layout.buildings.map((b) => [b.id, b]));

  const touching: { s: StatementRate; buildings: string[] }[] = [];
  const elsewhere = { statements: 0, perSecond: 0 };
  for (const s of rates.statements) {
    const buildings = buildingsFor(s.query, layout);
    if (buildings.length) touching.push({ s, buildings });
    else {
      elsewhere.statements++;
      elsewhere.perSecond += s.perSecond;
    }
  }

  // Loads: every statement that touches the city counts, drawn or not.
  const loads = new Map<string, BuildingLoad>();
  let msPerSecond = 0;
  let perSecond = 0;
  for (const { s, buildings } of touching) {
    const ms = s.perSecond * s.meanMs;
    msPerSecond += ms;
    perSecond += s.perSecond;
    for (const id of buildings) {
      const l = loads.get(id) ?? { id, perSecond: 0, msPerSecond: 0, share: 0, slow: false };
      l.perSecond += s.perSecond;
      l.msPerSecond += ms;
      if (s.meanMs >= SLOW_MS) l.slow = true;
      loads.set(id, l);
    }
  }
  for (const l of loads.values()) l.share = msPerSecond > 0 ? l.msPerSecond / msPerSecond : 0;

  // Lines: the statements taking the most time, and the ones run most often.
  const byTime = [...touching].sort((a, b) => b.s.perSecond * b.s.meanMs - a.s.perSecond * a.s.meanMs);
  const byCalls = [...touching].sort((a, b) => b.s.perSecond - a.s.perSecond);
  const chosen = new Set<(typeof touching)[number]>();
  for (let k = 0; chosen.size < Math.min(MAX_LINES, touching.length); k++) {
    if (byTime[k]) chosen.add(byTime[k]);
    if (byCalls[k] && chosen.size < MAX_LINES) chosen.add(byCalls[k]);
  }

  const routes = new Map<string, Point[]>();
  const route = (a: Point, b: Point) => {
    const key = `${a.x},${a.z}>${b.x},${b.z}`;
    if (!routes.has(key)) routes.set(key, tidy(streets.between(a, b)));
    return routes.get(key)!;
  };
  const lines: Line[] = [...chosen].map(({ s, buildings }, k) => {
    const stops = [dock, ...buildings.map((id) => byId.get(id)!.center)];
    let path: Point[] = [dock];
    for (let i = 1; i < stops.length; i++) path = [...path, ...route(stops[i - 1], stops[i]).slice(1)];
    path = tidy(path);
    const length = pathLength(path);
    const speed = SPEED / (1 + 0.55 * Math.log10(1 + s.meanMs));
    return {
      id: s.id,
      query: s.query,
      label: lineLabel(s.query, buildings),
      perSecond: s.perSecond,
      meanMs: s.meanMs,
      rowsPerCall: s.rowsPerCall,
      buildings,
      path,
      length,
      every: 1 / Math.min(4, Math.max(0.2, 0.3 + 0.9 * Math.log10(1 + s.perSecond))),
      travel: Math.max(0.6, length / speed),
      phase: hash01(s.id),
      lane: ((k % 5) - 2) * 0.28,
      slow: s.meanMs >= SLOW_MS,
    };
  });
  // Too many cars on the road at once: space every line out alike.
  const onRoad = lines.reduce((n, l) => n + l.travel / l.every, 0);
  if (onRoad > MAX_CARS) for (const l of lines) l.every *= onRoad / MAX_CARS;

  return {
    lines,
    dock,
    loads: [...loads.values()].sort((a, b) => b.msPerSecond - a.msPerSecond || b.perSecond - a.perSecond),
    perSecond,
    msPerSecond,
    elsewhere,
    drawn: lines.length,
    touching: touching.length,
    seconds: rates.seconds,
    between: rates.between,
  };
}

/** Where every car is at show time t (any t ≥ 0; traffic never ends). */
export function trafficState(traffic: Traffic, t: number): TrafficState {
  const cars: Car[] = [];
  traffic.lines.forEach((line, i) => {
    if (line.length < 1e-6) return;
    // Cars left at phase*every + k*every; those still on the road left within the last `travel` seconds.
    const first = Math.ceil((t - line.travel) / line.every - line.phase);
    const last = Math.floor(t / line.every - line.phase);
    for (let k = Math.max(first, -1e6); k <= last; k++) {
      const depart = (k + line.phase) * line.every;
      const f = (t - depart) / line.travel;
      if (f < 0 || f > 1) continue;
      const p = along(line.path, f);
      // Keep to its lane: offset to the right of the direction of travel.
      cars.push({
        x: p.x - Math.sin(p.heading) * line.lane,
        z: p.z + Math.cos(p.heading) * line.lane,
        heading: p.heading,
        line: i,
        slow: line.slow,
      });
    }
  });
  return { t, cars };
}

const rate = (perSecond: number) =>
  perSecond >= 10 ? `${formatCount(Math.round(perSecond))}/s` : perSecond >= 0.1 ? `${perSecond.toFixed(1)}/s` : `${formatCount(Math.round(perSecond * 3600))}/h`;

/** Calls a second, as a reader would say it: "12/s", "0.4/s", "30/h". */
export const formatRate = rate;

/** Time spent a second, as a share of one connection: "0.2 s/s", "45 ms/s". */
export function formatLoad(msPerSecond: number): string {
  return msPerSecond >= 1000 ? `${(msPerSecond / 1000).toFixed(1)} s/s` : `${msPerSecond < 10 ? msPerSecond.toFixed(1) : Math.round(msPerSecond)} ms/s`;
}

/** Tags on the busiest buildings (up to `max`) and on the dock, for the label layer. Shared by every style. */
export function trafficTags(traffic: Traffic, layout: CityLayout, max = 4): TripTag[] {
  const byId = new Map(layout.buildings.map((b) => [b.id, b]));
  const tags: TripTag[] = traffic.loads
    .filter((l) => l.share >= 0.05 || l.perSecond >= traffic.perSecond * 0.1)
    .slice(0, max)
    .map((l) => {
      const b = byId.get(l.id)!;
      return {
        key: `traffic:${l.id}`,
        at: b.center,
        building: l.id,
        title: b.name,
        detail: `${rate(l.perSecond)} · ${Math.round(l.share * 100)}% of the time`,
        tone: l.slow ? 'miss' : 'info',
      };
    });
  tags.push({
    key: 'traffic:dock',
    at: traffic.dock,
    building: null,
    title: 'Dock · connections',
    detail: `${rate(traffic.perSecond)} · ${formatLoad(traffic.msPerSecond)}`,
    tone: 'dock',
  });
  return tags;
}
