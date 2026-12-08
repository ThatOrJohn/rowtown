// A style draws a CityLayout. It may choose colours, shapes, motion and type, but never where things are:
// everything that depends on the data is already in the layout.

import type { CityLayout } from '../layout/types';

export interface StyleOptions {
  /** Skip intro motion and show the finished city at once. */
  reducedMotion: boolean;
}

export interface LegendSwatch {
  label: string;
  color: string;
}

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
  mount(host: HTMLElement, layout: CityLayout, options: StyleOptions): CityView;
}
