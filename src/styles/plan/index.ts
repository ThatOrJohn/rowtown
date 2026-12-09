// The plan style: an architect's site plan (SVG). Its name, legend and hint are here, for the panel; the view that draws it
// (./view.ts, and everything it imports) loads only when the style is shown.

import type { Style } from '../style';
import { C } from './palette';

export const plan: Style = {
  id: 'plan',
  name: 'Plan',
  hint: 'Drag to pan, scroll to zoom. Point at a building for details.',
  legend: {
    table: {
      label: 'Table: darker, with a longer shadow, means more rows; wider means more columns',
      color: `linear-gradient(135deg, ${C.high} 0 55%, ${C.shadow} 55%)`,
    },
    road: {
      label: 'Foreign key, with an index: a street',
      color: `linear-gradient(#bdbab2 0 1px, ${C.street} 1px calc(100% - 1px), #bdbab2 0)`,
    },
    dirtRoad: {
      label: 'Foreign key with no index: a dashed dirt track and a cone',
      color: `repeating-linear-gradient(90deg, ${C.dirt} 0 4px, transparent 4px 7px)`,
    },
    statistics: {
      label: 'Green flag at the north-east corner: extended statistics, so the planner knows how columns relate',
      color: `conic-gradient(from 90deg at 3px 50%, ${C.flag} 0 60deg, transparent 60deg), linear-gradient(90deg, ${C.ink} 0 2px, transparent 2px)`,
    },
    index: {
      label: 'Blue square on the north edge: one per secondary index',
      color: `linear-gradient(90deg, ${C.index} 0 6px, transparent 6px 9px, ${C.index} 9px)`,
    },
    rls: {
      label: 'Dashed line round the lot: row-level security',
      color: `repeating-linear-gradient(90deg, ${C.ink} 0 3px, transparent 3px 5px) top / 100% 1px no-repeat, repeating-linear-gradient(90deg, ${C.ink} 0 3px, transparent 3px 5px) bottom / 100% 1px no-repeat`,
    },
    trigger: {
      label: 'Red hatched band on the south edge: trigger',
      color: `repeating-linear-gradient(135deg, ${C.red} 0 2px, #f6e3df 2px 4px)`,
    },
    toast: {
      label: 'Square with a cross: TOAST storage (an opening to the basement)',
      color: `linear-gradient(45deg, transparent 46%, ${C.ink} 46% 54%, transparent 54%), linear-gradient(-45deg, transparent 46%, ${C.ink} 46% 54%, transparent 54%), #fff`,
    },
  },
  load: () => import('./view').then((m) => m.mount),
};
