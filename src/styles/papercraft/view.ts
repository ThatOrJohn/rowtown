// Papercraft: the database as a pop-up paper city, built on the papercraft kit (./kit, MIT).
//
// PAPER SPEC
// BRIEF    a database schema as a city you can read: tables are buildings (height = rows, log scale; width = columns),
//          foreign keys are roads, a missing index is a dirt road. Legible first: names and numbers must read at a
//          glance, so the lens stays mild and labels sit over the paper, unblurred.
// SUBJECT  a downtown of printed cardstock blocks around the most referenced tables; look first at the tall towers and
//          at the dirt roads, the city's problems.
// STOCK    cardstock for buildings and fences, one cream stock under everything, the ground a single printed sheet
// PALETTE  ground #e5e2da (pale grey card), district washes #e6d9bd sand / #d5dcc6 sage / #ddd5e2 lilac / #e8d0c4 blush /
//          #d2dde3 mist; lead (buildings): brick #b4553b, ochre #c99a45, terracotta #c27458, teal #4e7b7e,
//          slate #566a8a, plum #6b5070, moss #7d8f5c; accents: lit pane #f3c968, tissue blue #a9c6e8 (elevators),
//          safety red #c8443a, cone orange #e8742c; asphalt #645a53, dirt #b88a5c; ink #33241a; leak #7a6886
// LIGHT    soft spring: near-white key #fff0dc 2.9 from the upper left, cool lilac fill #c8c3de 0.95, mauve shadows
// LENS     fov 26, pitch ~50 deg, a wide sharp band (0.62) and max blur 8 px: a reading lens, not a miniature
// GROUND   one printed sheet: districts as tinted washes with torn pale borders, streets as asphalt strips (wider with
//          load, a dashed centre on shared streets), paved and dirt driveways, basement hatches, the ground running
//          past every edge
// MOTION   buildings rise on hinges nearest-first (~0.02 s a unit), fences after their building, cones last
// TYPES    prism folds with flat lids (buildings), small prism folds on the lids (tanks, stair houses), picket cards
//          (row-level security fences), slotted crosses (traffic cones)
// BANNED   look.md 12, except: labels and the hover card are HTML over the frame (the brief is a readable city)

import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import * as P2 from './kit/paperkit-2d.js';
import { onPrint } from './kit/paperkit-2d.js';
import { BlockPrints, cityBlock, printLength } from './block';
import { Freezer } from './freeze';
import { LabelLayer, insetLeft, insets } from '../shared/labels';
import type { LabelSpec } from '../shared/labels';
import type { Project } from '../shared/labels';
import type { Paint, Print, Pt } from './kit/paperkit-2d.js';
import {
  PAPER_LIGHT,
  PaperPost,
  crossCard,
  enableSoftShadows,
  hinge,
  makeCard,
  paperLights,
  paperMaterial,
  paperTextures,
  prismFold,
} from './kit/paperkit-3d.js';
import type { Hinge, PaperTextures } from './kit/paperkit-3d.js';
import type { Building, CityLayout, Point, Road } from '../../layout/types';
import { healthMarks } from '../../layout/health';
import type { HealthMarks } from '../../layout/health';
import type { CameraSnapshot, CityView, PrintRequest, PrintScene, StyleOptions, TrafficScene, TripScene } from '../style';
import type { Traffic, TrafficState } from '../../traffic/traffic';
import { trafficTags } from '../../traffic/traffic';
import { C } from './palette';
import type { Trip, TripState } from '../../trips/trip';
import { tripTags } from '../../trips/tags';


/** Seconds per world unit of distance from the camera's nearest point: the rise ripples back. */
const RISE_PER_UNIT = 0.02;
const RISE_START = 0.35;

/** Draw the city in this style. Loaded only when the style is shown (index.ts: Style.load). */
export function mount(host: HTMLElement, layout: CityLayout, options: StyleOptions): CityView {
  return new PapercraftView(host, layout, options);
}

/** The floor count a wall is printed with: exact up to 8 floors, then to the nearest even count (stretched <= 7%). */
const printFloors = (f: number) => (f <= 8 ? f : 2 * Math.round(f / 2));

const rect = (x0: number, y0: number, x1: number, y1: number): Pt[] => [
  [x0, y0],
  [x1, y0],
  [x1, y1],
  [x0, y1],
];

/**
 * What a building looks like on the plot: two buildings with the same key are drawn alike, so an update keeps one that
 * stands. Its place in the town's importance (centrality, references) and its problems' wording only show in signs and
 * the hover card, which are redrawn anyway; the problems that show on the building are its health marks.
 */
function buildingKey(b: Building): string {
  const { centrality: _c, referencedBy: _rb, references: _r, problems: _p, ...look } = b;
  return `b|${JSON.stringify([look, healthMarks(b)])}`;
}

/** A cone at a dirt road's driveway. */
const coneKey = (road: Road) => `cone|${road.from}|${JSON.stringify([road.start.to, road.start.from])}`;

/**
 * A view built only to be drawn once, for a print: its paper printed at `pxPerUnit` (buildings) and `groundPpu` (the
 * ground) instead of what the screen needs, its shadows at `shadowMap`. No frame loop, no listening.
 */
interface StillDetail {
  pxPerUnit: number;
  groundPpu: number;
  shadowMap: number;
}

/** The ground's own print resolution on screen: px per world unit for a plot `gw` by `gd`. */
const screenGroundPpu = (gw: number, gd: number) => Math.min(22, 8192 / Math.max(gw, gd));

/**
 * Draw `camera`'s view of `frame` (a rectangle of a `hostW` by `hostH` view, CSS px) through `post` at exactly
 * `width` by `height` pixels, and copy it out. The renderer, post and camera are put back as they were, even on failure.
 */
function renderCrop(
  renderer: THREE.WebGLRenderer,
  post: PaperPost,
  camera: THREE.PerspectiveCamera,
  time: number,
  hostW: number,
  hostH: number,
  { frame, width, height }: PrintRequest,
): HTMLCanvasElement {
  const ratio = renderer.getPixelRatio();
  const size = renderer.getSize(new THREE.Vector2());
  const magnify = post.magnify;
  try {
    camera.setViewOffset(hostW, hostH, frame.x, frame.y, frame.w, frame.h);
    renderer.setPixelRatio(1);
    renderer.setSize(width, height, false);
    const gl = renderer.getContext();
    if (gl.drawingBufferWidth !== width || gl.drawingBufferHeight !== height) {
      throw new Error(`This browser can't draw ${width}×${height} in WebGL (it gave ${gl.drawingBufferWidth}×${gl.drawingBufferHeight}).`);
    }
    post.setSize(width, height);
    post.magnify = 1; // blur and lines as for a frame of this size: the same at any print scale
    // WebGL keeps a frame only until it's shown: draw it and copy it in the same task.
    post.render(time);
    const out = document.createElement('canvas');
    out.width = width;
    out.height = height;
    out.getContext('2d')!.drawImage(renderer.domElement, 0, 0);
    return out;
  } finally {
    camera.clearViewOffset();
    post.magnify = magnify;
    renderer.setPixelRatio(ratio);
    renderer.setSize(size.x, size.y, false);
    post.setSize(size.x, size.y);
  }
}

class PapercraftView implements CityView {
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera = new THREE.PerspectiveCamera(26, 1, 1, 3000);
  private controls: OrbitControls;
  private paper: PaperTextures;
  private post!: PaperPost;
  /** Every hinged piece; it is baked into shared meshes once it has risen and stopped. */
  private freezer = new Freezer();
  private prints!: BlockPrints;
  private protos = new Map<string, THREE.Object3D>();
  private tintCache = new Map<string, { tint: THREE.Color; roofTint: THREE.Color }>();
  /** Pieces still to build, nearest first; a few are built each frame. */
  private queue: (() => void)[] = [];
  /** When each building is due to rise, on the view's clock. */
  private planned = new Map<string, number>();
  /** Buildings that rise even in a city drawn at once (a time-lapse's new tables). */
  private rising = new Set<string>();
  /**
   * The hinged pieces of each thing on the plot, by what it looks like (pieceKey): an update keeps those whose key
   * stands and replaces the rest. `owner` is the key being built now.
   */
  private owned = new Map<string, Hinge[]>();
  private owner = '';
  /** The printed ground sheet and the paper beyond it. */
  private ground: THREE.Mesh[] = [];
  /** The ground's base card and washes, kept for reprinting the ground on the same plot. */
  private groundBase: { key: string; canvas: HTMLCanvasElement } | null = null;
  /** update() has been called: more are likely (worth keeping groundBase). */
  private updated = false;
  private tissueMat!: THREE.Material;
  private started = performance.now();
  private buildingHinge = new Map<string, Hinge>();
  private pickers: THREE.Mesh[] = [];
  private labelLayer: LabelLayer;
  private raycaster = new THREE.Raycaster();
  private tissues = new Map<string, THREE.Mesh>();
  private routes = new THREE.Group();
  private routeOk: THREE.Material;
  private routeDirt: THREE.Material;
  private focusGoal = new THREE.Vector3();
  private cityFocus = new THREE.Vector3();
  private highlighted: string | null = null;
  private frame = 0;
  private last = performance.now();
  private time = 0;
  private resizeObserver?: ResizeObserver;
  /** Arrow keys and WASD held down, for panning. */
  private keysDown = new Set<string>();
  /** Where the build time went, in ms (inspect from the console in dev: rowtown.view.stats). */
  stats = {
    ground: 0,
    buildings: 0,
    lights: 0,
    prints: 0,
    printMs: 0,
    printPx: 0,
    firstFrame: 0,
    buildMs: 0,
    builtAt: 0,
    printHits: 0,
    printMisses: 0,
  };

