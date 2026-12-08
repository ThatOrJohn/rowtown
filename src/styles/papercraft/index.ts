// Papercraft: the database as a pop-up paper city, built on the papercraft kit (./kit, MIT).
//
// PAPER SPEC
// BRIEF    a database schema as a city you can read: tables are buildings (height = rows, log scale; width = columns),
//          foreign keys are roads, a missing index is a dirt road. Legible first: names and numbers must read at a
//          glance, so the lens stays mild and labels sit over the paper, unblurred.
// SUBJECT  a downtown of printed cardstock blocks around the most referenced tables; look first at the tall towers and
//          at the dirt roads, the city's problems.
// STOCK    cardstock for buildings and fences, one cream stock under everything, the ground a single printed sheet
// PALETTE  ground #e4ddcd (pale card), district washes #e6d9bd sand / #d5dcc6 sage / #ddd5e2 lilac / #e8d0c4 blush /
//          #d2dde3 mist; lead (buildings): brick #b4553b, ochre #c99a45, terracotta #c27458, teal #4e7b7e,
//          slate #566a8a, plum #6b5070, moss #7d8f5c; accents: lit pane #f3c968, tissue blue #a9c6e8 (elevators),
//          safety red #c8443a, cone orange #e8742c; asphalt #645a53, dirt #b88a5c; ink #33241a; leak #a0602c
// LIGHT    the template's day: key #ffdcb2 3.0 from the upper left, frontal fill 0.8, warm amber shadows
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
import type { Building, CityLayout, Point } from '../../layout/types';
import { formatCount } from '../../layout/scale';
import type { CityView, Style, StyleOptions } from '../style';

const C = {
  stock: '#f7f0e2',
  ground: '#e4ddcd',
  groundWash: ['#ddd4c0', '#e9e2d3', '#d8d2c4'],
  districts: ['#e6d9bd', '#d5dcc6', '#ddd5e2', '#e8d0c4', '#d2dde3', '#e3e0c2'],
  fringe: 'rgba(255,249,234,0.75)',
  lead: ['#b4553b', '#c99a45', '#c27458', '#4e7b7e', '#566a8a', '#6b5070', '#7d8f5c'],
  pane: '#f3c968',
  glass: '#6f7f8e',
  tissue: '#a9c6e8',
  car: '#e6b02e',
  red: '#c8443a',
  cream: '#f2e6cc',
  asphalt: '#645a53',
  dash: '#efe4c8',
  dirt: '#b88a5c',
  rut: '#8a6440',
  hatch: '#5e4a3c',
  leak: '#94633f',
  highlight: '#f2c94c',
  highlightDirt: '#d9573f',
};

/** Seconds per world unit of distance from the camera's nearest point: the rise ripples back. */
const RISE_PER_UNIT = 0.02;
const RISE_START = 0.35;

export const papercraft: Style = {
  id: 'papercraft',
  name: 'Papercraft',
  mount(host, layout, options) {
    return new PapercraftView(host, layout, options);
  },
};

interface Rise {
  h: Hinge;
  /** Distance toward the camera, for ordering. */
  near: number;
  /** Seconds after its building starts (fences, cones). */
  after: number;
  building?: string;
}

interface Label {
  el: HTMLElement;
  anchor: THREE.Vector3;
  priority: number;
  w: number;
  h: number;
  ready: () => boolean;
  district: boolean;
}

const rect = (x0: number, y0: number, x1: number, y1: number): Pt[] => [
  [x0, y0],
  [x1, y0],
  [x1, y1],
  [x0, y1],
];

class PapercraftView implements CityView {
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera = new THREE.PerspectiveCamera(26, 1, 1, 3000);
  private controls: OrbitControls;
  private paper: PaperTextures;
  private post!: PaperPost;
  private rises: Rise[] = [];
  private buildingHinge = new Map<string, Hinge>();
  private pickers: THREE.Mesh[] = [];
  private labels: Label[] = [];
  private labelLayer: HTMLElement;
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
  private resizeObserver: ResizeObserver;

