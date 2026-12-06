// Geometry helpers: a small builder for merged static meshes with metre-scaled UVs.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

const WHITE = [1, 1, 1];

export class GeoBuilder {
  constructor() {
    this.p = [];
    this.n = [];
    this.u = [];
    this.c = [];
    this.i = [];
    this.extra = [];
  }
  get vcount() {
    return this.p.length / 3;
  }
  get empty() {
    return this.p.length === 0 && this.extra.length === 0;
  }

  /** a,b,c,d counter-clockwise when seen from the front. */
  quad(a, b, c, d, nrm, uvs, color = WHITE) {
    const base = this.vcount;
    const vs = [a, b, c, d];
    for (let k = 0; k < 4; k++) {
      const v = vs[k];
      this.p.push(v[0], v[1], v[2]);
      this.n.push(nrm[0], nrm[1], nrm[2]);
      this.u.push(uvs[k][0], uvs[k][1]);
      this.c.push(color[0], color[1], color[2]);
    }
    this.i.push(base, base + 1, base + 2, base, base + 2, base + 3);
  }

  /** Horizontal rectangle facing up, UV in metres / tile. */
  floor(x0, z0, x1, z1, y, tile = 1, color = WHITE) {
    const t = 1 / tile;
    this.quad([x0, y, z1], [x1, y, z1], [x1, y, z0], [x0, y, z0], [0, 1, 0],
      [[x0 * t, -z1 * t], [x1 * t, -z1 * t], [x1 * t, -z0 * t], [x0 * t, -z0 * t]], color);
  }

  /**
   * Vertical wall on one side of an axis-aligned box.
   * side: 'px' | 'nx' | 'pz' | 'nz'. uvFn(s, y) maps (distance along wall from its left edge, height) to UV.
   */
  wall(side, x0, z0, x1, z1, y0, y1, uvFn, color = WHITE) {
    let a, b, c, d, n, L;
    switch (side) {
      case 'px': a = [x1, y0, z1]; b = [x1, y0, z0]; c = [x1, y1, z0]; d = [x1, y1, z1]; n = [1, 0, 0]; L = z1 - z0; break;
      case 'nx': a = [x0, y0, z0]; b = [x0, y0, z1]; c = [x0, y1, z1]; d = [x0, y1, z0]; n = [-1, 0, 0]; L = z1 - z0; break;
      case 'pz': a = [x0, y0, z1]; b = [x1, y0, z1]; c = [x1, y1, z1]; d = [x0, y1, z1]; n = [0, 0, 1]; L = x1 - x0; break;
      default: a = [x1, y0, z0]; b = [x0, y0, z0]; c = [x0, y1, z0]; d = [x1, y1, z0]; n = [0, 0, -1]; L = x1 - x0; break;
    }
    this.quad(a, b, c, d, n, [uvFn(0, y0), uvFn(L, y0), uvFn(L, y1), uvFn(0, y1)], color);
    return L;
  }

  /** Axis-aligned box with world-scaled UVs on every face. */
  box(x0, y0, z0, x1, y1, z1, { tile = 1, color = WHITE, top = true, bottom = false, sides = true } = {}) {
    const t = 1 / tile;
    if (sides) {
      for (const s of ['px', 'nx', 'pz', 'nz']) this.wall(s, x0, z0, x1, z1, y0, y1, (u, y) => [u * t, y * t], color);
    }
    if (top) this.floor(x0, z0, x1, z1, y1, tile, color);
    if (bottom) {
      this.quad([x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1], [0, -1, 0],
        [[x0 * t, z0 * t], [x1 * t, z0 * t], [x1 * t, z1 * t], [x0 * t, z1 * t]], color);
    }
  }

  /** Merge an existing geometry (any primitive) with a transform and flat colour. */
  add(geometry, matrix, color = WHITE) {
    let g = geometry.index ? geometry.toNonIndexed() : geometry.clone();
    if (matrix) g.applyMatrix4(matrix);
    if (!g.attributes.uv) g.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array(g.attributes.position.count * 2), 2));
    const n = g.attributes.position.count;
    const col = new Float32Array(n * 3);
    for (let k = 0; k < n; k++) col.set(color, k * 3);
    g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    for (const key of Object.keys(g.attributes)) if (!['position', 'normal', 'uv', 'color'].includes(key)) g.deleteAttribute(key);
    this.extra.push(g);
  }

  build() {
    const parts = [];
    if (this.p.length) {
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(this.p, 3));
      g.setAttribute('normal', new THREE.Float32BufferAttribute(this.n, 3));
      g.setAttribute('uv', new THREE.Float32BufferAttribute(this.u, 2));
      g.setAttribute('color', new THREE.Float32BufferAttribute(this.c, 3));
      g.setIndex(this.i);
      parts.push(this.extra.length ? g.toNonIndexed() : g);
    }
    parts.push(...this.extra);
    if (!parts.length) return null;
    const out = parts.length === 1 ? parts[0] : mergeGeometries(parts, false);
    out.computeBoundingSphere();
    return out;
  }
}

/** A set of builders keyed by material name, turned into meshes for one chunk. */
export class MeshBatch {
  constructor() {
    this.b = new Map();
  }
  get(key) {
    if (!this.b.has(key)) this.b.set(key, new GeoBuilder());
    return this.b.get(key);
  }
  toGroup(materials, { castShadow = true, receiveShadow = true, noShadow = [] } = {}) {
    const group = new THREE.Group();
    for (const [key, builder] of this.b) {
      const g = builder.build();
      if (!g) continue;
      const mat = materials[key];
      if (!mat) {
        console.warn('Missing material', key);
        continue;
      }
      const mesh = new THREE.Mesh(g, mat);
      mesh.castShadow = castShadow && !noShadow.includes(key);
      mesh.receiveShadow = receiveShadow;
      mesh.name = key;
      group.add(mesh);
    }
    return group;
  }
}

/** Lathe/cylinder helpers that produce indexed geometry with normals and UVs. */
export function cylinder(rTop, rBot, h, seg = 12, open = false) {
  const g = new THREE.CylinderGeometry(rTop, rBot, h, seg, 1, open);
  return g;
}
