// The city as plain data. Everything that depends on the database lives here; a style only decides how
// to draw it. World units: x to the east, z to the south, y up. One grid cell is `pitch` units square.

export interface Point {
  x: number;
  z: number;
}

export interface Cell {
  i: number;
  j: number;
}

export interface Problem {
  kind: 'unindexed-fk';
  /** 'minor' when the scan it causes is small enough not to matter (see MINOR_SCAN_ROWS). */
  severity: 'major' | 'minor';
  /** Rows read by the scan this problem causes: what to sort by. */
  cost: number;
  message: string;
  /** The road this problem sits on, if any. */
  roadId?: string;
}

export interface Building {
  id: string; // schema.name
  schema: string;
  name: string;
  cell: Cell;
  /** Centre of the footprint, in world units. */
  center: Point;
  width: number; // along x, from column count
  depth: number; // along z
  floors: number; // from row count, log scale
  height: number; // lobbyHeight + floors * floorHeight
  rows: number;
  bytes: number;
  toastBytes: number;
  columns: number;
  /** Indexes other than the primary key: the elevators. */
  elevators: number;
  hasPrimaryKey: boolean;
  rls: boolean;
  triggers: number;
  /** Extended statistics objects, described: "orders_status_channel on status, channel". */
  statistics: string[];
  selfReferences: number;
  referencedBy: number; // incoming foreign keys, self-references excluded
  references: number; // outgoing foreign keys, self-references excluded
  /** 0 at the edge of town, 1 for the most referenced table: how downtown it is. */
  centrality: number;
  /** Deterministic 0..1 value a style may use for variety (colour pick, roof prop). */
  seed: number;
  problems: Problem[];
}

export interface Driveway {
  /** Where the driveway meets the building's facade. */
  from: Point;
  /** Where it meets the street. */
  to: Point;
  /** False when the referencing column has no index: a dirt road. */
  paved: boolean;
}

export interface Road {
  id: string; // the foreign key name, made unique
  fkName: string;
  from: string; // building id of the referencing table
  to: string; // building id of the referenced table
  fromColumns: string[];
  toColumns: string[];
  /** True if an index covers the referencing columns. */
  indexed: boolean;
  /** Street-centre polyline from the `from` driveway to the `to` driveway. */
  path: Point[];
  start: Driveway;
  end: Driveway;
}

export interface StreetSegment {
  a: Point;
  b: Point;
  axis: 'x' | 'z';
  /** How many roads use this segment. */
  load: number;
  roadIds: string[];
}

export interface District {
  schema: string;
  cells: Cell[];
  /** Deterministic order, 0 for the schema with the most tables. */
  index: number;
}

export interface Bounds {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}

export interface HeightTick {
  rows: number;
  label: string;
  height: number;
}

export interface CityLayout {
  database: string;
  pitch: number;
  blockSize: number;
  streetWidth: number;
  floorHeight: number;
  lobbyHeight: number;
  buildings: Building[];
  roads: Road[];
  streets: StreetSegment[];
  districts: District[];
  /** World-space bounds of every occupied cell, including a half-street margin. */
  bounds: Bounds;
  heightTicks: HeightTick[];
  totals: {
    tables: number;
    rows: number;
    roads: number;
    dirtRoads: number;
  };
}
