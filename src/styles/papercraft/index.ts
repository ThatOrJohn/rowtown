// The papercraft style: a pop-up paper city (three.js). Its name, legend and hint are here, for the panel; the view that draws it
// (./view.ts, and everything it imports) loads only when the style is shown.

import type { Style } from '../style';
import { C } from './palette';

export const papercraft: Style = {
  id: 'papercraft',
  name: 'Papercraft',
  hint: 'Drag to turn, scroll to zoom. Move around with right-drag, shift-drag or the arrow keys. Point at a building for details.',
  legend: {
    table: {
      label: 'Table: taller means more rows, wider means more columns',
      color:
        'linear-gradient(#fbf4e2 0 0) 4px 2px / 4px 3px no-repeat, linear-gradient(#fbf4e2 0 0) 9px 2px / 4px 3px no-repeat, linear-gradient(#fbf4e2 0 0) 4px 6px / 4px 3px no-repeat, linear-gradient(#fbf4e2 0 0) 9px 6px / 4px 3px no-repeat, #e2684c',
    },
    road: { label: 'Foreign key, with an index', color: C.asphalt },
    dirtRoad: {
      label: 'Foreign key with no index: a dirt road and a cone',
      color: `repeating-linear-gradient(90deg, ${C.rut} 0 3px, ${C.dirt} 3px 6px)`,
    },
    statistics: {
      label: 'Surveyor’s flag on the roof: extended statistics, so the planner knows how columns relate',
      color: `linear-gradient(90deg, ${'#33241a'} 0 2px, transparent 2px), conic-gradient(from 90deg at 2px 50%, #4f9a62 0 60deg, transparent 60deg)`,
    },
    index: {
      label: 'Elevator shaft on the front: one per secondary index',
      color: 'linear-gradient(90deg, #3d5a7a 0 2px, #a9c6e8 2px 40%, #e6b02e 40% 60%, #a9c6e8 60% calc(100% - 2px), #3d5a7a 0)',
    },
    rls: { label: 'Fence: row-level security', color: 'repeating-linear-gradient(90deg, #fffaf0 0 2px, #cfc8ba 2px 4px)' },
    trigger: { label: 'Red stripe at the door: trigger', color: `repeating-linear-gradient(120deg, ${C.red} 0 3px, ${C.cream} 3px 6px)` },
    toast: { label: 'Basement hatch: TOAST storage', color: C.hatch },
    unusedIndex: {
      label: 'Dark elevator, taped off: an index nobody uses, still updated on every write',
      color: `linear-gradient(45deg, transparent 40%, ${C.tape} 40% 60%, transparent 60%), linear-gradient(90deg, #4b4743 0 2px, ${C.dusty} 2px calc(100% - 2px), #4b4743 0)`,
    },
    deadRows: {
      label: 'Heap of rubbish bags: dead rows waiting for VACUUM',
      color: `radial-gradient(circle at 30% 65%, ${C.bag} 0 28%, transparent 30%), radial-gradient(circle at 70% 60%, ${C.bag} 0 26%, transparent 28%), radial-gradient(circle at 50% 30%, ${C.bag} 0 24%, transparent 26%)`,
    },
    noPrimaryKey: {
      label: 'Boarded-up door: no primary key',
      color: `linear-gradient(30deg, transparent 40%, ${C.board} 40% 60%, transparent 60%), linear-gradient(-30deg, transparent 40%, ${C.board} 40% 60%, transparent 60%), ${C.doorway}`,
    },
    neverAnalyzed: {
      label: 'Board with a question mark: never analyzed, so nobody knows how many rows it holds',
      color: `radial-gradient(circle at 50% 78%, ${C.red} 0 12%, transparent 13%), radial-gradient(circle at 50% 38%, transparent 0 16%, ${C.red} 17% 30%, transparent 31%), ${C.signboard}`,
    },
  },
  load: () => import('./view').then((m) => m.mount),
};