  constructor(
    private host: HTMLElement,
    private layout: CityLayout,
    private options: StyleOptions,
    private still?: StillDetail,
  ) {
    this.rising = new Set(options.rising ?? []);
    this.renderer = new THREE.WebGLRenderer({ antialias: false }); // MSAA happens in the lens's render target
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.BasicShadowMap; // the kit's PCSS patch replaces the basic path
    this.renderer.domElement.classList.add('city-canvas');
    this.renderer.setSize(Math.max(1, host.clientWidth), Math.max(1, host.clientHeight), false);
    host.append(this.renderer.domElement);

    this.labelLayer = new LabelLayer(host, 'papercraft', options.reducedMotion);

    this.paper = paperTextures(this.renderer, { color: C.stock, unitsPerTile: 6 });
    this.routeOk = paperMaterial({ color: C.highlight, map: this.paper.map });
    this.routeDirt = paperMaterial({ color: C.highlightDirt, map: this.paper.map });

    const { bounds } = layout;
    this.cityFocus.set((bounds.minX + bounds.maxX) / 2, 1, (bounds.minZ + bounds.maxZ) / 2);
    this.focusGoal.copy(this.cityFocus);

    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.08;
    this.controls.minPolarAngle = 0.45; // camera 26 to 64 degrees down: always looking into the city
    this.controls.maxPolarAngle = 1.13;
    this.controls.screenSpacePanning = false;
    this.fitCamera();
    const cam = options.viewpoint;
    if (cam?.style === 'papercraft' && Array.isArray(cam.position) && Array.isArray(cam.target)) {
      this.camera.position.fromArray(cam.position as number[]);
      this.controls.target.fromArray(cam.target as number[]);
      this.controls.update();
      this.moved = true;
    }
    this.controls.addEventListener('start', () => {
      this.moved = true;
      this.glide = null;
    });
    this.controls.addEventListener('change', () => this.keepCityInView());
    if (!still) addEventListener('keydown', this.onKey);

    if (!still) onPrint((ms: number, w: number, h: number) => {
      this.stats.prints++;
      this.stats.printMs += ms;
      this.stats.printPx += w * h;
    });
    let t = performance.now();
    const lap = (k: 'ground' | 'buildings' | 'lights') => {
      const now = performance.now();
      this.stats[k] = Math.round(now - t);
      t = now;
    };
    this.printGround();
    lap('ground');
    this.prints = new BlockPrints(this.paper, this.printResolution());
    this.tissueMat = paperMaterial({ color: C.highlight, map: this.paper.map });
    this.planBuildings();
    lap('buildings');
    this.scene.add(this.routes, this.freezer.group);
    this.buildLightAndLens();
    lap('lights');
    // Build what fits in the first frame now, so the city does not open empty. A city drawn at once (a redraw of the
    // one on screen, as in a time-lapse) is built whole, so its standing buildings never blink out and back.
    this.buildSome(options.reducedMotion ? Infinity : 30);

    if (still) return;
    this.resizeObserver = new ResizeObserver(() => this.resize());
    this.resizeObserver.observe(host);
    this.loop();
  }

  // -------------------------------------------------------------------------------------------------------
  // Light and lens

  private buildLightAndLens() {
    const { bounds } = this.layout;
    const span = Math.max(bounds.maxX - bounds.minX, bounds.maxZ - bounds.minZ);
    const target = new THREE.Vector3(this.cityFocus.x, 0, this.cityFocus.z);
    const lights = paperLights(this.scene, {
      target,
      keyDir: [-0.8, 0.95, 0.55],
      // Soft spring: a near-white key against a cool lilac fill, so lit faces stay warm paper and shade turns cool
      // (the day set's warm fill, warm sky and umber bounce made everything sepia).
      key: '#fff0dc',
      keyIntensity: 2.9,
      fill: '#c8c3de',
      fillIntensity: 0.95,
      fillDir: [0.45, 0.5, 1.0],
      sky: '#f3f2ef',
      ground: '#a39d98',
      skyIntensity: 0.45,
      shadowExtent: span * 0.75 + 12,
      distance: span + 60,
      mapSize: this.still?.shadowMap ?? 4096,
    });
    PAPER_LIGHT.leak.value.set(C.leak);
    enableSoftShadows(lights.key, { softness: 0.26, maxPenumbra: 1.4 });

    this.post = new PaperPost(this.renderer, this.scene, this.camera, {
      // a reading lens: the template's grade, a much wider sharp band and gentle blur
      focusBand: 0.62,
      ramp: 0.5,
      maxBlur: 8,
      depthWeight: 0.8,
      haze: '#e2e0da',
      hazeStart: span * 0.9,
      hazeEnd: span * 3,
      hazeAmount: 0.15,
      tint: [0.995, 1.0, 1.012],
      saturation: 0.95,
      greenDesat: 0.15,
      exposure: 0.88,
      contrast: 1.18,
      vignette: 0.03,
      ao: 0.7,
      aoRadius: 1.0,
      aoTint: '#3a3046',
    });
    this.post.focus.copy(this.cityFocus);
  }

  // -------------------------------------------------------------------------------------------------------
  // The printed ground: districts, streets, driveways, lots

  /** The ground's base card and soft washes (printGround), `W` by `H` pixels for a plot `gw` by `gd` units. */
  private paintGroundBase(g: CanvasRenderingContext2D, W: number, H: number, gw: number, gd: number) {
    const rnd = P2.rng(20);
    g.fillStyle = C.ground;
    g.fillRect(0, 0, W, H);
    for (const [n0, r0, r1, a] of [
      [40, 160, 420, 0.28],
      [140, 40, 140, 0.18],
    ] as const) {
      const n = Math.round((n0 * (gw * gd)) / 12000) + 6;
      for (let i = 0; i < n; i++) {
        const x = rnd() * W;
        const y = rnd() * H;
        const r = r0 + rnd() * (r1 - r0);
        const col = C.groundWash[Math.floor(rnd() * C.groundWash.length)];
        const gr = g.createRadialGradient(x, y, 0, x, y, r);
        gr.addColorStop(0, P2.rgba(col, a * 0.6));
        gr.addColorStop(0.8, P2.rgba(col, a));
        gr.addColorStop(1, P2.rgba(col, 0));
        g.fillStyle = gr;
        g.fillRect(x - r, y - r, 2 * r, 2 * r);
      }
    }
  }

