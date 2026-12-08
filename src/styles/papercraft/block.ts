// A city block: a rectangular prism fold built for a whole city of them.
//
// It folds exactly like the kit's prismFold on a rectangle (walls flatten like a paper tube, the lid closes last),
// but prints far less, so a few hundred buildings stay cheap:
//   - no back prints: the inside of a closed box is never seen (prismFold prints a kraft back on every card)
//   - two wall prints, not four: the back wall stamps the front's print and the west wall the east's
//   - prints come from a cache, so buildings with the same look share them (`BlockPrints`)
//   - prints are made at a bucketed size and the card is stretched to the real one (at most ~12%: windows a touch
//     wider or narrower), so buildings of nearly the same size share prints too

import * as THREE from 'three';
import * as P2 from './kit/paperkit-2d.js';
import type { Paint, Pt } from './kit/paperkit-2d.js';
import { cloneMaterial, makeCard } from './kit/paperkit-3d.js';
import type { PaperTextures } from './kit/paperkit-3d.js';

export interface BlockPaints {
  /** Key identifying the look of the prints, for sharing between buildings: same key, same prints. */
  key: string;
  /** Wall print of a given length (the block asks for the lengths it needs; one print serves every wall that long). */
  wall: (variant: number) => Paint;
  roof: Paint;
}

export interface BlockOptions {
  w: number;
  d: number;
  /** The real height, and the height the walls are printed at (the card is stretched from one to the other). */
  h: number;
  printH?: number;
  /** Multiplied into every print of the block: walls are printed in a neutral grey and coloured here. */
  tint?: THREE.Color | null;
  /** The roof's tint (default: the walls'). */
  roofTint?: THREE.Color | null;
  /** Mixed into the key so variety survives sharing: 0 or 1 swaps which window pattern faces front. */
  variant?: number;
  paints: BlockPaints;
  prints: BlockPrints;
}

const THICK = 0.08;
const EDGE = 0.07;
/** Print sizes are multiples of this. */
const BUCKET = 0.6;

/** The size a length is printed at: the nearest bucket. */
export const printLength = (L: number) => Math.max(BUCKET, Math.round(L / BUCKET) * BUCKET);

/** Printed materials, shared across buildings by look and size. */
export class BlockPrints {
  private cache = new Map<string, THREE.Material[]>();
  private tinted = new Map<string, THREE.Material[]>();
  private geometries = new Map<string, THREE.Mesh>();
  hits = 0;
  misses = 0;

  constructor(
    private paper: PaperTextures,
    readonly pxPerUnit: number,
  ) {}

  /**
   * The materials of a card cut to `pts` and printed with `paint`, printed once per key; with a tint, copies of them
   * (sharing the print) with the tint multiplied in.
   */
  card(key: string, pts: Pt[], paint: Paint, folds: string[], seed: number, tint?: THREE.Color | null): THREE.Material[] {
    const base = this.print(key, pts, paint, folds, seed);
    if (!tint) return base;
    const tk = `${key}|${tint.getHexString()}`;
    let mats = this.tinted.get(tk);
    if (!mats) {
      mats = base.map((m) => {
        const c = cloneMaterial(m) as THREE.MeshLambertMaterial;
        c.color.multiply(tint);
        c.userData.base = m; // the freezer bakes the tint into vertex colours and draws with the base print
        return c;
      });
      this.tinted.set(tk, mats);
    }
    return mats;
  }

  private print(key: string, pts: Pt[], paint: Paint, folds: string[], seed: number): THREE.Material[] {
    const hit = this.cache.get(key);
    if (hit) {
      this.hits++;
      return hit;
    }
    this.misses++;
    const mesh = makeCard(pts, {
      paper: this.paper,
      paint,
      seed,
      thickness: THICK,
      edgeWidth: EDGE,
      pxPerUnit: this.pxPerUnit,
      back: false,
      folds,
      // Far away (a big city, fitted to the frame) the print's lips and drop shadows are below a pixel: skip them.
      effects: this.pxPerUnit >= 20 ? 1 : 0,
    });
    const mats = mesh.material as THREE.Material[];
    mesh.geometry.dispose();
    this.cache.set(key, mats);
    return mats;
  }

  /** A card mesh cut to `pts` with `mats`: geometry made once per outline and shared (every wall of a print is alike). */
  mesh(key: string, pts: Pt[], mats: THREE.Material[]): THREE.Mesh {
    const gk = `${key}|${mats.length}`;
    let proto = this.geometries.get(gk);
    if (!proto) {
      proto = makeCard(pts, { materials: mats, thickness: THICK });
      this.geometries.set(gk, proto);
    }
    const m = new THREE.Mesh(proto.geometry, mats);
    m.castShadow = m.receiveShadow = true;
    m.userData.card = proto.userData.card;
    return m;
  }

