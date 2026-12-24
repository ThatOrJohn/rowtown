// A style draws a CityLayout. It may choose colours, shapes, motion and type, but never where things are:
// everything that depends on the data is already in the layout.
//
// Every style shows every meaning (the legend type makes it say how), so switching styles never hides a fact about the
// database, only changes how it looks.

import type { CityLayout } from '../layout/types';
import type { Traffic, TrafficState } from '../traffic/traffic';
import type { Trip, TripState } from '../trips/trip';
import type { LabelSpec, Project } from './shared/labels';

export interface StyleOptions {
  /** Skip intro motion and show the finished city at once. */
  reducedMotion: boolean;
  /** Where a view of the same city was looking (CityView.viewpoint()), to look there again after a redraw. */
  viewpoint?: CameraSnapshot;
  /**
   * Buildings to raise with motion even when the rest of the city is drawn at once (reducedMotion): a time-lapse's
   * new tables, built while the old ones stand. Ignored under the reader's own reduced-motion setting (the app
   * leaves it out then).
   */
  rising?: string[];
}

/** A view's camera, opaque outside its style; a style ignores another style's snapshot. */
export interface CameraSnapshot {
  style: string;
  [k: string]: unknown;
}

export interface LegendSwatch {
  label: string;
  /** A CSS background for the swatch. */
  color: string;
}

/** The facts a city shows, the same in every style. */
export type Meaning =
  | 'table' | 'road' | 'dirtRoad' | 'index' | 'statistics' | 'rls' | 'trigger' | 'toast'
  // The health inspector's findings (layout/health.ts), beyond the dirt roads.
  | 'unusedIndex' | 'deadRows' | 'noPrimaryKey' | 'neverAnalyzed';

export const MEANINGS: Meaning[] = [
  'table', 'road', 'dirtRoad', 'index', 'statistics', 'rls', 'trigger', 'toast',
  'unusedIndex', 'deadRows', 'noPrimaryKey', 'neverAnalyzed',
];

export interface CityView {
  /** The building id under a viewport point, or null. */
  pick(clientX: number, clientY: number): string | null;
  /** Emphasise a building and its roads; null clears. */
  highlight(buildingId: string | null): void;
  /** District colours, in layout district order. */
  districtSwatches(): LegendSwatch[];
  /**
   * The room the page takes from the city's edges (CSS --city-inset-*) changed, as when the panel folds or the player
   * opens: frame the city again in the new free area, or, once the reader has moved, only slide it sideways so what
   * was centred in the free area stays centred. A style may ease there, unless motion is reduced.
   */
  reframe(): void;
  /**
   * Optional: show `layout` in place, as a redraw of this one drawn at once would, without building the city again.
   * Only for the same plot (a time-lapse frame: same bounds, nothing moved): what is unchanged stays as it stands, what
   * changed is redrawn, and `rising` go up. False if it can't, and then nothing changed: mount a new view instead.
   */
  update?(layout: CityLayout, rising: string[]): boolean;
  /** Where it's looking now, or null while it still frames the city by itself (never moved). */
  viewpoint(): CameraSnapshot | null;
  /**
   * The city as drawn right now, without the HTML signs over it: a canvas the size of the host in CSS pixels times
   * `scale` (for a poster; the signs are drawn on it from the page).
   */
  snapshot(scale: number): Promise<HTMLCanvasElement>;
  /**
   * Optional: the city drawn for a print. `frame` is a rectangle of the host (CSS px) as the view looks now; the city
   * in it is drawn at `width` by `height` device pixels, at that resolution (not an enlargement of the screen), with
   * nothing highlighted and without the HTML signs. The live view is left as it was, even if drawing fails.
   */
  print?(request: PrintRequest): Promise<PrintScene>;
  /** Start showing a trip (a query's plan acted out); the scene draws it at any moment. One at a time. */
  trip(trip: Trip): TripScene;
  /** Start showing traffic (pg_stat_statements acted out); the scene draws it at any moment. One at a time. */
  traffic(traffic: Traffic): TrafficScene;
  dispose(): void;
}

export interface PrintRequest {
  frame: { x: number; y: number; w: number; h: number };
  width: number;
  height: number;
  /** Output pixels per poster unit (1/100 in): line weights that are a screen pixel live are this many. */
  unit: number;
  /** 'preview': quick, from what is already built; 'final': full detail for the print's resolution. */
  quality: 'preview' | 'final';
}

export interface PrintScene {
  canvas: HTMLCanvasElement;
  /** Where a world point falls in the host, CSS px, as for the live view (the frame's own coordinates follow). */
  project: Project;
  labels: LabelSpec[];
}

/** A trip on a view: draw(state) shows it at one moment (the player calls it every frame, or on a scrub). */
export interface TripScene {
  draw(state: TripState): void;
  dispose(): void;
}

/** Traffic on a view: draw(state) shows its cars at one moment (the app calls it every frame). */
export interface TrafficScene {
  draw(state: TrafficState): void;
  dispose(): void;
}

export interface Style {
  id: string;
  name: string;
  /** How this style draws each meaning, for the legend: its own words and swatch. */
  legend: Record<Meaning, LegendSwatch>;
  /** How to move around the city, one line. */
  hint: string;
  /** The style's view, loaded on first use: a style's code (three.js, for one) stays out of the first download. */
  load(): Promise<Mount>;
}

/** Draw a city in a style. */
export type Mount = (host: HTMLElement, layout: CityLayout, options: StyleOptions) => CityView;
