// The papercraft style's colours: shared by its legend (index.ts, loaded at once) and its view (view.ts, loaded when shown).

export const C = {
  stock: '#f6f3ec',
  ground: '#e5e2da',
  groundWash: ['#dedad0', '#eae7df', '#d9d6ce'],
  districts: ['#e8dfc8', '#d6decb', '#dcd6e3', '#e9d5cb', '#d3dde3', '#e3e1c8'],
  fringe: 'rgba(255,249,234,0.75)',
  lead: ['#b4553b', '#c99a45', '#c27458', '#4e7b7e', '#566a8a', '#6b5070', '#7d8f5c'],
  pane: '#f3c968',
  glass: '#6f7f8e',
  tissue: '#a9c6e8',
  /** Walls are printed in this and tinted to their colour. */
  neutral: '#d6d2cc',
  doorway: '#3b2c24',
  car: '#e6b02e',
  red: '#c8443a',
  cream: '#f2e6cc',
  asphalt: '#645a53',
  dash: '#efe4c8',
  dirt: '#b88a5c',
  rut: '#8a6440',
  hatch: '#5e4a3c',
  leak: '#7a6886',
  highlight: '#f2c94c',
  highlightDirt: '#d9573f',
  /** Trips: the plan's routes (blue tissue) and its crates. */
  route: '#9fb2d4',
  /** Extended statistics: a surveyor's flag. */
  flag: '#4f9a62',
  crate: '#e8a33c',
  /** Traffic: a statement's cars (a slow one's in highlightDirt). */
  traffic: '#3e6d8e',
  /** Health: an idle elevator's dusty tissue and its tape, a boarded door, dead rows' bags, a surveyor's board. */
  dusty: '#857f76',
  tape: '#f0c43a',
  board: '#b98a55',
  bag: '#6f7d6a',
  signboard: '#f7f1e3',
  ink: '#33241a',
};