  private printGround() {
    const { bounds, pitch, blockSize } = this.layout;
    const margin = pitch * 3;
    const G = { x0: bounds.minX - margin, x1: bounds.maxX + margin, z0: bounds.minZ - margin, z1: bounds.maxZ + margin };
    const gw = G.x1 - G.x0;
    const gd = G.z1 - G.z0;
    const ppu = this.still?.groundPpu ?? screenGroundPpu(gw, gd);
    const W = Math.round(gw * ppu);
    const H = Math.round(gd * ppu);
    const c = document.createElement('canvas');
    c.width = W;
    c.height = H;
    const g = c.getContext('2d')!;
    const X = (x: number) => (x - G.x0) * ppu;
    const Z = (z: number) => (z - G.z0) * ppu;

    // Base card and soft washes: the same for every city on this plot. A view that is being updated (a time-lapse)
    // keeps a copy to start each reprint from, unless the print is too big to keep two of.
    const baseKey = `${W}x${H}|${gw}x${gd}`;
    if (this.groundBase?.key === baseKey) g.drawImage(this.groundBase.canvas, 0, 0);
    else {
      this.groundBase = null;
      this.paintGroundBase(g, W, H, gw, gd);
      if (this.updated && W * H <= 4096 * 4096) {
        const copy = document.createElement('canvas');
        copy.width = W;
        copy.height = H;
        copy.getContext('2d')!.drawImage(c, 0, 0);
        this.groundBase = { key: baseKey, canvas: copy };
      }
    }

    // Each torn line and strip draws its wobble from its own place on the plot, not from one sequence through the
    // whole print: adding a table (a time-lapse frame) must not reshape every road drawn after it.
    const at = (...v: number[]) => {
      let h = 2166136261;
      for (const x of v) h = Math.imul(h ^ Math.round(x * 100), 16777619);
      return P2.rng((h >>> 0) || 1);
    };

    // A torn line: wobbly, with the pale fibrous fringe of torn paper.
    const tornLine = (x0: number, z0: number, x1: number, z1: number, width = 0.16) => {
      const rnd = at(x0, z0, x1, z1);
      const L = Math.hypot(x1 - x0, z1 - z0);
      const n = Math.max(2, Math.ceil(L / 0.2));
      g.beginPath();
      for (let k = 0; k <= n; k++) {
        const t = k / n;
        const j = (rnd() - 0.5) * 0.1 + Math.sin((x0 + z0 + t * L) * 1.9) * 0.05;
        const x = x0 + (x1 - x0) * t + (z1 === z0 ? 0 : j);
        const z = z0 + (z1 - z0) * t + (x1 === x0 ? 0 : j);
        if (k === 0) g.moveTo(X(x), Z(z));
        else g.lineTo(X(x), Z(z));
      }
      g.strokeStyle = C.fringe;
      g.lineWidth = width * ppu;
      g.lineCap = 'round';
      g.stroke();
    };
    // A strip with slightly ragged edges between two points, `w` wide, extended past both ends.
    const strip = (a: Point, b: Point, w: number, color: string, extend = 0) => {
      const rnd = at(a.x, a.z, b.x, b.z, w);
      const L = Math.hypot(b.x - a.x, b.z - a.z) || 1;
      const ux = (b.x - a.x) / L;
      const uz = (b.z - a.z) / L;
      const ax = a.x - ux * extend;
      const az = a.z - uz * extend;
      const bx = b.x + ux * extend;
      const bz = b.z + uz * extend;
      const n = Math.max(2, Math.ceil((L + 2 * extend) / 0.25));
      const side = (s: number) => {
        const pts: [number, number][] = [];
        for (let k = 0; k <= n; k++) {
          const t = k / n;
          const off = (w / 2 + (rnd() - 0.5) * 0.06) * s;
          pts.push([ax + (bx - ax) * t - uz * off, az + (bz - az) * t + ux * off]);
        }
        return pts;
      };
      const pts = [...side(1), ...side(-1).reverse()];
      g.beginPath();
      pts.forEach(([x, z], i) => (i ? g.lineTo(X(x), Z(z)) : g.moveTo(X(x), Z(z))));
      g.closePath();
      g.fillStyle = color;
      g.fill();
    };

    // Districts: each block's cell washed in its schema's colour; torn fringes where districts end.
    const owner = new Map<string, number>();
    for (const d of this.layout.districts) for (const c0 of d.cells) owner.set(`${c0.i},${c0.j}`, d.index);
    for (const d of this.layout.districts) {
      g.fillStyle = C.districts[d.index % C.districts.length];
      for (const cell of d.cells) g.fillRect(X((cell.i - 0.5) * pitch), Z((cell.j - 0.5) * pitch), pitch * ppu, pitch * ppu);
    }
    for (const d of this.layout.districts) {
      for (const cell of d.cells) {
        const x0 = (cell.i - 0.5) * pitch;
        const z0 = (cell.j - 0.5) * pitch;
        const edge = (di: number, dj: number) => owner.get(`${cell.i + di},${cell.j + dj}`) !== d.index;
        if (edge(0, -1)) tornLine(x0, z0, x0 + pitch, z0);
        if (edge(0, 1)) tornLine(x0, z0 + pitch, x0 + pitch, z0 + pitch);
        if (edge(-1, 0)) tornLine(x0, z0, x0, z0 + pitch);
        if (edge(1, 0)) tornLine(x0 + pitch, z0, x0 + pitch, z0 + pitch);
      }
    }

    // Lots: a paler pad under each building.
    for (const b of this.layout.buildings) {
      const s = blockSize * 0.92;
      const d = this.layout.districts.find((x) => x.schema === b.schema)!;
      g.fillStyle = P2.mix(C.districts[d.index % C.districts.length], '#fbf6ea', 0.45);
      g.fillRect(X(b.center.x - s / 2), Z(b.center.z - s / 2), s * ppu, s * ppu);
      tornLine(b.center.x - s / 2, b.center.z - s / 2, b.center.x + s / 2, b.center.z - s / 2, 0.1);
      tornLine(b.center.x - s / 2, b.center.z + s / 2, b.center.x + s / 2, b.center.z + s / 2, 0.1);
    }

    // Streets, wider with load; shared streets get a dashed centre line.
    const widthFor = (load: number) => Math.min(3.2, 1.8 + 0.45 * (load - 1));
    for (const s of this.layout.streets) strip(s.a, s.b, widthFor(s.load), C.asphalt, widthFor(s.load) / 2);
    g.strokeStyle = C.dash;
    g.lineWidth = 0.14 * ppu;
    g.setLineDash([0.7 * ppu, 0.6 * ppu]);
    for (const s of this.layout.streets) {
      if (s.load < 2) continue;
      g.beginPath();
      g.moveTo(X(s.a.x), Z(s.a.z));
      g.lineTo(X(s.b.x), Z(s.b.z));
      g.stroke();
    }
    g.setLineDash([]);

    // Driveways: paved, or a dirt track with ruts where the foreign key has no index.
    for (const road of this.layout.roads) {
      for (const d of [road.start, road.end]) {
        if (d.paved) {
          strip(d.from, d.to, 0.8, C.asphalt, 0.2);
          continue;
        }
        strip(d.from, d.to, 1.05, C.dirt, 0.15);
        const L = Math.hypot(d.to.x - d.from.x, d.to.z - d.from.z);
        const ux = (d.to.x - d.from.x) / L;
        const uz = (d.to.z - d.from.z) / L;
        g.strokeStyle = C.rut;
        g.lineWidth = 0.09 * ppu;
        g.setLineDash([0.3 * ppu, 0.22 * ppu]);
        for (const off of [-0.24, 0.24]) {
          g.beginPath();
          g.moveTo(X(d.from.x - uz * off), Z(d.from.z + ux * off));
          g.lineTo(X(d.to.x - uz * off), Z(d.to.z + ux * off));
          g.stroke();
        }
        g.setLineDash([]);
      }
    }

    // Self-references: a little ring road at the lot's corner. TOAST: a basement hatch.
    for (const b of this.layout.buildings) {
      if (b.selfReferences > 0) {
        g.strokeStyle = C.asphalt;
        g.lineWidth = 0.5 * ppu;
        g.beginPath();
        g.arc(X(b.center.x - b.width / 2 - 1.1), Z(b.center.z + b.depth / 2 + 1.1), 0.8 * ppu, 0, Math.PI * 2);
        g.stroke();
      }
      if (b.toastBytes > 0) {
        const hx = b.center.x - b.width / 2 - 1.3;
        const hz = b.center.z - b.depth / 2 + 0.2;
        g.fillStyle = C.hatch;
        g.fillRect(X(hx), Z(hz), 1.0 * ppu, 0.8 * ppu);
        g.strokeStyle = P2.shade(C.hatch, 0.3);
        g.lineWidth = 0.06 * ppu;
        for (let k = 1; k < 4; k++) {
          g.beginPath();
          g.moveTo(X(hx + k * 0.25), Z(hz + 0.05));
          g.lineTo(X(hx + k * 0.25), Z(hz + 0.75));
          g.stroke();
        }
      }
    }

    // The paper shows through every print.
    g.globalCompositeOperation = 'multiply';
    const fibre = g.createPattern(this.paper.sheet, 'repeat')!;
    // Printed finer than on screen (a print), the paper's fibre keeps its size on the ground.
    const grow = ppu / screenGroundPpu(gw, gd);
    if (grow !== 1) fibre.setTransform(new DOMMatrix().scale(grow));
    g.fillStyle = fibre;
    g.fillRect(0, 0, W, H);

    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = this.renderer.capabilities.getMaxAnisotropy();
    const normal = this.paper.normalMap.clone();
    normal.repeat.set(gw / 5, gd / 5);
    normal.needsUpdate = true;
    const sheet = new THREE.Mesh(new THREE.PlaneGeometry(gw, gd), paperMaterial({ map: tex, normalMap: normal, normalScale: 0.9 }));
    sheet.rotation.x = -Math.PI / 2;
    sheet.position.set((G.x0 + G.x1) / 2, 0, (G.z0 + G.z1) / 2);
    sheet.receiveShadow = true;
    const far = this.paper.map.clone();
    far.repeat.set(200, 200);
    far.needsUpdate = true;
    const beyond = new THREE.Mesh(new THREE.PlaneGeometry(1200, 1200), paperMaterial({ color: C.ground, map: far }));
    beyond.rotation.x = -Math.PI / 2;
    beyond.position.set(sheet.position.x, -0.02, sheet.position.z);
    beyond.receiveShadow = true;
    this.scene.add(sheet, beyond);
    this.ground = [sheet, beyond];

    // District names, as overlay labels at each district's north-west corner (legibility first).
    // One schema is no news, as in the legend: its name would only crowd the signs.
    for (const d of this.layout.districts.length > 1 ? this.layout.districts : []) {
      const first = [...d.cells].sort((a, b) => a.j - b.j || a.i - b.i)[0];
      this.labelLayer.district(d.schema, { x: (first.i - 0.5) * pitch + 0.5, y: 0, z: (first.j - 0.5) * pitch + 0.5 });
    }
  }

  // -------------------------------------------------------------------------------------------------------
  // Buildings: labels, pickers and tissues now; the paper itself a few buildings per frame, nearest first

  /** Print resolution from the view: about 1.5 print pixels per screen pixel at the fitted distance. */
  private printResolution(): number {
    if (this.still) return this.still.pxPerUnit;
    const h = Math.max(1, this.host.clientHeight);
    const dist = this.camera.position.distanceTo(this.controls.target);
    const screen = (h / (2 * dist * Math.tan(THREE.MathUtils.degToRad(this.camera.fov / 2)))) * this.renderer.getPixelRatio();
    return Math.round(Math.min(40, Math.max(14, screen * 1.5)));
  }

  /** How far toward the camera's side of town a point is (the camera looks from +x, +z). */
  private nearness(p: Point): number {
    return p.x * 0.55 + p.z * 0.85;
  }

  /**
   * Plan the city's buildings (labels, pickers, tissues now) and queue the pieces still to build: all of them, or,
   * given `standing` (an update), only those whose key isn't standing already (see plan for `now`).
   */
  private planBuildings(standing?: Set<string>, now?: (() => void)[]) {
    const t0 = this.time; // rises are planned from now on the view's clock (an update comes long after it started)
    const nearest = Math.max(...this.layout.buildings.map((b) => this.nearness(b.center)));
    const order = [...this.layout.buildings].sort((a, b) => this.nearness(b.center) - this.nearness(a.center));
    const risingOrder = order.filter((x) => this.rising.has(x.id));
    for (const b of order) {
      // Nearest first, a ripple back through town; a building that is built late rises as soon as it is built. In a
      // city drawn at once, the few that rise go up one after another.
      const k = risingOrder.indexOf(b);
      this.planned.set(b.id, t0 + (this.options.reducedMotion && k >= 0 ? RISE_START + 0.15 * k : RISE_START + (nearest - this.nearness(b.center)) * RISE_PER_UNIT));

      this.labelLayer.building(
        b,
        { x: b.center.x, y: b.height + 0.9, z: b.center.z },
        () => (this.buildingHinge.get(b.id)?.p ?? 0) > 0.92,
      );

      // Picking proxy: an invisible box the size of the building.
      const proxy = new THREE.Mesh(new THREE.BoxGeometry(b.width, b.height, b.depth), new THREE.MeshBasicMaterial({ visible: false }));
      proxy.position.set(b.center.x, b.height / 2, b.center.z);
      proxy.userData.id = b.id;
      this.pickers.push(proxy);
      this.scene.add(proxy);

      // Highlight tissue under the building, hidden until hovered.
      const tissue = new THREE.Mesh(new THREE.PlaneGeometry(b.width + 1.6, b.depth + 1.6), this.tissueMat);
      tissue.rotation.x = -Math.PI / 2;
      tissue.position.set(b.center.x, 0.012, b.center.z);
      tissue.receiveShadow = true;
      tissue.visible = false;
      this.tissues.set(b.id, tissue);
      this.scene.add(tissue);

      const key = buildingKey(b);
      if (!standing?.has(key)) this.plan(key, this.rising.has(b.id), () => this.buildBuilding(b), now);
    }
    for (const road of this.layout.roads) {
      if (road.indexed) continue;
      const key = coneKey(road);
      if (!standing?.has(key)) this.plan(key, this.rising.has(road.from), () => this.addCone(road.start.to, road.start.from, road.from), now);
    }
  }

  /**
   * Queue a piece, filing its hinges under `key`. In an update (`now` given) a piece that stands at once (it changed,
   * it doesn't rise) goes on `now`, to be built before the next frame; one that rises waits on the queue, built a few
   * a frame: it isn't seen until it rises, so the update stays short.
   */
  private plan(key: string, rises: boolean, build: () => void, now?: (() => void)[]) {
    const run = () => this.own(key, build);
    if (now && !rises) now.push(run);
    else this.queue.push(run);
  }

  /** Build something, filing the hinges it raises under `key`. */
  private own(key: string, build: () => void) {
    this.owner = key;
    try {
      build();
    } finally {
      this.owner = '';
    }
  }

  /** Build queued pieces until the frame's budget is spent. */
  private buildSome(budgetMs: number) {
    const t0 = performance.now();
    while (this.queue.length > 0 && performance.now() - t0 < budgetMs) this.queue.shift()!();
    this.stats.buildMs += performance.now() - t0;
    if (this.queue.length === 0 && this.stats.builtAt === 0) {
      this.stats.builtAt = Math.round(performance.now() - this.started);
      this.stats.buildMs = Math.round(this.stats.buildMs);
      this.stats.printHits = this.prints.hits;
      this.stats.printMisses = this.prints.misses;
    }
  }

