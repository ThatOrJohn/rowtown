// The plan style's colours: shared by its legend (index.ts, loaded at once) and its view (view.ts, loaded when shown).

export const C = {
  ground: '#efede7',
  districts: ['#e7e9dd', '#dde6e6', '#e6e0ea', '#ece2da', '#dfe3ea', '#e9e7d6'],
  lot: 'rgba(255,255,255,0.45)',
  street: '#fdfcf9',
  dash: '#c9c6bd',
  ink: '#2b2f36',
  /** Poché ramp: one floor to the tallest building. */
  low: '#c9d0da',
  high: '#26344d',
  shadow: 'rgba(43,47,54,0.17)',
  dirt: '#b07a45',
  cone: '#e8742c',
  index: '#8fb3dc',
  red: '#c8443a',
  highlight: '#f2c94c',
  highlightDirt: '#d9573f',
  /** Trips: the plan's routes, crates, misestimated crates, scans. */
  route: '#5b6f93',
  flag: '#4f9a62',
  /** Health: an unused index, a boarded door's planks, dead rows' bags. */
  idle: '#d6d2ca',
  board: '#c58f4f',
  doorway: '#f6f1e6',
  bag: '#7d8574',
  crate: '#e8a33c',
  miss: '#d9573f',
  scan: '#f2c94c',
  /** Traffic: a statement's cars (slow ones in `miss`). */
  car: '#3f7f9a',
};