  dispose() {
    for (const m of this.geometries.values()) m.geometry.dispose();
    this.geometries.clear();
    for (const mats of this.cache.values()) {
      for (const m of mats as THREE.MeshLambertMaterial[]) {
        m.map?.dispose();
        m.emissiveMap?.dispose();
        m.dispose();
      }
    }
    for (const mats of this.tinted.values()) for (const m of mats) m.dispose();
    this.cache.clear();
    this.tinted.clear();
  }
}

const sm = (a: number, b: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

/**
 * A w x d x h block, its front wall on z = 0 from x = -w/2 to w/2, the rest behind it (z <= 0). Put it on a hinge at
 * its front edge. userData.follow(p) folds it (the hinge calls it); userData.top is a frame on the lid's top face at
 * its centre (y up, z toward the camera) for rooftop pieces; userData.front is the front wall's frame (x from 0 to w
 * along it, y up, z out of the wall) for pieces stuck on it.
 */
export function cityBlock(o: BlockOptions): THREE.Group {
  const { w, d, h, paints, prints } = o;
  const ph = o.printH ?? h;
  const variant = o.variant ?? 0;
  const wallFolds = ['bottom', 'left', 'right'];
  const pw = printLength(w);
  const pd = printLength(d);
  const wallPts = (L: number): Pt[] => P2.shape.rect(L, ph).map(([x, y]) => [x + L / 2, y] as Pt);
  // Front and back walls get one window pattern, the side walls the other: walls of a length are printed twice at
  // most, whichever building asks first, and the variant swaps which pattern faces front.
  const wallMats = (L: number, pattern: number) =>
    prints.card(`${paints.key}|${ph.toFixed(2)}|wall|${L.toFixed(1)}|${pattern}`, wallPts(L), paints.wall(pattern), wallFolds, 11 + pattern * 7, o.tint);
  const frontMats = wallMats(pw, variant);
  const eastMats = wallMats(pd, 1 - variant);
  const lidPts = P2.shape.rect(pw, pd);
  const lidMats = prints.card(`${paints.key}|roof|${pw.toFixed(1)}x${pd.toFixed(1)}`, lidPts, paints.roof, ['bottom'], 97, o.roofTint ?? o.tint);

  // Geometry comes from makeCard with prebuilt materials (no print), cut at the print's size and stretched.
  const wallCard = (L: number, mats: THREE.Material[]) => {
    const P = printLength(L);
    const m = prints.mesh(`wall|${P.toFixed(1)}x${ph.toFixed(2)}`, wallPts(P), mats);
    m.scale.set(L / P, h / ph, 1);
    return m;
  };

  const g = new THREE.Group();
  const body = new THREE.Group();
  g.add(body);
  const lengths = [w, d, w, d];
  const mats = [frontMats, eastMats, frontMats, eastMats];
  // Walls in a chain: each next wall hangs on the previous one's far edge. Standing, each joint turns 90 deg; folded,
  // the joint after the east wall turns 180 deg so the back half lies flat behind the front half (a flattened tube).
  const joints: [THREE.Group, number][] = [];
  let frame: THREE.Object3D = body;
  for (let i = 0; i < 4; i++) {
    const holder = new THREE.Group();
    if (i === 0) g.userData.front = holder;
    if (i === 0) holder.position.x = -w / 2;
    holder.add(wallCard(lengths[i], mats[i]));
    frame.add(holder);
    if (i < 3) {
      const j = new THREE.Group();
      j.position.x = lengths[i];
      holder.add(j);
      joints.push([j, i === 1 ? Math.PI : 0]);
      frame = j;
    }
  }
  // The lid: hinged on the front wall's top edge, closing back over the walls.
  const lid = new THREE.Group();
  lid.position.set(0, h, THICK * 0.6);
  const lidCard = prints.mesh(`lid|${pw.toFixed(1)}x${pd.toFixed(1)}`, lidPts, lidMats);
  lidCard.scale.set(w / pw, d / pd, 1);
  lid.add(lidCard);
  const top = new THREE.Group();
  top.rotation.x = Math.PI / 2;
  top.position.set(0, d / 2, THICK * 0.6);
  lid.add(top);
  body.add(lid);

  g.userData.top = top;
  g.userData.follow = (p: number) => {
    const e = sm(0.15, 0.75, p);
    const e2 = sm(0.55, 0.95, p);
    for (const [j, folded] of joints) {
      j.rotation.y = folded + (Math.PI / 2 - folded) * e;
      if (folded) j.position.z = -THICK * 1.3 * (1 - e);
    }
    lid.rotation.x = -(Math.PI / 2) * e2;
  };
  g.userData.follow(1);
  return g;
}