  /** Raise a hinge at `start` seconds on the view's clock (now, if that has passed). `id`: the building it belongs to. */
  private raise(h: Hinge, start: number, id: string) {
    this.freezer.add(h);
    if (this.owner) {
      const list = this.owned.get(this.owner);
      if (list) list.push(h);
      else this.owned.set(this.owner, [h]);
    }
    if (this.options.reducedMotion && !this.rising.has(id)) h.reset(1);
    else h.set(1, Math.max(0, start - this.time));
  }

  private buildBuilding(b: Building) {
    const wall = C.lead[Math.floor(b.seed * C.lead.length) % C.lead.length];
    const { tint, roofTint } = this.tints(wall);
    // Walls are printed in a neutral grey, tinted per building, and at a bucketed floor count (stretched to the real
    // height), so a print serves every building of about that size whatever its colour.
    const floors = printFloors(b.floors);
    const node = cityBlock({
      w: b.width,
      d: b.depth,
      h: b.height,
      printH: this.layout.lobbyHeight + floors * this.layout.floorHeight,
      tint,
      roofTint,
      variant: Math.floor(b.seed * 97) % 2,
      paints: {
        key: `wall|${floors}`,
        wall: (pattern) => this.wallPaint(C.neutral, floors, pattern),
        roof: this.roofPaint(C.neutral),
      },
      prints: this.prints,
    });

    // Rooftop: a water tank or a stair house, picked by seed; printed once, stamped on every roof.
    const top = node.userData.top as THREE.Object3D;
    if (b.floors >= 3) {
      if (b.seed > 0.5) {
        const tank = this.proto('tank', () =>
          prismFold(P2.shape.ngon(8, 0.42), {
            h: 0.75,
            roof: 'pyramid',
            roofH: 0.3,
            center: true,
            paper: this.paper,
            seed: 701,
            print: { pxPerUnit: this.prints.pxPerUnit, effects: 1 },
            paints: { wall: this.tankPaint(), roof: this.tankPaint() },
          }),
        );
        tank.position.set(-b.width * 0.2, 0, -b.depth * 0.15);
        top.add(tank);
      } else {
        const stairs = this.proto(`stairs|${wall}`, () => {
          const g = new THREE.Group();
          const pale = this.tints(P2.mix(wall, C.cream, 0.5)).tint;
          const block = cityBlock({
            w: 1.1,
            d: 0.9,
            h: 0.55,
            tint: pale,
            roofTint,
            paints: { key: 'stairs', wall: () => this.plainPaint(C.neutral), roof: this.roofPaint(C.neutral) },
            prints: this.prints,
          });
          block.position.z = 0.45; // centred on the frame
          g.add(block);
          return g;
        });
        stairs.position.set(b.width * 0.15, 0, b.depth * 0.1);
        top.add(stairs);
      }
    }

    const marks = healthMarks(b);
    this.addWallPieces(b, node.userData.front as THREE.Object3D, marks);

    // Extended statistics: a surveyor's flag at the roof's front corner for each (the planner has measured how the
    // columns relate). Up to three, then the hover card says the rest.
    b.statistics.slice(0, 3).forEach((_, k) => {
      const flag = this.proto('flag', () => {
        const g = new THREE.Group();
        const px = Math.max(24, this.prints.pxPerUnit);
        const pole = makeCard(rect(-0.03, 0, 0.03, 1.15), { paper: this.paper, paint: (P) => P.fill('#33241a'), seed: 530, thickness: 0.03, edgeWidth: 0.01, pxPerUnit: px });
        const pennant = makeCard(
          [[0.03, 1.13], [0.55, 0.97], [0.03, 0.8]],
          { paper: this.paper, paint: (P) => P.fill(C.flag), seed: 531, thickness: 0.02, edgeWidth: 0.02, pxPerUnit: px },
        );
        for (const m of [pole, pennant]) m.castShadow = true;
        g.add(pole, pennant);
        g.rotation.y = -0.5; // turned to catch the key light
        g.scale.setScalar(2); // read at town scale: about a floor and a half tall
        return g;
      });
      flag.position.set(b.width / 2 - 0.3 - k * 0.8, 0, b.depth / 2 - 0.35);
      top.add(flag);
    });

    const r = P2.rng(Math.floor(b.seed * 1e6) + 1);
    const h = hinge(node, {
      at: new THREE.Vector3(b.center.x, 0.02, b.center.z + b.depth / 2),
      open: 0,
      size: Math.min(1, b.height / 12),
      rest: (r() - 0.5) * 0.03,
    });
    this.scene.add(h.group);
    this.buildingHinge.set(b.id, h);
    const start = this.planned.get(b.id) ?? RISE_START;
    this.raise(h, start, b.id);
    if (b.rls) this.addFence(b, start);
    if (marks.deadRows) this.addDeadRows(b, marks.deadRows, start);
    if (marks.unsurveyed) this.addSurveySign(b, start);
    this.stats.buildings = this.buildingHinge.size;
  }

  /**
   * Pieces stuck on the front wall (the lit one, facing the camera): one tissue-blue elevator shaft per secondary
   * index, each car stopped at some floor (an unused index: a dusty shaft, no car, taped off); and a red safety stripe
   * along the foot if a trigger guards the table. The door is the primary key; a table without one has it boarded up.
   * Separate cards, so the wall print stays shared.
   */
  private addWallPieces(b: Building, front: THREE.Object3D, marks: HealthMarks) {
    const { floorHeight, lobbyHeight } = this.layout;
    const L = b.width;
    if (marks.boarded) {
      const dw = Math.min(0.9, L * 0.3);
      const dh = lobbyHeight * 0.9;
      const boards = this.proto(`boarded|${dw.toFixed(2)}`, () => {
        const paint: Paint = (P) => {
          P.fill(C.cream);
          P.layer(rect(-dw / 2 + 0.08, 0, dw / 2 - 0.08, dh - 0.08), C.doorway, { depth: 0.3 });
          // Two planks nailed across, raised a little off the doorway.
          P.draw((g) => {
            g.lineCap = 'butt';
            for (const [y0, y1, c] of [[0.1, dh - 0.12, C.board], [dh - 0.1, 0.12, P2.shade(C.board, 0.12)]] as const) {
              g.strokeStyle = c;
              g.lineWidth = 0.13;
              g.beginPath();
              g.moveTo(-dw / 2 + 0.02, y0);
              g.lineTo(dw / 2 - 0.02, y1);
              g.stroke();
            }
          });
        };
        return makeCard(rect(-dw / 2, 0, dw / 2, dh), { paper: this.paper, paint, seed: 521, thickness: 0.03, edgeWidth: 0.02, pxPerUnit: Math.max(32, this.prints.pxPerUnit), back: false });
      });
      boards.position.set(L / 2, 0.02, 0.05);
      front.add(boards);
    } else if (b.hasPrimaryKey) {
      const dw = Math.min(0.9, L * 0.3);
      const dh = lobbyHeight * 0.9;
      const door = this.proto(`door|${dw.toFixed(2)}`, () => {
        const paint: Paint = (P) => {
          P.fill(C.cream);
          P.layer(rect(-dw / 2 + 0.08, 0, dw / 2 - 0.08, dh - 0.08), C.doorway, { depth: 0.3 });
        };
        return makeCard(rect(-dw / 2, 0, dw / 2, dh), { paper: this.paper, paint, seed: 520, thickness: 0.03, edgeWidth: 0.02, pxPerUnit: Math.max(24, this.prints.pxPerUnit), back: false });
      });
      door.position.set(L / 2, 0.02, 0.05);
      front.add(door);
    }
    const n = Math.min(4, b.elevators);
    const sw = 0.34; // one width, so shafts share prints
    const r = P2.rng(Math.floor(b.seed * 1e5) + 17);
    // Slots from the outside in: left edge, right edge, then nearer the door.
    // The idle ones take the first slots, so they're the shafts at the building's edges.
    [0.1, 0.9, 0.24, 0.76].slice(0, n).forEach((f, k) => {
      const car = Math.floor(r() * Math.min(b.floors, 6));
      if (k < marks.idleElevators) {
        const idle = this.idleShaft(b.floors, b.height);
        idle.position.set(L * f, 0.04, 0.06);
        front.add(idle);
        return;
      }
      const shaft = this.proto(`shaft|${b.floors}|${car}`, () => {
        const hh = b.height - 0.08;
        const pts = rect(-sw / 2, 0, sw / 2, hh);
        const paint: Paint = (P) => {
          P.fill('#3d5a7a');
          P.layer(rect(-sw / 2 + 0.05, 0.03, sw / 2 - 0.05, hh - 0.03), C.tissue, { depth: 0.3 });
          const at = lobbyHeight + car * floorHeight;
          P.layer(rect(-sw * 0.36, at + 0.04, sw * 0.36, at + floorHeight - 0.04), C.car, { depth: 0.3 });
        };
        return makeCard(pts, { paper: this.paper, paint, seed: 500, thickness: 0.03, edgeWidth: 0.03, pxPerUnit: this.prints.pxPerUnit, back: false });
      });
      shaft.position.set(L * f, 0.04, 0.06);
      front.add(shaft);
    });
    if (b.triggers > 0) {
      const stripe = this.proto(`stripe|${printLength(L)}`, () => {
        const P0 = printLength(L);
        const paint: Paint = (P) => {
          P.fill(C.cream);
          P.draw((g) => {
            g.fillStyle = C.red;
            for (let x = -0.2; x < P0 + 0.2; x += 0.3) {
              g.beginPath();
              g.moveTo(x, 0.02);
              g.lineTo(x + 0.15, 0.02);
              g.lineTo(x + 0.27, 0.16);
              g.lineTo(x + 0.12, 0.16);
              g.closePath();
              g.fill();
            }
          });
        };
        return makeCard(rect(0, 0, P0, 0.18), { paper: this.paper, paint, seed: 510, thickness: 0.03, edgeWidth: 0.02, pxPerUnit: this.prints.pxPerUnit, back: false });
      });
      stripe.scale.x = L / printLength(L);
      stripe.position.set(0, 0.02, 0.05);
      front.add(stripe);
    }
  }

