// A style draws a CityLayout. It may choose colours, shapes, motion and type, but never where things are:
// everything that depends on the data is already in the layout.
//
// Every style shows every meaning (the legend type makes it say how), so switching styles never hides a fact about the
// database, only changes how it looks.

import type { CityLayout } from '../layout/types';

export interface StyleOptions {
  /** Skip intro motion and show the finished city at once. */
  reducedMotion: boolean;
}

export interface LegendSwatch {
  label: string;
  /** A CSS background for the swatch. */
  color: string;
}

/** The facts a city shows, the same in every style. */
export type Meaning = 'table' | 'road' | 'dirtRoad' | 'index' | 'rls' | 'trigger' | 'toast';

export const MEANINGS: Meaning[] = ['table', 'road', 'dirtRoad', 'index', 'rls', 'trigger', 'toast'];

export interface CityView {
  /** The building id under a viewport point, or null. */
  pick(clientX: number, clientY: number): string | null;
  /** Emphasise a building and its roads; null clears. */
  highlight(buildingId: string | null): void;
  /** District colours, in layout district order. */
  districtSwatches(): LegendSwatch[];
  dispose(): void;
}

export interface Style {
  id: string;
  name: string;
  /** How this style draws each meaning, for the legend: its own words and swatch. */
  legend: Record<Meaning, LegendSwatch>;
  /** How to move around the city, one line. */
  hint: string;
  mount(host: HTMLElement, layout: CityLayout, options: StyleOptions): CityView;
}