  constructor(
    private host: HTMLElement,
    private layout: CityLayout,
    private options: StyleOptions,
  ) {
    this.renderer = new THREE.WebGLRenderer({ antialias: false }); // MSAA happens in the lens's render target
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.BasicShadowMap; // the kit's PCSS patch replaces the basic path
    this.renderer.domElement.classList.add('city-canvas');
    this.renderer.setSize(Math.max(1, host.clientWidth), Math.max(1, host.clientHeight), false);
    host.append(this.renderer.domElement);

    this.labelLayer = document.createElement('div');
    this.labelLayer.className = 'label-layer papercraft';
    this.labelLayer.setAttribute('aria-hidden', 'true');
    host.append(this.labelLayer);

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

    this.printGround();
    this.buildBuildings();
    this.scene.add(this.routes);
    this.buildLightAndLens();
    this.choreograph();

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
      key: '#ffdcb2',
      keyIntensity: 3.0,
      fill: '#f2dcc2',
      fillIntensity: 0.8,
      fillDir: [0.45, 0.5, 1.0],
      sky: '#fff0da',
      ground: '#b39a78',
      skyIntensity: 0.42,
      shadowExtent: span * 0.75 + 12,
      distance: span + 60,
      mapSize: 4096,
    });
    PAPER_LIGHT.leak.value.set(C.leak);
    enableSoftShadows(lights.key, { softness: 0.26, maxPenumbra: 1.4 });

    this.post = new PaperPost(this.renderer, this.scene, this.camera, {
      // a reading lens: the template's grade, a much wider sharp band and gentle blur
      focusBand: 0.62,
      ramp: 0.5,
      maxBlur: 8,
      depthWeight: 0.8,
      haze: '#e6d8bd',
      hazeStart: span * 0.9,
      hazeEnd: span * 3,
      hazeAmount: 0.15,
      tint: [1.01, 0.99, 0.985],
      saturation: 0.92,
      greenDesat: 0.15,
      exposure: 0.88,
      contrast: 1.18,
      vignette: 0.03,
      ao: 0.7,
      aoRadius: 1.0,
      aoTint: '#5a3214',
    });
    this.post.focus.copy(this.cityFocus);
  }

  // -------------------------------------------------------------------------------------------------------
  // The printed ground: districts, streets, driveways, lots

  private printGround() {
    const { bounds, pitch, blockSize } = this.layout;
    const margin = pitch * 3;
    const G = { x0: bounds.minX - margin, x1: bounds.maxX + margin, z0: bounds.minZ - margin, z1: bounds.maxZ + margin };
    const gw = G.x1 - G.x0;
    const gd = G.z1 - G.z0;
    const ppu = Math.min(22, 8192 / Math.max(gw, gd));
    const W = Math.round(gw * ppu);
    const H = Math.round(gd * ppu);
    const c = document.createElement('canvas');
    c.width = W;
    c.height = H;
    const g = c.getContext('2d')!;
    const rnd = P2.rng(20);
    const X = (x: number) => (x - G.x0) * ppu;
    const Z = (z: number) => (z - G.z0) * ppu;

    // Base card and soft washes.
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

    // A torn line: wobbly, with the pale fibrous fringe of torn paper.
    const tornLine = (x0: number, z0: number, x1: number, z1: number, width = 0.16) => {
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
    g.fillStyle = g.createPattern(this.paper.sheet, 'repeat')!;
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

    // District names, as overlay labels at each district's north-west corner (legibility first).
    for (const d of this.layout.districts) {
      const first = [...d.cells].sort((a, b) => a.j - b.j || a.i - b.i)[0];
      const el = document.createElement('div');
      el.className = 'district-label';
      el.textContent = d.schema;
      const at = new THREE.Vector3((first.i - 0.5) * pitch + 0.5, 0, (first.j - 0.5) * pitch + 0.5);
      this.addLabel(el, at, -1, () => true, true);
    }
  }

  // -------------------------------------------------------------------------------------------------------
  // Buildings

  private buildBuildings() {
    for (const b of this.layout.buildings) {
      const h = this.buildBuilding(b);
      this.buildingHinge.set(b.id, h);

      const el = document.createElement('div');
      el.className = 'building-label';
      el.style.setProperty('--tilt', `${(b.seed - 0.5) * 4}deg`);
      const name = document.createElement('span');
      name.className = 'name';
      name.textContent = b.name;
      const rows = document.createElement('span');
      rows.className = 'rows';
      rows.textContent = `${formatCount(b.rows)} rows`;
      el.append(name, rows);
      if (b.problems.some((p) => p.severity === 'major')) el.classList.add('has-problem');
      this.addLabel(el, new THREE.Vector3(b.center.x, b.height + 0.9, b.center.z), 1 + b.centrality + b.rows / 1e9, () => h.p > 0.92);

      // Picking proxy: an invisible box the size of the building.
      const proxy = new THREE.Mesh(new THREE.BoxGeometry(b.width, b.height, b.depth), new THREE.MeshBasicMaterial({ visible: false }));
      proxy.position.set(b.center.x, b.height / 2, b.center.z);
      proxy.userData.id = b.id;
      this.pickers.push(proxy);
      this.scene.add(proxy);

      // Highlight tissue under the building, hidden until hovered.
      const tissue = new THREE.Mesh(
        new THREE.PlaneGeometry(b.width + 1.6, b.depth + 1.6),
        paperMaterial({ color: C.highlight, map: this.paper.map }),
      );
      tissue.rotation.x = -Math.PI / 2;
      tissue.position.set(b.center.x, 0.012, b.center.z);
      tissue.receiveShadow = true;
      tissue.visible = false;
      this.tissues.set(b.id, tissue);
      this.scene.add(tissue);
    }
    for (const road of this.layout.roads) if (!road.indexed) this.addCone(road.start.to, road.start.from, road.from);
  }

  private buildBuilding(b: Building): Hinge {
    const r = P2.rng(Math.floor(b.seed * 1e6) + 1);
    const wall = C.lead[Math.floor(b.seed * C.lead.length) % C.lead.length];
    const footprint: Pt[] = [
      [-b.width / 2, 0],
      [b.width / 2, 0],
      [b.width / 2, -b.depth],
      [-b.width / 2, -b.depth],
    ];
    const node = prismFold(footprint, {
      h: b.height,
      roof: 'flat',
      paper: this.paper,
      seed: Math.floor(b.seed * 1000) + 3,
      thickness: 0.08,
      edgeWidth: 0.07,
      print: { pxPerUnit: 40, effects: 1 },
      paints: {
        wall: [0, 1, 2, 3].map((i) => this.wallPaint(b, wall, i, r)),
        roof: this.roofPaint(wall),
      },
    });

    // Rooftop: a water tank or a stair house, picked by seed.
    const top = node.userData.top as THREE.Object3D | undefined;
    if (top && b.floors >= 3) {
      if (b.seed > 0.5) {
        const tank = prismFold(P2.shape.ngon(10, 0.42), {
          h: 0.75,
          roof: 'pyramid',
          roofH: 0.3,
          center: true,
          paper: this.paper,
          seed: 701,
          print: { pxPerUnit: 40, effects: 1 },
          paints: { wall: this.tankPaint(), roof: this.tankPaint() },
        });
        tank.position.set(-b.width * 0.2, 0, -b.depth * 0.15);
        top.add(tank);
      } else {
        const sw = Math.min(1.4, b.width * 0.35);
        const box = prismFold(rect(-sw / 2, 0, sw / 2, -0.9), {
          h: 0.55,
          roof: 'flat',
          center: true,
          paper: this.paper,
          seed: 709,
          print: { pxPerUnit: 40, effects: 1 },
          paints: { wall: this.plainPaint(P2.mix(wall, C.cream, 0.5)), roof: this.roofPaint(wall) },
        });
        box.position.set(b.width * 0.15, 0, b.depth * 0.1);
        top.add(box);
      }
    }

    const h = hinge(node, {
      at: new THREE.Vector3(b.center.x, 0.02, b.center.z + b.depth / 2),
      open: 0,
      size: Math.min(1, b.height / 12),
      rest: (r() - 0.5) * 0.03,
    });
    this.scene.add(h.group);
    this.rises.push({ h, near: this.nearness(b.center), after: 0, building: b.id });

    if (b.rls) this.addFence(b);
    return h;
  }

  /** A wall print: cut-paper windows a floor apart, lit panes, a plinth and cornice; door, elevators by wall. */
  private wallPaint(b: Building, color: string, wallIndex: number, r: () => number): Paint {
    const { floorHeight, lobbyHeight } = this.layout;
    const lit = r() * 0.25 + 0.3;
    const paneSeed = Math.floor(r() * 1e6);
    return (P: Print) => {
      const { box } = P;
      const L = box.x1 - box.x0;
      P.gradient(P2.shade(color, 0.07), P2.shade(color, -0.09), 0.3);
      P.felt(0.35);

      // Plinth (the lobby) and the cornice.
      P.layer(rect(box.x0 - 0.1, 0, box.x1 + 0.1, lobbyHeight * 0.92), P2.mix(color, C.cream, 0.3), { depth: 0.35 });
      P.layer(rect(box.x0 - 0.1, b.height - 0.16, box.x1 + 0.1, b.height + 0.1), P2.mix(color, C.cream, 0.45), { depth: 0.3, rim: 0.4 });

      // Windows: one bay per ~1.1 units, one row per floor.
      const bays = Math.max(1, Math.round(L / 1.1));
      const bw = L / bays;
      const ww = bw * 0.56;
      const wh = floorHeight * 0.56;
      const pr = P2.rng(paneSeed);
      const lits: [number, number][] = [];
      const panes: [number, number][] = [];
      for (let f = 0; f < b.floors; f++) {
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

      // Front wall: the door (the primary key gets you in), and a safety stripe if a trigger guards it.
      if (wallIndex === 0) {
        const cx = (box.x0 + box.x1) / 2;
        const dw = Math.min(0.9, L * 0.3);
        if (b.hasPrimaryKey) {
          P.layer(rect(cx - dw / 2 - 0.08, 0, cx + dw / 2 + 0.08, lobbyHeight * 0.9 + 0.08), C.cream, { depth: 0.3 });
          P.layer(rect(cx - dw / 2, 0, cx + dw / 2, lobbyHeight * 0.9), P2.shade(color, -0.55), { depth: 0.3 });
        }
        if (b.triggers > 0) {
          P.layer(rect(box.x0 - 0.1, 0, box.x1 + 0.1, 0.16), C.cream, { depth: 0.25 });
          P.draw((g) => {
            g.fillStyle = C.red;
            for (let x = box.x0 - 0.2; x < box.x1 + 0.2; x += 0.3) {
              g.beginPath();
              g.moveTo(x, 0);
              g.lineTo(x + 0.15, 0);
              g.lineTo(x + 0.27, 0.16);
              g.lineTo(x + 0.12, 0.16);
              g.closePath();
              g.fill();
            }
          });
        }
      }

      // Front wall (the lit one, facing the camera): one tissue-blue elevator shaft per secondary index, in pairs
      // either side of the door, each car stopped at some floor.
      if (wallIndex === 0 && b.elevators > 0) {
        const n = Math.min(4, b.elevators);
        const sw = Math.min(0.4, L * 0.1);
        // Slots from the outside in: left edge, right edge, then nearer the door.
        const slots = [0.1, 0.9, 0.24, 0.76].slice(0, n);
        for (const f of slots) {
          const cx = box.x0 + L * f;
          P.layer(rect(cx - sw / 2 - 0.05, 0.02, cx + sw / 2 + 0.05, b.height - 0.02), '#3d5a7a', { depth: 0.3 });
          P.layer(rect(cx - sw / 2, 0.05, cx + sw / 2, b.height - 0.05), C.tissue, { depth: 0.3, rim: 0.3 });
          const at = lobbyHeight + Math.floor(pr() * b.floors) * floorHeight;
          P.layer(rect(cx - sw * 0.36, at + 0.04, cx + sw * 0.36, at + floorHeight - 0.04), C.car, { depth: 0.3 });
        }
      }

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
  private addFence(b: Building) {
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
      const card = makeCard(picket(len), {
        paper: this.paper,
        paint,
        seed: 300 + k,
        thickness: 0.05,
        edgeWidth: 0.04,
        pxPerUnit: 40,
        back: 'mirror',
      });
      const h = hinge(card, { at: new THREE.Vector3(x, 0.03, z), yaw, open: 0, size: 0.2, rest: 0 });
      this.scene.add(h.group);
      this.rises.push({ h, near: this.nearness(b.center), after: 0.35 + k * 0.06, building: b.id });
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
    const cross = crossCard(pts, { paper: this.paper, paint, seed: 400, thickness: 0.05, edgeWidth: 0.04, pxPerUnit: 48 });
    // Stand it on the street side of the track, a little off its centre line.
    const ux = Math.sign(at.x - from.x);
    const uz = Math.sign(at.z - from.z);
    const pos = new THREE.Vector3(at.x - ux * 0.4 + uz * 0.75, 0.03, at.z - uz * 0.4 + ux * 0.75);
    const h = hinge(cross, { at: pos, yaw: 0.6, open: 0, size: 0.1 });
    this.scene.add(h.group);
    this.rises.push({ h, near: this.nearness(at), after: 0.5, building: buildingId });
  }

  // -------------------------------------------------------------------------------------------------------
  // Choreography: nearest first, a ripple back through town

  /** How far toward the camera's side of town a point is (the camera looks from +x, +z). */
  private nearness(p: Point): number {
    return p.x * 0.55 + p.z * 0.85;
  }

  private choreograph() {
    const nearest = Math.max(...this.rises.map((r) => r.near));
    const startOf = new Map<string, number>();
    for (const r of this.rises) {
      if (r.building && r.after === 0) startOf.set(r.building, RISE_START + (nearest - r.near) * RISE_PER_UNIT);
    }
    for (const r of this.rises) {
      if (this.options.reducedMotion) {
        r.h.reset(1);
        continue;
      }
      const base = (r.building ? startOf.get(r.building) : undefined) ?? RISE_START;
      r.h.set(1, base + r.after);
    }
  }

  // -------------------------------------------------------------------------------------------------------
  // Labels

  private addLabel(el: HTMLElement, anchor: THREE.Vector3, priority: number, ready: () => boolean, district = false) {
    this.labelLayer.append(el);
    this.labels.push({ el, anchor, priority, w: 0, h: 0, ready, district });
  }

  private placeLabels() {
    const w = this.host.clientWidth;
    const h = this.host.clientHeight;
    const v = new THREE.Vector3();
    const placed: { x0: number; y0: number; x1: number; y1: number }[] = [];
    const ordered = [...this.labels].sort((a, b) => b.priority - a.priority);
    for (const label of ordered) {
      if (label.w === 0) {
        label.w = label.el.offsetWidth;
        label.h = label.el.offsetHeight;
      }
      v.copy(label.anchor).project(this.camera);
      const behind = v.z > 1;
      const x = (v.x * 0.5 + 0.5) * w;
      const y = (-v.y * 0.5 + 0.5) * h;
      const box = label.district
        ? { x0: x, y0: y - label.h / 2, x1: x + label.w, y1: y + label.h / 2 }
        : { x0: x - label.w / 2, y0: y - label.h, x1: x + label.w / 2, y1: y };
      const clash = !label.district && placed.some((p) => box.x0 < p.x1 && box.x1 > p.x0 && box.y0 < p.y1 && box.y1 > p.y0);
      const visible = !behind && label.ready() && !clash;
      label.el.classList.toggle('visible', visible);
      label.el.style.translate = `${Math.round(x)}px ${Math.round(y)}px`;
      if (visible && !label.district) placed.push(box);
    }
  }

  // -------------------------------------------------------------------------------------------------------
  // Camera

  /** Frame the whole city, tallest roof included, in the part of the viewport the side panel leaves free. */
  private fitCamera() {
    const w = Math.max(1, this.host.clientWidth);
    const h = Math.max(1, this.host.clientHeight);
    const inset = Math.min(w * 0.5, parseFloat(getComputedStyle(this.host).getPropertyValue('--city-inset-left')) || 0);
    const free = w - inset;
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
    const target = new THREE.Vector3(this.cityFocus.x, 0, this.cityFocus.z);
    const xLimit = (free / w) * 0.94;
    const fits = (dist: number) => {
      this.camera.position.copy(target).addScaledVector(dir, dist);
      this.camera.lookAt(target);
      this.camera.updateMatrixWorld();
      return corners.every((c) => {
        const p = c.clone().project(this.camera);
        return Math.abs(p.x) <= xLimit && Math.abs(p.y) <= 0.88 && p.z < 1;
      });
    };
    let lo = 5;
    let hi = 2000;
    for (let k = 0; k < 40; k++) {
      const mid = (lo + hi) / 2;
      if (fits(mid)) hi = mid;
      else lo = mid;
    }
    const dist = hi;
    fits(dist);
    // Shift the view so the city sits in the middle of the free area, right of the panel.
    const unitsPerPx = (2 * dist * Math.tan(THREE.MathUtils.degToRad(this.camera.fov / 2))) / h;
    const right = new THREE.Vector3().setFromMatrixColumn(this.camera.matrixWorld, 0).setY(0).normalize();
    const shifted = target.clone().addScaledVector(right, -(inset / 2) * unitsPerPx);
    this.camera.position.copy(shifted).addScaledVector(dir, dist);
    this.controls.target.copy(shifted);
    this.camera.lookAt(shifted);
    this.controls.minDistance = dist * 0.15;
    this.controls.maxDistance = dist * 2.5;
    this.controls.update();
  }

  private resize() {
    const w = this.host.clientWidth;
    const h = this.host.clientHeight;
    if (w === 0 || h === 0) return;
    this.renderer.setSize(w, h, false);
    this.post.setSize(w, h);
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
    for (const r of this.rises) r.h.update(dt);
    this.controls.update();
    this.post.focus.lerp(this.focusGoal, 1 - Math.exp(-dt * 6));
    this.post.render(this.time);
    this.placeLabels();
  };

  // -------------------------------------------------------------------------------------------------------
  // CityView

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
    for (const [id, tissue] of this.tissues) {
      tissue.visible = related.has(id);
      tissue.scale.setScalar(id === buildingId ? 1 : 0.82);
    }
  }

  /** A strip of tissue paper laid along a road. */
  private ribbon(a: Point, b: Point, mat: THREE.Material): THREE.Mesh {
    const len = Math.hypot(b.x - a.x, b.z - a.z);
    const alongX = Math.abs(b.x - a.x) > Math.abs(b.z - a.z);
    const w = 0.5;
    const geo = new THREE.BoxGeometry(alongX ? len + w : w, 0.02, alongX ? w : len + w);
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.set((a.x + b.x) / 2, 0.03, (a.z + b.z) / 2);
    mesh.receiveShadow = true;
    return mesh;
  }

  districtSwatches() {
    return this.layout.districts.map((d) => ({ label: d.schema, color: C.districts[d.index % C.districts.length] }));
  }

  dispose() {
    cancelAnimationFrame(this.frame);
    this.resizeObserver.disconnect();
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
    this.post.dispose();
    this.renderer.dispose();
    this.renderer.domElement.remove();
    this.labelLayer.remove();
  }
}