  /**
   * An elevator out of service (an index nobody uses): the shaft's tissue gone dark and dusty, no light or car in it, and caution
   * tape across the lobby. Same width as a working shaft.
   */
  private idleShaft(floors: number, height: number): THREE.Object3D {
    const sw = 0.34;
    const { lobbyHeight } = this.layout;
    return this.proto(`shaft-idle|${floors}`, () => {
      const hh = height - 0.08;
      const paint: Paint = (P) => {
        P.fill('#4b4743');
        P.layer(rect(-sw / 2 + 0.05, 0.03, sw / 2 - 0.05, hh - 0.03), C.dusty, { depth: 0.3 });
        P.draw((g) => {
          // Caution tape: two crossed yellow strips with black dashes, over the lobby.
          for (const [y0, y1] of [[lobbyHeight * 0.25, lobbyHeight * 0.85], [lobbyHeight * 0.85, lobbyHeight * 0.25]]) {
            g.lineCap = 'butt';
            g.strokeStyle = C.tape;
            g.lineWidth = 0.12;
            g.beginPath();
            g.moveTo(-sw / 2 - 0.02, y0);
            g.lineTo(sw / 2 + 0.02, y1);
            g.stroke();
            g.strokeStyle = C.ink;
            g.lineWidth = 0.05;
            g.setLineDash([0.04, 0.05]);
            g.stroke();
            g.setLineDash([]);
          }
        });
      };
      return makeCard(rect(-sw / 2, 0, sw / 2, hh), { paper: this.paper, paint, seed: 501, thickness: 0.03, edgeWidth: 0.03, pxPerUnit: Math.max(32, this.prints.pxPerUnit), back: false });
    });
  }

  /**
   * Dead rows: a heap of grey rubbish bags in the yard by the east wall, waiting for VACUUM to haul them away. Three
   * bags for a minor heap, five for a major one, stacked.
   */
  private addDeadRows(b: Building, size: 'major' | 'minor', start: number) {
    const bag = (k: number) =>
      this.proto(`bag|${k % 2}`, () =>
        prismFold(P2.shape.ngon(7, 0.4), {
          h: 0.42,
          roof: 'pyramid',
          roofH: 0.3,
          center: true,
          paper: this.paper,
          seed: 720 + (k % 2),
          thickness: 0.02,
          edgeWidth: 0.012,
          print: { pxPerUnit: Math.max(48, this.prints.pxPerUnit), effects: 1 },
          paints: { wall: this.bagPaint(k % 2), roof: this.bagPaint(k % 2) },
        }),
      );
    // Bottom row, then one on top: [x, z, y] about the heap's centre.
    const spots: [number, number, number][] = [[0, 0, 0], [0.15, 0.75, 0], [0.6, 0.35, 0], [-0.1, -0.75, 0], [0.3, 0.35, 0.45]];
    const heap = new THREE.Group();
    spots.slice(0, size === 'major' ? 5 : 3).forEach(([x, z, y], k) => {
      const piece = bag(k);
      piece.position.set(x, y, z);
      piece.rotation.y = k * 1.3;
      heap.add(piece);
    });
    heap.traverse((o) => (o.castShadow = true));
    const at = new THREE.Vector3(b.center.x + b.width / 2 + 0.6, 0.03, b.center.z + b.depth * 0.1);
    const h = hinge(heap, { at, yaw: Math.PI / 2, open: 0, size: 0.15 });
    this.scene.add(h.group);
    this.raise(h, start + 0.45, b.id);
  }

  /**
   * Never analyzed: a surveyor's board on two legs in front of the building, with a question mark: nobody has counted
   * its rows, so the building stands with none.
   */
  private addSurveySign(b: Building, start: number) {
    const sign = this.proto('survey', () => {
      const W = 0.9;
      const H = 1.25;
      const paint: Paint = (P) => {
        P.fill(C.ink);
        P.layer(rect(-W / 2 + 0.05, 0.5, W / 2 - 0.05, H - 0.05), C.signboard, { depth: 0.3 });
        P.draw((g) => {
          // The question mark, drawn rather than typeset so it prints the same everywhere.
          g.strokeStyle = C.red;
          g.lineWidth = 0.1;
          g.lineCap = 'round';
          g.beginPath();
          g.arc(0, 1.0, 0.13, Math.PI, -Math.PI / 3, true); // y is up: over the top, clockwise
          g.lineTo(0, 0.78);
          g.stroke();
          g.fillStyle = C.red;
          g.beginPath();
          g.arc(0, 0.64, 0.06, 0, Math.PI * 2);
          g.fill();
        });
      };
      // The board and its two legs, one cut card.
      const pts: Pt[] = [
        [-W / 2 + 0.1, 0], [-W / 2 + 0.18, 0], [-W / 2 + 0.18, 0.5], [W / 2 - 0.18, 0.5], [W / 2 - 0.18, 0],
        [W / 2 - 0.1, 0], [W / 2 - 0.1, 0.5], [W / 2, 0.5], [W / 2, H], [-W / 2, H], [-W / 2, 0.5], [-W / 2 + 0.1, 0.5],
      ];
      const card = makeCard(pts, { paper: this.paper, paint, seed: 540, thickness: 0.04, edgeWidth: 0.03, pxPerUnit: 48, back: 'mirror' });
      card.castShadow = true;
      card.scale.setScalar(1.5);
      return card;
    });
    const at = new THREE.Vector3(b.center.x + b.width * 0.32, 0.03, b.center.z + b.depth / 2 + 0.75);
    const h = hinge(sign, { at, yaw: 0.3, open: 0, size: 0.15 }); // turned a little toward the camera
    this.scene.add(h.group);
    this.raise(h, start + 0.4, b.id);
  }

  /** A rubbish bag's print: grey-green plastic with a sheen and a crease. */
  private bagPaint(variant: number): Paint {
    const base = variant ? C.bag : P2.shade(C.bag, -0.1);
    return (P) => {
      P.gradient(P2.shade(base, 0.15), P2.shade(base, -0.2), 0.3);
      P.felt(0.35);
    };
  }

  /** Material tints for a lead colour: the walls' (from the neutral print to the colour) and the roof's (paler). */
  private tints(color: string): { tint: THREE.Color; roofTint: THREE.Color } {
    let t = this.tintCache.get(color);
    if (!t) {
      const n = new THREE.Color(C.neutral);
      const c = new THREE.Color(color);
      const tint = new THREE.Color(c.r / n.r, c.g / n.g, c.b / n.b);
      const roofTint = new THREE.Color(1, 1, 1).lerp(tint, 0.45);
      t = { tint, roofTint };
      this.tintCache.set(color, t);
    }
    return t;
  }

  /** A prebuilt piece, built and printed once, cloned (sharing geometry and prints) for every use. */
  private proto(key: string, make: () => THREE.Object3D): THREE.Object3D {
    let p = this.protos.get(key);
    if (!p) {
      p = make();
      this.protos.set(key, p);
    }
    return p.clone(true);
  }

  /**
   * A wall print: cut-paper windows a floor apart, lit panes, a plinth and cornice. It depends only on its floors and
   * pattern, never on one table, so buildings share it.
   */
  private wallPaint(color: string, floors: number, pattern: number): Paint {
    const { floorHeight, lobbyHeight } = this.layout;
    const height = lobbyHeight + floors * floorHeight;
    const lit = 0.3 + pattern * 0.07;
    const paneSeed = 1000 + pattern * 7919;
    return (P: Print) => {
      const { box } = P;
      const L = box.x1 - box.x0;
      P.gradient(P2.shade(color, 0.07), P2.shade(color, -0.09), 0.3);
      P.felt(0.35);

      // Plinth (the lobby) and the cornice.
      P.layer(rect(box.x0 - 0.1, 0, box.x1 + 0.1, lobbyHeight * 0.92), P2.mix(color, C.cream, 0.3), { depth: 0.35 });
      P.layer(rect(box.x0 - 0.1, height - 0.16, box.x1 + 0.1, height + 0.1), P2.mix(color, C.cream, 0.45), { depth: 0.3, rim: 0.4 });

      // Windows: one bay per ~1.1 units, one row per floor.
      const bays = Math.max(1, Math.round(L / 1.1));
      const bw = L / bays;
      const ww = bw * 0.56;
      const wh = floorHeight * 0.56;
      const pr = P2.rng(paneSeed);
      const lits: [number, number][] = [];
      const panes: [number, number][] = [];
      for (let f = 0; f < floors; f++) {
        const y = lobbyHeight + f * floorHeight + (floorHeight - wh) / 2;
        for (let k = 0; k < bays; k++) {
          const x = box.x0 + k * bw + (bw - ww) / 2;
          (pr() < lit ? lits : panes).push([x, y]);
        }
      }
      P.layer(
        (g) => {
          for (const [x, y] of [...lits, ...panes]) g.fillRect(x - 0.04, y - 0.04, ww + 0.08, wh + 0.08);
        },
        P2.shade(color, -0.42),
        { depth: 0.25, lip: 0.6 },
      );
      P.layer(
        (g) => {
          for (const [x, y] of panes) g.fillRect(x, y, ww, wh);
        },
        C.glass,
        { depth: 0.15, lip: 0.4, shadow: 0.5 },
      );
      P.layer(
        (g) => {
          for (const [x, y] of lits) g.fillRect(x, y, ww, wh);
        },
        C.pane,
        { depth: 0.15, lip: 0.4, shadow: 0.5 },
      );
      P.glow((g) => {
        for (const [x, y] of lits) g.fillRect(x, y, ww, wh);
      });

      P.innerShade(P2.shade(color, -0.6), { alpha: 0.28, blurPx: 8 });
    };
  }

  private roofPaint(color: string): Paint {
    const base = P2.mix(color, '#d9d0bf', 0.6);
    return (P: Print) => {
      const { box } = P;
      P.fill(base);
      P.felt(0.4);
      P.marks('dot', { color: P2.shade(base, -0.35), alpha: 0.35, size: 0.04, density: 0.6 });
      const inset = Math.min(0.3, box.w * 0.08);
      P.layer(
        (g) => {
          g.fillRect(box.x0, box.y0, box.w, inset);
          g.fillRect(box.x0, box.y1 - inset, box.w, inset);
          g.fillRect(box.x0, box.y0, inset, box.h);
          g.fillRect(box.x1 - inset, box.y0, inset, box.h);
        },
        P2.mix(color, C.cream, 0.35),
        { depth: 0.3 },
      );
    };
  }

  private tankPaint(): Paint {
    return (P: Print) => {
      P.gradient('#c49a64', '#a77d4e', 0.2);
      P.felt(0.4);
      P.marks('stripe', { color: '#7a5636', alpha: 0.45, size: 0.14 });
    };
  }

