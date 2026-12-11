// Freezing: once a hinged piece has risen and stopped moving, its cards are baked into shared meshes, one per material,
// and the piece itself is hidden. A city of a few hundred buildings is thousands of cards (walls, lids, shafts,
// tanks), each a draw call twice over (the shadow pass and the colour pass); frozen, it is one draw call per printed
// material, which the shared prints keep to a few hundred at most. Thaw brings the pieces back (for a scene change
// that folds the city away).

import * as THREE from 'three';
import { cloneMaterial } from './kit/paperkit-3d.js';
import type { Hinge } from './kit/paperkit-3d.js';

interface Entry {
  h: Hinge;
  last: number;
  still: number;
}

/** A batch's vertices for one material, gathered before it is turned into a mesh. */
interface Bucket {
  material: THREE.Material;
  pos: number[];
  col: number[];
  nrm: number[];
  uv: number[];
}

const WHITE = new THREE.Color(1, 1, 1);

/** Seconds a hinge must stay put, at its open pose, before it is frozen. */
const STILL = 0.4;
/** Seconds between freezes: frozen pieces go into batches, not one mesh per piece. */
const EVERY = 0.75;

export class Freezer {
  readonly group = new THREE.Group();
  private live: Entry[] = [];
  private frozen: Hinge[] = [];
  private clock = 0;
  private batches = 0;
  private materials = new Map<string, THREE.MeshLambertMaterial>();
  /** Hinges baked so far, and meshes they became. */
  stats = { pieces: 0, meshes: 0 };

  /** Watch a hinge: it is frozen once it is open and still. */
  add(h: Hinge) {
    this.live.push({ h, last: h.p, still: 0 });
  }

  /** Hinges still moving (update these each frame). */
  get moving(): Hinge[] {
    return this.live.map((e) => e.h);
  }

  update(dt: number) {
    for (const e of this.live) {
      const p = e.h.p;
      e.still = Math.abs(p - 1) < 2e-3 && Math.abs(p - e.last) < 1e-4 ? e.still + dt : 0;
      e.last = p;
    }
    this.clock += dt;
    if (this.clock < EVERY) return;
    this.clock = 0;
    const ready = this.live.filter((e) => e.still >= STILL);
    if (ready.length > 0) {
      this.live = this.live.filter((e) => e.still < STILL);
      this.frozen.push(...ready.map((e) => e.h));
      this.bake(ready.map((e) => e.h));
      this.batches++;
    } else if (this.live.length === 0 && this.batches > 1) {
      // Everything has settled: fold the batches into one set, one mesh per material.
      this.clear();
      this.bake(this.frozen);
      this.batches = 1;
    }
  }

  /** The material baked pieces of a print are drawn with: the print's, white, coloured by vertex. */
  private baked(base: THREE.MeshLambertMaterial): THREE.Material {
    let m = this.materials.get(base.uuid);
    if (!m) {
      m = cloneMaterial(base);
      m.color?.set(1, 1, 1);
      m.vertexColors = true;
      this.materials.set(base.uuid, m);
    }
    return m;
  }

  private clear() {
    for (const m of this.group.children) (m as THREE.Mesh).geometry.dispose();
    this.group.clear();
  }

  private bake(hinges: Hinge[]) {
    const buckets = new Map<string, Bucket>();
    const p = new THREE.Vector3();
    const n = new THREE.Vector3();
    const normalMatrix = new THREE.Matrix3();
    for (const h of hinges) {
      h.group.updateMatrixWorld(true);
      h.group.traverse((o) => {
        if (!(o instanceof THREE.Mesh) || !o.visible) return;
        const geo = o.geometry as THREE.BufferGeometry;
        const pos = geo.getAttribute('position');
        const nrm = geo.getAttribute('normal');
        const uv = geo.getAttribute('uv');
        if (!pos || !nrm || !uv || geo.index) return; // cards are unindexed; anything else is left alone
        normalMatrix.getNormalMatrix(o.matrixWorld);
        const mats = Array.isArray(o.material) ? o.material : [o.material];
        const groups = geo.groups.length > 0 ? geo.groups : [{ start: 0, count: pos.count, materialIndex: 0 }];
        for (const g of groups) {
          const material = mats[g.materialIndex ?? 0] as THREE.MeshLambertMaterial | undefined;
          if (!material) continue;
          // Tinted copies of one print share a bucket: the tint goes into the vertex colours.
          const base = (material.userData.base as THREE.MeshLambertMaterial | undefined) ?? material;
          let b = buckets.get(base.uuid);
          if (!b) {
            b = { material: this.baked(base), pos: [], col: [], nrm: [], uv: [] };
            buckets.set(base.uuid, b);
          }
          const tint = material.color ?? WHITE;
          const end = Math.min(pos.count, g.start + g.count);
          for (let i = g.start; i < end; i++) {
            p.fromBufferAttribute(pos, i).applyMatrix4(o.matrixWorld);
            n.fromBufferAttribute(nrm, i).applyMatrix3(normalMatrix).normalize();
            b.pos.push(p.x, p.y, p.z);
            b.nrm.push(n.x, n.y, n.z);
            b.uv.push(uv.getX(i), uv.getY(i));
            b.col.push(tint.r, tint.g, tint.b);
          }
        }
      });
      h.group.visible = false;
    }
    for (const b of buckets.values()) {
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(b.pos, 3));
      geo.setAttribute('normal', new THREE.Float32BufferAttribute(b.nrm, 3));
      geo.setAttribute('uv', new THREE.Float32BufferAttribute(b.uv, 2));
      geo.setAttribute('color', new THREE.Float32BufferAttribute(b.col, 3));
      geo.computeBoundingSphere();
      const mesh = new THREE.Mesh(geo, b.material);
      mesh.castShadow = mesh.receiveShadow = true;
      this.group.add(mesh);
    }
    this.stats.pieces = this.frozen.length;
    this.stats.meshes = this.group.children.length;
  }

  /** Stop watching these hinges (they are leaving the scene); baked ones are thawed first, so none stays drawn. */
  remove(gone: Set<Hinge>) {
    if (gone.size === 0) return;
    if (this.frozen.some((h) => gone.has(h))) this.thaw();
    this.live = this.live.filter((e) => !gone.has(e.h));
  }

  /** Put every frozen piece back on its hinge and drop the baked meshes. */
  thaw() {
    this.clear();
    this.batches = 0;
    for (const h of this.frozen) {
      h.group.visible = true;
      this.live.push({ h, last: h.p, still: 0 });
    }
    this.frozen = [];
    this.stats.meshes = 0;
  }

  dispose() {
    this.clear();
    for (const m of this.materials.values()) m.dispose();
    this.materials.clear();
  }
}
