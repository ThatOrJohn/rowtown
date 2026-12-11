// Rowtown's declarations for the parts of paperkit-3d.js it uses. Loose on purpose: the kit is untyped JS.

import type * as THREE from 'three';
import type { Paint, Pt } from './paperkit-2d';

export interface PaperTextures {
  sheet: HTMLCanvasElement;
  map: THREE.CanvasTexture;
  normalMap: THREE.CanvasTexture;
  unitsPerTile: number;
}

export function paperTextures(
  renderer: THREE.WebGLRenderer,
  opts?: { color?: string; seed?: number; size?: number; unitsPerTile?: number; normalStrength?: number },
): PaperTextures;

export const PAPER_LIGHT: {
  wrap: { value: number };
  leak: { value: THREE.Color };
  trans: { value: number };
  transTint: { value: THREE.Color };
};

export function paperMaterial(opts?: {
  color?: THREE.ColorRepresentation;
  map?: THREE.Texture | null;
  normalMap?: THREE.Texture | null;
  normalScale?: number;
  side?: THREE.Side;
  emissive?: THREE.ColorRepresentation | null;
  emissiveIntensity?: number;
}): THREE.MeshLambertMaterial;

export interface PrintOptions {
  pxPerUnit?: number;
  effects?: number;
}

export interface CardOptions {
  paint?: Paint | null;
  /** Required unless `materials` is given. */
  paper?: PaperTextures;
  /** Prebuilt materials of a card cut from the same outline: no print at all. */
  materials?: THREE.Material[];
  thickness?: number;
  edgeWidth?: number;
  seed?: number;
  back?: 'kraft' | 'mirror' | Paint | false;
  pxPerUnit?: number;
  effects?: number;
  folds?: string[];
  rimLight?: Pt;
  glow?: number;
}

export function makeCard(pts: Pt[], opts: CardOptions): THREE.Mesh;
export function crossCard(pts: Pt[], opts: CardOptions & { angle?: number }): THREE.Group;

export interface PrismFoldOptions {
  h?: number;
  roof?: 'flat' | 'pyramid' | 'none';
  roofH?: number;
  paper: PaperTextures;
  seed?: number;
  thickness?: number;
  edgeWidth?: number;
  paints?: { wall?: Paint | Paint[]; roof?: Paint | Paint[] };
  rimLight?: Pt;
  print?: PrintOptions;
  center?: boolean;
}

/** userData.follow(p) folds the walls and lid; userData.top is a frame on the lid (flat roofs). */
export function prismFold(footprint: Pt[], opts: PrismFoldOptions): THREE.Group;

export interface Hinge {
  group: THREE.Group;
  pivot: THREE.Group;
  set(open: number, delay?: number): void;
  reset(p?: number): void;
  update(dt: number): number;
  readonly p: number;
  sway: number;
  onStart: ((h: Hinge) => void) | null;
}

export function hinge(
  child: THREE.Object3D,
  opts?: { at?: THREE.Vector3; yaw?: number; open?: number; size?: number; flat?: number; rest?: number; delay?: number },
): Hinge;

export interface PaperLightRig {
  key: THREE.DirectionalLight;
  fill: THREE.DirectionalLight;
  sky: THREE.HemisphereLight;
}

export function paperLights(
  scene: THREE.Scene,
  opts?: {
    key?: string;
    keyIntensity?: number;
    keyDir?: [number, number, number];
    fill?: string;
    fillIntensity?: number;
    fillDir?: [number, number, number];
    sky?: string;
    ground?: string;
    skyIntensity?: number;
    target?: THREE.Vector3;
    shadowExtent?: number;
    mapSize?: number;
    distance?: number;
  },
): PaperLightRig;

export function enableSoftShadows(
  light: THREE.DirectionalLight,
  opts?: { softness?: number; maxPenumbra?: number; minPenumbra?: number; sheet?: number },
): void;

export class PaperPost {
  constructor(renderer: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.Camera, opts?: Record<string, unknown>);
  focus: THREE.Vector3;
  o: Record<string, unknown>;
  /** Scales blur and lines for a frame cropped closer than the whole (default 1). */
  magnify?: number;
  apply(): void;
  setSize(w: number, h: number): void;
  render(time?: number): void;
  dispose(): void;
}

/** A copy of a paper material that keeps its paper lighting and shares its textures. */
export function cloneMaterial<M extends THREE.Material>(m: M): M;