  private plainPaint(color: string): Paint {
    return (P: Print) => {
      P.gradient(P2.shade(color, 0.06), P2.shade(color, -0.08), 0.3);
      P.felt(0.35);
    };
  }

  /** Row-level security: a picket fence round the lot, four cards on their own hinges. */
  private addFence(b: Building, start: number) {
    const m = 0.9;
    const W = b.width + 2 * m;
    const D = b.depth + 2 * m;
    const picket = (len: number): Pt[] => {
      const pts: Pt[] = [[-len / 2, 0]];
      const n = Math.max(2, Math.round(len / 0.38));
      const pw = len / n;
      for (let k = 0; k < n; k++) {
        const x0 = -len / 2 + k * pw + pw * 0.18;
        const x1 = x0 + pw * 0.64;
        pts.push([x0, 0.22], [x0, 0.5], [(x0 + x1) / 2, 0.62], [x1, 0.5], [x1, 0.22]);
      }
      pts.push([len / 2, 0]);
      return pts;
    };
    const paint: Paint = (P) => {
      P.fill('#f6eedb');
      P.felt(0.3);
      P.layer(rect(P.box.x0, 0.24, P.box.x1, 0.34), '#e3d6bb', { depth: 0.2 });
    };
    const sides: [number, number, number, number][] = [
      // x, z, yaw, length: front, back, east, west
      [b.center.x, b.center.z + D / 2, 0, W],
      [b.center.x, b.center.z - D / 2, Math.PI, W],
      [b.center.x + W / 2, b.center.z, Math.PI / 2, D],
      [b.center.x - W / 2, b.center.z, -Math.PI / 2, D],
    ];
    sides.forEach(([x, z, yaw, len], k) => {
      // Fences of the same length share one print.
      const card = this.proto(`fence|${len.toFixed(2)}`, () =>
        makeCard(picket(len), {
          paper: this.paper,
          paint,
          seed: 300,
          thickness: 0.05,
          edgeWidth: 0.04,
          pxPerUnit: 32,
          back: 'mirror',
        }),
      );
      const h = hinge(card, { at: new THREE.Vector3(x, 0.03, z), yaw, open: 0, size: 0.2, rest: 0 });
      this.scene.add(h.group);
      this.raise(h, start + 0.35 + k * 0.06, b.id);
    });
  }

  /** A traffic cone where a dirt road meets the street: a slotted cross of orange card. */
  private addCone(at: Point, from: Point, buildingId: string) {
    const pts: Pt[] = [
      [-0.3, 0],
      [0.3, 0],
      [0.3, 0.08],
      [0.08, 0.72],
      [-0.08, 0.72],
      [-0.3, 0.08],
    ];
    const paint: Paint = (P) => {
      P.gradient('#f08a3e', '#d8611f', 0.2);
      P.felt(0.3);
      P.layer(rect(-0.3, 0.3, 0.3, 0.44), '#f6eedb', { depth: 0.2 });
    };
    const cross = this.proto('cone', () =>
      crossCard(pts, { paper: this.paper, paint, seed: 400, thickness: 0.05, edgeWidth: 0.04, pxPerUnit: 48 }),
    );
    // Stand it on the street side of the track, a little off its centre line.
    const ux = Math.sign(at.x - from.x);
    const uz = Math.sign(at.z - from.z);
    const pos = new THREE.Vector3(at.x - ux * 0.4 + uz * 0.75, 0.03, at.z - uz * 0.4 + ux * 0.75);
    const h = hinge(cross, { at: pos, yaw: 0.6, open: 0, size: 0.1 });
    this.scene.add(h.group);
    this.raise(h, (this.planned.get(buildingId) ?? RISE_START) + 0.5, buildingId);
  }

  // -------------------------------------------------------------------------------------------------------
  // Labels

  private project: Project = (a) => {
    this.projected.set(a.x, a.y, a.z).project(this.camera);
    if (this.projected.z > 1) return null;
    return {
      x: (this.projected.x * 0.5 + 0.5) * this.host.clientWidth,
      y: (-this.projected.y * 0.5 + 0.5) * this.host.clientHeight,
    };
  };
  private projected = new THREE.Vector3();

  // -------------------------------------------------------------------------------------------------------
  // Camera

  /** Frame the whole city, tallest roof included, in the middle of the part of the viewport the page leaves free. */
  private fitCamera() {
    this.glide = null;
    const w = Math.max(1, this.host.clientWidth);
    const h = Math.max(1, this.host.clientHeight);
    const { left, top, bottom } = insets(this.host);
    this.inset = left;
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();

    // What must be in frame: every lot (roof and label included) and every street. Not the bounding box: its
    // empty corner blocks would shrink the city.
    const corners: THREE.Vector3[] = [];
    const lot = this.layout.blockSize / 2;
    for (const b of this.layout.buildings) {
      for (const dx of [-lot, lot]) for (const dz of [-lot, lot]) corners.push(new THREE.Vector3(b.center.x + dx, 0, b.center.z + dz));
      corners.push(new THREE.Vector3(b.center.x, b.height + 2.2, b.center.z));
    }
    for (const s of this.layout.streets) corners.push(new THREE.Vector3(s.a.x, 0, s.a.z), new THREE.Vector3(s.b.x, 0, s.b.z));

    const yaw = 0.6; // radians from +z toward +x
    const pitch = 0.88; // radians down from horizontal (~50 deg)
    const dir = new THREE.Vector3(Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), Math.cos(yaw) * Math.cos(pitch));
    const right = new THREE.Vector3(Math.cos(yaw), 0, -Math.sin(yaw));
    const back = new THREE.Vector3(Math.sin(yaw), 0, Math.cos(yaw)); // over the ground, toward the camera
    const tan = Math.tan(THREE.MathUtils.degToRad(this.camera.fov / 2));
    const freeW = w - left;
    const freeH = h - top - bottom;
    const target = new THREE.Vector3();
    const p = new THREE.Vector3();

