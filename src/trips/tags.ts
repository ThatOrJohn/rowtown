// What a trip says on the map at a moment: one tag per place where something is working (a scan's building, a
// depot's corner, the dock), its newest step first. Shared by every style; pure.

import { formatCount } from '../layout/scale';
import type { Point } from '../layout/types';
import type { Trip, TripNode, TripState } from './trip';

export interface TripTag {
  /** Stable per place, so a style can reuse the element. */
  key: string;
  at: Point;
  /** The building it sits over, if any (a style may raise the tag above it). */
  building: string | null;
  title: string;
  detail: string;
  tone: 'info' | 'miss' | 'dock';
}

function detail(n: TripNode): string {
  if (n.scan === 'seq' && n.removed > 0) return `${formatCount(n.rows)} kept of ${formatCount(n.rows + n.removed)} read`;
  if (n.bad) return `${formatCount(n.rows)} rows · planned ${formatCount(n.plannedRows)}`;
  if (n.loops > 1) return `${formatCount(n.rows)} rows · ${formatCount(n.loops)} trips`;
  return `${formatCount(n.rows)} rows`;
}

function title(n: TripNode): string {
  return n.relation ? `${n.label} · ${n.relation}` : n.label;
}

export function tripTags(trip: Trip, state: TripState): TripTag[] {
  const byPlace = new Map<string, { n: TripNode; started: number }[]>();
  state.nodes.forEach((s, i) => {
    if (!s.active) return;
    const n = trip.nodes[i];
    const key = n.building ?? `${n.point.x.toFixed(2)},${n.point.z.toFixed(2)}`;
    const started = n.fill ? n.fill[0] : n.window[0];
    byPlace.set(key, [...(byPlace.get(key) ?? []), { n, started }]);
  });
  const tags: TripTag[] = [];
  for (const [key, list] of byPlace) {
    list.sort((a, b) => b.started - a.started);
    const { n } = list.find((x) => x.n.bad) ?? list[0];
    tags.push({
      key,
      at: n.point,
      building: n.building,
      title: list.length > 1 ? `${title(n)} +${list.length - 1}` : title(n),
      detail: detail(n),
      tone: n.bad ? 'miss' : 'info',
    });
  }
  const root = trip.nodes[0];
  const home = state.t >= root.window[1];
  tags.push({
    key: 'dock',
    at: trip.dock,
    building: null,
    title: home ? 'Dock · result' : 'Dock',
    detail: home ? `${formatCount(root.rows)} rows · ${trip.executionMs.toFixed(1)} ms` : 'the query starts here',
    tone: 'dock',
  });
  return tags;
}