    /** Look from `dist` away, sliding over the ground until the city's outline is centred; does it fit there? */
    const fits = (dist: number) => {
      target.set(this.cityFocus.x, 0, this.cityFocus.z);
      const unitsPerPx = (2 * dist * tan) / h;
      for (let pass = 0; ; pass++) {
        this.camera.position.copy(target).addScaledVector(dir, dist);
        this.camera.lookAt(target);
        this.camera.updateMatrixWorld();
        let [x0, x1, y0, y1] = [Infinity, -Infinity, Infinity, -Infinity];
        for (const c of corners) {
          p.copy(c).project(this.camera);
          if (p.z >= 1) return false;
          const x = (p.x * 0.5 + 0.5) * w;
          const y = (-p.y * 0.5 + 0.5) * h;
          x0 = Math.min(x0, x);
          x1 = Math.max(x1, x);
          y0 = Math.min(y0, y);
          y1 = Math.max(y1, y);
        }
        if (pass === 2) return x1 - x0 <= freeW * 0.94 && y1 - y0 <= freeH * 0.88;
        target.addScaledVector(right, ((x0 + x1) / 2 - (left + freeW / 2)) * unitsPerPx);
        target.addScaledVector(back, (((y0 + y1) / 2 - (top + freeH / 2)) * unitsPerPx) / Math.sin(pitch));
      }
    };
    let lo = 5;
    let hi = 2000;
    for (let k = 0; k < 24; k++) {
      const mid = (lo + hi) / 2;
      if (fits(mid)) hi = mid;
      else lo = mid;
    }
    const dist = hi;
    fits(dist);
    this.controls.target.copy(target);
    this.controls.minDistance = dist * 0.15;
    this.controls.maxDistance = dist * 2.5;
    this.controls.update();
  }

  /** The left inset the camera was last framed for. */
  private inset = 0;
  /** A framing on its way: the camera eases from one place to another. Taking hold of the city ends it. */
  private glide: { t: number; from: [THREE.Vector3, THREE.Vector3]; to: [THREE.Vector3, THREE.Vector3] } | null = null;

  reframe() {
    const from: [THREE.Vector3, THREE.Vector3] = [this.camera.position.clone(), this.controls.target.clone()];
    if (this.moved) this.slide();
    else this.fitCamera();
    const to: [THREE.Vector3, THREE.Vector3] = [this.camera.position.clone(), this.controls.target.clone()];
    if (this.options.reducedMotion || from[0].distanceTo(to[0]) < 0.01) return;
    this.glide = { t: 0, from, to };
    this.camera.position.copy(from[0]);
    this.controls.target.copy(from[1]);
    this.controls.update();
  }

  /** Pan by half the change in the left inset, at the target's depth, so what was centred in the free area stays so. */
  private slide() {
    this.glide = null;
    const inset = insetLeft(this.host);
    const h = Math.max(1, this.host.clientHeight);
    const dist = this.camera.position.distanceTo(this.controls.target);
    const unitsPerPx = (2 * dist * Math.tan(THREE.MathUtils.degToRad(this.camera.fov / 2))) / h;
    const right = new THREE.Vector3().setFromMatrixColumn(this.camera.matrixWorld, 0).setY(0).normalize();
    const step = right.multiplyScalar(-((inset - this.inset) / 2) * unitsPerPx);
    this.inset = inset;
    this.camera.position.add(step);
    this.controls.target.add(step);
    this.controls.update();
  }

  /** Be where a glide is going: a picture is of the framing asked for, not of the way there. */
  private land() {
    this.stepGlide(Infinity);
    this.controls.update();
    this.camera.updateMatrixWorld();
  }

  private stepGlide(dt: number) {
    const g = this.glide;
    if (!g) return;
    g.t = Math.min(1, g.t + dt / 1.1);
    const e = 1 - (1 - g.t) ** 4;
    this.camera.position.lerpVectors(g.from[0], g.to[0], e);
    this.controls.target.lerpVectors(g.from[1], g.to[1], e);
    if (g.t === 1) this.glide = null;
  }

  private resize() {
    const w = this.host.clientWidth;
    const h = this.host.clientHeight;
    if (w === 0 || h === 0) return;
    this.renderer.setSize(w, h, false);
    this.post.setSize(w, h);
    // Until the reader has moved, the city frames itself: in a new window size too (a turned phone, say).
    if (!this.moved) return this.fitCamera();
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }

  // -------------------------------------------------------------------------------------------------------
  // Frame loop

  private loop = () => {
    this.frame = requestAnimationFrame(this.loop);
    const now = performance.now();
    const dt = Math.min(0.05, Math.max(0, (now - this.last) / 1000));
    this.last = now;
    this.time += dt;
    if (this.queue.length > 0) this.buildSome(8);
    for (const h of this.freezer.moving) h.update(dt);
    this.freezer.update(dt);
    this.panByKeys(dt);
    this.stepGlide(dt);
    this.controls.update();
    this.post.focus.lerp(this.focusGoal, 1 - Math.exp(-dt * 6));
    const t = performance.now();
    this.post.render(this.time);
    if (this.stats.firstFrame === 0) this.stats.firstFrame = Math.round(performance.now() - t);
    this.labelLayer.place(this.project);
  };

  // -------------------------------------------------------------------------------------------------------
  // CityView

  update(layout: CityLayout, rising: string[]): boolean {
    const was = this.layout;
    const same = (a: object, b: object) => JSON.stringify(a) === JSON.stringify(b);
    if (!this.options.reducedMotion || !same(was.bounds, layout.bounds) || was.pitch !== layout.pitch || was.blockSize !== layout.blockSize) return false;
    if (was.floorHeight !== layout.floorHeight || was.lobbyHeight !== layout.lobbyHeight) return false;

    this.highlight(null);
    this.updated = true;
    this.queue = [];
    this.layout = layout;
    this.rising = new Set(rising);

    // What still stands as it was stays; the rest leaves the scene.
    const keep = new Set([...layout.buildings.map(buildingKey), ...layout.roads.filter((r) => !r.indexed).map(coneKey)]);
    const gone = new Set<Hinge>();
    for (const [key, hinges] of this.owned) {
      if (keep.has(key)) continue;
      for (const h of hinges) {
        gone.add(h);
        this.scene.remove(h.group);
      }
      this.owned.delete(key);
    }
    this.freezer.remove(gone);
    for (const [id, h] of this.buildingHinge) if (gone.has(h)) this.buildingHinge.delete(id);
    for (const p of this.pickers) {
      this.scene.remove(p);
      p.geometry.dispose();
    }
    this.pickers = [];
    for (const t of this.tissues.values()) {
      this.scene.remove(t);
      t.geometry.dispose();
    }
    this.tissues.clear();
    this.planned.clear();

    // The ground is printed again (roads paved, lots added), with its district names on a new sign layer.
    for (const m of this.ground) {
      this.scene.remove(m);
      m.geometry.dispose();
      const mat = m.material as THREE.MeshLambertMaterial;
      mat.map?.dispose();
      mat.normalMap?.dispose();
      mat.dispose();
    }
    this.labelLayer.dispose();
    this.labelLayer = new LabelLayer(this.host, 'papercraft', true);
    this.printGround();

    // Signs, pickers and tissues for every building; paper only for what's new or changed (it rises if new).
    // Framed by itself (never moved): frame the city as it is now, as a new view would.
    if (!this.moved) this.fitCamera();

    const now: (() => void)[] = [];
    this.planBuildings(new Set([...this.owned.keys()]), now);
    for (const run of now) run();
    this.labelLayer.place(this.project);
    return true;
  }

  async snapshot(scale: number): Promise<HTMLCanvasElement> {
    this.land();
    const [w, h] = [this.host.clientWidth, this.host.clientHeight];
    const out = document.createElement('canvas');
    out.width = Math.round(w * scale);
    out.height = Math.round(h * scale);
    // WebGL keeps a frame only until it's shown: draw one now and copy it in the same task.
    this.post.render(this.time);
    out.getContext('2d')!.drawImage(this.renderer.domElement, 0, 0, out.width, out.height);
    return out;
  }

  /**
   * The city in `frame`, rendered (scene and post) at the print's own size. A preview borrows the live renderer for one
   * frame and puts it back; a final print builds a second, still copy of the city whose paper is printed for the
   * print's resolution, renders it once and throws it away.
   */
  async print(request: PrintRequest): Promise<PrintScene> {
    this.land();
    const [w, h] = [Math.max(1, this.host.clientWidth), Math.max(1, this.host.clientHeight)];
    const camera = this.camera.clone();
    camera.updateMatrixWorld();
    const labels: LabelSpec[] = this.labelLayer.specs();
    const v = new THREE.Vector3();
    const project = (a: { x: number; y: number; z: number }) => {
      v.set(a.x, a.y, a.z).project(camera);
      return v.z > 1 ? null : { x: (v.x * 0.5 + 0.5) * w, y: (-v.y * 0.5 + 0.5) * h };
    };
    let canvas: HTMLCanvasElement;
    if (request.quality === 'preview') {
      try {
        canvas = renderCrop(this.renderer, this.post, this.camera, this.time, w, h, request);
      } finally {
        this.camera.aspect = w / h;
        this.camera.updateProjectionMatrix();
        this.post.render(this.time); // the live frame again at once, not a blank one until the next tick
      }
    } else {
      canvas = await this.printStill(request, camera, w, h);
    }
    return { canvas, project, labels };
  }

  private async printStill(request: PrintRequest, camera: THREE.PerspectiveCamera, w: number, h: number): Promise<HTMLCanvasElement> {
    // Output pixels per world unit at the focus distance: what the paper must be printed at to hold up.
    const dist = camera.position.distanceTo(this.controls.target);
    const cssPerUnit = h / (2 * dist * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)));
    const outPerUnit = cssPerUnit * (request.height / request.frame.h);
    const { bounds, pitch } = this.layout;
    const gw = bounds.maxX - bounds.minX + pitch * 6;
    const gd = bounds.maxZ - bounds.minZ + pitch * 6;
    const maxTex = this.renderer.capabilities.maxTextureSize;
    const detail: StillDetail = {
      pxPerUnit: Math.round(Math.min(160, Math.max(40, outPerUnit * 1.25))),
      groundPpu: Math.min(outPerUnit * 1.25, Math.min(maxTex, 16384) / Math.max(gw, gd), Math.sqrt(160e6 / (gw * gd))),
      shadowMap: Math.min(maxTex, 8192),
    };
    const box = document.createElement('div');
    box.style.cssText = `position:fixed;left:0;top:0;width:${w}px;height:${h}px;visibility:hidden;pointer-events:none;z-index:-1`;
    box.style.setProperty('--city-inset-left', `${insetLeft(this.host)}px`);
    document.body.append(box);
    let still: PapercraftView | null = null;
    try {
      still = new PapercraftView(box, this.layout, { reducedMotion: true }, detail);
      still.camera.position.copy(camera.position);
      still.camera.quaternion.copy(camera.quaternion);
      still.camera.aspect = w / h;
      still.camera.updateProjectionMatrix();
      still.controls.target.copy(this.controls.target);
      still.post.focus.copy(this.post.focus);
      return renderCrop(still.renderer, still.post, still.camera, this.time, w, h, request);
    } finally {
      still?.dispose();
      box.remove();
    }
  }

  pick(clientX: number, clientY: number): string | null {
    const box = this.renderer.domElement.getBoundingClientRect();
    const ndc = new THREE.Vector2(((clientX - box.left) / box.width) * 2 - 1, -((clientY - box.top) / box.height) * 2 + 1);
    this.raycaster.setFromCamera(ndc, this.camera);
    const standing = this.pickers.filter((p) => (this.buildingHinge.get(p.userData.id)?.p ?? 0) > 0.5);
    const hit = this.raycaster.intersectObjects(standing, false)[0];
    return (hit?.object.userData.id as string | undefined) ?? null;
  }

  highlight(buildingId: string | null) {
    if (buildingId === this.highlighted) return;
    this.highlighted = buildingId;
    for (const child of [...this.routes.children]) {
      this.routes.remove(child);
      if (child instanceof THREE.Mesh) child.geometry.dispose();
    }
    const related = new Set<string>();
    if (buildingId) {
      related.add(buildingId);
      for (const road of this.layout.roads) {
        if (road.from !== buildingId && road.to !== buildingId) continue;
        related.add(road.from).add(road.to);
        const pts = [road.start.from, ...road.path, road.end.from];
        const mat = road.indexed ? this.routeOk : this.routeDirt;
        for (let k = 1; k < pts.length; k++) this.routes.add(this.ribbon(pts[k - 1], pts[k], mat));
      }
      const b = this.layout.buildings.find((x) => x.id === buildingId)!;
      this.focusGoal.set(b.center.x, Math.min(b.height * 0.5, 3), b.center.z);
    } else {
      this.focusGoal.copy(this.cityFocus);
    }
    this.labelLayer.focus(buildingId ? related : null);
    for (const [id, tissue] of this.tissues) {
      tissue.visible = related.has(id);
      tissue.scale.setScalar(id === buildingId ? 1 : 0.82);
    }
  }

  /** A strip of tissue paper laid along a road. */
  private ribbon(a: Point, b: Point, mat: THREE.Material, w = 0.5): THREE.Mesh {
    const len = Math.hypot(b.x - a.x, b.z - a.z);
    const alongX = Math.abs(b.x - a.x) > Math.abs(b.z - a.z);
    const geo = new THREE.BoxGeometry(alongX ? len + w : w, 0.02, alongX ? w : len + w);
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.set((a.x + b.x) / 2, 0.03, (a.z + b.z) / 2);
    mesh.receiveShadow = true;
    return mesh;
  }

  trip(trip: Trip): TripScene {
    const byId = new Map(this.layout.buildings.map((b) => [b.id, b]));
    const { lobbyHeight } = this.layout;
    const group = new THREE.Group();
    this.scene.add(group);
    const owned: { dispose(): void }[] = [];
    const mat = (color: string) => {
      const m = paperMaterial({ color, map: this.paper.map });
      owned.push(m);
      return m;
    };
    const geo = <G extends THREE.BufferGeometry>(g: G) => {
      owned.push(g);
      return g;
    };
    const mesh = (g: THREE.BufferGeometry, m: THREE.Material) => {
      const x = new THREE.Mesh(g, m);
      x.castShadow = x.receiveShadow = true;
      group.add(x);
      return x;
    };

    // The plan's routes: blue tissue laid along the streets, for the whole trip.
    const routeMat = mat(C.route);
    for (const leg of trip.legs) {
      if (leg.inside) continue;
      for (let k = 1; k < leg.path.length; k++) {
        const r = this.ribbon(leg.path[k - 1], leg.path[k], routeMat, 0.34);
        r.position.y = 0.05;
        owned.push(r.geometry);
        group.add(r);
      }
    }
    // The dock: a dark card pad at the edge of town.
    const dock = mesh(geo(new THREE.BoxGeometry(2.6, 0.14, 1.5)), mat(C.ink));
    dock.position.set(trip.dock.x, 0.07, trip.dock.z);

    // Per node: a scan's collar round its building (it climbs the floors, or jumps to a few); a depot's pad and stack.
    const collarMat = mat(C.highlight);
    const crateMat = mat(C.crate);
    const missMat = mat(C.highlightDirt);
    const padGeo = geo(new THREE.CylinderGeometry(1, 1, 0.12, 24));
    const stackGeo = geo(new THREE.CylinderGeometry(0.55, 0.55, 1, 16).translate(0, 0.5, 0));
    const padMat = mat(C.cream);
    const marks = trip.nodes.map((n) => {
      if (n.scan === 'bitmapIndex') return null;
      const b = n.building ? byId.get(n.building) : undefined;
      if (b && n.scan) {
        const collar = mesh(geo(new THREE.BoxGeometry(b.width + 0.3, 0.16, b.depth + 0.3)), collarMat);
        collar.position.set(b.center.x, 0, b.center.z);
        collar.visible = false;
        return { collar, b };
      }
      if (n.point === trip.dock) return null;
      const pad = mesh(padGeo, padMat);
      pad.position.set(n.point.x, 0.06, n.point.z);
      const stack = mesh(stackGeo, n.bad ? missMat : crateMat);
      stack.position.set(n.point.x, 0.12, n.point.z);
      stack.visible = false;
      return { pad, stack };
    });

    // Crates and request slips: instanced paper boxes, coloured per instance.
    const cap = 600;
    const crates = new THREE.InstancedMesh(geo(new THREE.BoxGeometry(1.5, 0.85, 0.95)), mat('#ffffff'), cap);
    crates.castShadow = true;
    crates.count = 0;
    group.add(crates);
    const m4 = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const up = new THREE.Vector3(0, 1, 0);
    const pos = new THREE.Vector3();
    const one = new THREE.Vector3(1, 1, 1);
    const small = new THREE.Vector3(0.45, 0.5, 0.7);
    const tone = { rows: new THREE.Color(C.crate), miss: new THREE.Color(C.highlightDirt), request: new THREE.Color(C.cream) };

    const draw = (state: TripState) => {
      state.nodes.forEach((st, i) => {
        const m = marks[i];
        const n = trip.nodes[i];
        if (!m) return;
        if ('collar' in m && m.collar) {
          m.collar.visible = st.active;
          const f =
            n.scan === 'seq' || n.scan === 'bitmap'
              ? st.progress
              : (Math.floor(st.progress * Math.min(12, n.loops * 3 + 2)) * 0.618) % 1;
          m.collar.position.y = lobbyHeight * 0.5 + f * (m.b.height - lobbyHeight * 0.5);
        } else if ('stack' in m && m.stack) {
          const h = n.fill ? 2.4 * (st.done ? 1 : st.fill) : st.active ? 0.5 : 0;
          m.stack.visible = h > 0.02;
          m.stack.scale.y = Math.max(0.02, h);
        }
      });
      const vs = state.vehicles.slice(0, cap);
      vs.forEach((v, k) => {
        q.setFromAxisAngle(up, -v.heading);
        pos.set(v.x, v.kind === 'rows' ? 0.5 : 0.35, v.z);
        m4.compose(pos, q, v.kind === 'rows' ? one : small);
        crates.setMatrixAt(k, m4);
        crates.setColorAt(k, v.kind === 'request' ? tone.request : v.miss ? tone.miss : tone.rows);
      });
      crates.count = vs.length;
      crates.instanceMatrix.needsUpdate = true;
      if (crates.instanceColor) crates.instanceColor.needsUpdate = true;
      crates.computeBoundingSphere();

      this.labelLayer.setTags(
        tripTags(trip, state).map((tag) => {
          const b = tag.building ? byId.get(tag.building) : undefined;
          return { tag, anchor: b ? { x: b.center.x, y: b.height + 1.0, z: b.center.z } : { x: tag.at.x, y: 2.6, z: tag.at.z } };
        }),
      );
    };

    return {
      draw,
      dispose: () => {
        this.scene.remove(group);
        crates.dispose();
        for (const o of owned) o.dispose();
        this.labelLayer.setTags([]);
      },
    };
  }

  traffic(traffic: Traffic): TrafficScene {
    const byId = new Map(this.layout.buildings.map((b) => [b.id, b]));
    const group = new THREE.Group();
    this.scene.add(group);
    const owned: { dispose(): void }[] = [];
    const mat = (color: string) => {
      const m = paperMaterial({ color, map: this.paper.map });
      owned.push(m);
      return m;
    };
    const dockGeo = new THREE.BoxGeometry(2.6, 0.14, 1.5);
    owned.push(dockGeo);
    const dock = new THREE.Mesh(dockGeo, mat(C.ink));
    dock.position.set(traffic.dock.x, 0.07, traffic.dock.z);
    dock.receiveShadow = true;
    group.add(dock);

    // Cars: small instanced paper boxes, blue, or the warning colour for a slow statement.
    const cap = 480;
    const carGeo = new THREE.BoxGeometry(1.05, 0.55, 0.62);
    owned.push(carGeo);
    const cars = new THREE.InstancedMesh(carGeo, mat('#ffffff'), cap);
    cars.castShadow = true;
    cars.count = 0;
    group.add(cars);
    const m4 = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const up = new THREE.Vector3(0, 1, 0);
    const pos = new THREE.Vector3();
    const one = new THREE.Vector3(1, 1, 1);
    const tone = { car: new THREE.Color(C.traffic), slow: new THREE.Color(C.highlightDirt) };

    this.labelLayer.setTags(
      trafficTags(traffic, this.layout).map((tag) => {
        const b = tag.building ? byId.get(tag.building) : undefined;
        return { tag, anchor: b ? { x: b.center.x, y: b.height + 1.0, z: b.center.z } : { x: tag.at.x, y: 2.6, z: tag.at.z } };
      }),
    );

    const draw = (state: TrafficState) => {
      const cs = state.cars.slice(0, cap);
      cs.forEach((c, k) => {
        q.setFromAxisAngle(up, -c.heading);
        pos.set(c.x, 0.34, c.z);
        m4.compose(pos, q, one);
        cars.setMatrixAt(k, m4);
        cars.setColorAt(k, c.slow ? tone.slow : tone.car);
      });
      cars.count = cs.length;
      cars.instanceMatrix.needsUpdate = true;
      if (cars.instanceColor) cars.instanceColor.needsUpdate = true;
      cars.computeBoundingSphere();
    };

    return {
      draw,
      dispose: () => {
        this.scene.remove(group);
        cars.dispose();
        for (const o of owned) o.dispose();
        this.labelLayer.setTags([]);
      },
    };
  }

  private moved = false;

  viewpoint(): CameraSnapshot | null {
    if (!this.moved) return null;
    return { style: 'papercraft', position: this.camera.position.toArray(), target: this.controls.target.toArray() };
  }

  districtSwatches() {
    return this.layout.districts.map((d) => ({ label: d.schema, color: C.districts[d.index % C.districts.length] }));
  }

  // -------------------------------------------------------------------------------------------------------
  // Panning: right-drag, or shift-drag, comes with OrbitControls; the keys and the leash are ours

  private static PAN_KEYS: Record<string, [number, number]> = {
    ArrowUp: [0, 1], KeyW: [0, 1],
    ArrowDown: [0, -1], KeyS: [0, -1],
    ArrowLeft: [-1, 0], KeyA: [-1, 0],
    ArrowRight: [1, 0], KeyD: [1, 0],
  };

  private onKey = (e: KeyboardEvent) => {
    if (!(e.code in PapercraftView.PAN_KEYS)) return;
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    const el = e.target as HTMLElement | null;
    if (el?.closest('input, textarea, select, [contenteditable], dialog[open]')) return;
    e.preventDefault();
    if (this.keysDown.size === 0) addEventListener('keyup', this.onKeyUp);
    this.keysDown.add(e.code);
  };

  private onKeyUp = (e: KeyboardEvent) => {
    this.keysDown.delete(e.code);
    if (this.keysDown.size === 0) removeEventListener('keyup', this.onKeyUp);
  };

  /** Slide the camera and its target over the ground, screen-up being away from the camera. */
  private panByKeys(dt: number) {
    if (this.keysDown.size === 0) return;
    if (!document.hasFocus()) return this.keysDown.clear();
    let x = 0;
    let z = 0;
    for (const k of this.keysDown) {
      const [dx, dz] = PapercraftView.PAN_KEYS[k];
      x += dx;
      z += dz;
    }
    if (x === 0 && z === 0) return;
    const forward = new THREE.Vector3().subVectors(this.controls.target, this.camera.position).setY(0).normalize();
    const right = new THREE.Vector3().crossVectors(forward, this.camera.up).normalize();
    // Speed scales with how far out we are, so a pan covers about the same screen distance at any zoom.
    const speed = this.camera.position.distanceTo(this.controls.target) * 0.9 * dt;
    const step = right.multiplyScalar(x).addScaledVector(forward, z).normalize().multiplyScalar(speed);
    this.camera.position.add(step);
    this.controls.target.add(step);
    this.moved = true;
    this.glide = null;
    this.keepCityInView();
  }

  /** Keep the point we orbit over the city (plus a margin), so a pan can't lose it. */
  private keepCityInView() {
    const { bounds } = this.layout;
    const m = this.layout.pitch;
    const t = this.controls.target;
    const x = THREE.MathUtils.clamp(t.x, bounds.minX - m, bounds.maxX + m);
    const z = THREE.MathUtils.clamp(t.z, bounds.minZ - m, bounds.maxZ + m);
    if (x === t.x && z === t.z) return;
    this.camera.position.x += x - t.x;
    this.camera.position.z += z - t.z;
    t.x = x;
    t.z = z;
  }

  dispose() {
    cancelAnimationFrame(this.frame);
    removeEventListener('keydown', this.onKey);
    removeEventListener('keyup', this.onKeyUp);
    this.resizeObserver?.disconnect();
    this.controls.dispose();
    this.highlight(null);
    this.scene.traverse((o) => {
      if (!(o instanceof THREE.Mesh)) return;
      o.geometry.dispose();
      const mats = Array.isArray(o.material) ? o.material : [o.material];
      for (const m of mats as THREE.MeshLambertMaterial[]) {
        m.map?.dispose();
        m.emissiveMap?.dispose();
        m.dispose();
      }
    });
    this.prints.dispose();
    this.freezer.dispose();
    this.post.dispose();
    this.renderer.dispose();
    this.renderer.forceContextLoss(); // browsers cap live WebGL contexts: switching styles back and forth must not leak them
    this.renderer.domElement.remove();
    this.labelLayer.dispose();
    if (!this.still) onPrint(null);
  }
}
