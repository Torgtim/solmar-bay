// Procedural geometry for street furniture, beach props and palm trees.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { RNG } from '../utils.js';

const col = (hex) => {
  const c = new THREE.Color(hex);
  return [c.r, c.g, c.b];
};
const M = (x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0, sx = 1, sy = 1, sz = 1) =>
  new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz)), new THREE.Vector3(sx, sy, sz));

/** Merge [geometry, matrix, colour] parts into one geometry with a colour attribute. */
export function bake(list) {
  const parts = list.map(([g, m, c]) => {
    const x = g.index ? g.toNonIndexed() : g.clone();
    if (m) x.applyMatrix4(m);
    const n = x.attributes.position.count;
    if (!x.attributes.uv) x.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(n * 2), 2));
    const cc = new Float32Array(n * 3);
    const cv = c || [1, 1, 1];
    for (let i = 0; i < n; i++) cc.set(cv, i * 3);
    x.setAttribute('color', new THREE.BufferAttribute(cc, 3));
    for (const k of Object.keys(x.attributes)) if (!['position', 'normal', 'uv', 'color'].includes(k)) x.deleteAttribute(k);
    return x;
  });
  const g = mergeGeometries(parts);
  g.computeBoundingSphere();
  return g;
}
const box = (w, h, d) => new THREE.BoxGeometry(w, h, d);
const cyl = (rt, rb, h, s = 10, open = false) => new THREE.CylinderGeometry(rt, rb, h, s, 1, open);
const sph = (r, ws = 10, hs = 8) => new THREE.SphereGeometry(r, ws, hs);

// ------------------------------------------------------------------ lighting
export function streetLamp() {
  const grey = col(0x4a5056);
  const metal = bake([
    [cyl(0.075, 0.12, 8.6, 10), M(0, 4.3, 0), grey],
    [cyl(0.2, 0.24, 0.5, 10), M(0, 0.25, 0), grey],
    [cyl(0.05, 0.05, 2.3, 8), M(0, 8.45, 1.05, Math.PI / 2 - 0.12, 0, 0), grey],
    [box(0.42, 0.16, 0.85), M(0, 8.55, 2.25), grey],
  ]);
  const glass = bake([[box(0.34, 0.04, 0.66), M(0, 8.46, 2.25), [1, 1, 1]]]);
  const pool = new THREE.PlaneGeometry(13, 13).rotateX(-Math.PI / 2).translate(0, 0.03, 2.3);
  return { metal, glass, pool };
}

export function postLamp() {
  const dark = col(0x23272b);
  const metal = bake([
    [cyl(0.06, 0.1, 3.8, 8), M(0, 1.9, 0), dark],
    [cyl(0.16, 0.2, 0.4, 8), M(0, 0.2, 0), dark],
    [cyl(0.24, 0.12, 0.12, 8), M(0, 4.42, 0), dark],
    [cyl(0.04, 0.16, 0.14, 8), M(0, 3.82, 0), dark],
  ]);
  const glass = bake([[cyl(0.2, 0.14, 0.52, 8), M(0, 4.1, 0), [1, 1, 1]]]);
  const pool = new THREE.PlaneGeometry(9, 9).rotateX(-Math.PI / 2).translate(0, 0.03, 0);
  return { metal, glass, pool };
}

// ------------------------------------------------------------------ street furniture
export function hydrant() {
  const y = col(0xd9b227);
  const s = col(0xb9bec4);
  return bake([
    [cyl(0.13, 0.15, 0.55, 10), M(0, 0.3, 0), y],
    [cyl(0.18, 0.18, 0.06, 10), M(0, 0.05, 0), y],
    [sph(0.14, 10, 6), M(0, 0.6, 0, 0, 0, 0, 1, 0.7, 1), y],
    [cyl(0.03, 0.03, 0.08, 6), M(0, 0.72, 0), s],
    [cyl(0.055, 0.055, 0.34, 8), M(0, 0.42, 0, 0, 0, Math.PI / 2), s],
    [cyl(0.06, 0.06, 0.12, 8), M(0, 0.42, 0.12, Math.PI / 2, 0, 0), s],
  ]);
}

export function trashCan() {
  const g = col(0x1f3b2c);
  return bake([
    [cyl(0.28, 0.25, 0.95, 12, false), M(0, 0.48, 0), g],
    [cyl(0.3, 0.3, 0.06, 12), M(0, 0.98, 0), col(0x15281e)],
    [cyl(0.12, 0.12, 0.06, 10), M(0, 1.03, 0), col(0x15281e)],
  ]);
}

export function bench() {
  const wood = col(0x8a5a36);
  const iron = col(0x1d2023);
  const list = [];
  for (let i = 0; i < 4; i++) list.push([box(1.8, 0.04, 0.09), M(0, 0.46, -0.16 + i * 0.11), wood]);
  for (let i = 0; i < 3; i++) list.push([box(1.8, 0.09, 0.035), M(0, 0.62 + i * 0.12, -0.25, -0.18, 0, 0), wood]);
  for (const x of [-0.8, 0.8]) {
    list.push([box(0.06, 0.46, 0.06), M(x, 0.23, 0.15), iron]);
    list.push([box(0.06, 0.88, 0.06), M(x, 0.44, -0.24, -0.16, 0, 0), iron]);
    list.push([box(0.06, 0.04, 0.5), M(x, 0.44, -0.02), iron]);
    list.push([box(0.06, 0.04, 0.4), M(x, 0.63, 0.05), iron]);
  }
  return bake(list);
}

export function newsBox(hex) {
  const c = col(hex);
  return bake([
    [box(0.5, 0.75, 0.45), M(0, 0.62, 0), c],
    [box(0.4, 0.3, 0.02), M(0, 0.78, 0.23), col(0x2a3540)],
    [box(0.06, 0.25, 0.06), M(-0.18, 0.12, 0), col(0x333333)],
    [box(0.06, 0.25, 0.06), M(0.18, 0.12, 0), col(0x333333)],
  ]);
}

export function parkingMeter() {
  const g = col(0x5c6166);
  return bake([
    [cyl(0.04, 0.04, 1.1, 6), M(0, 0.55, 0), g],
    [box(0.22, 0.34, 0.16), M(0, 1.25, 0), col(0x2d3238)],
    [box(0.16, 0.1, 0.02), M(0, 1.32, 0.085), col(0x9fb6c0)],
    [sph(0.11, 8, 6), M(0, 1.42, 0, 0, 0, 0, 1, 0.5, 0.75), col(0x2d3238)],
  ]);
}

export function treeGrate() {
  return bake([
    [box(1.5, 0.03, 0.12), M(0, 0.165, 0.69), col(0x2a2a2a)],
    [box(1.5, 0.03, 0.12), M(0, 0.165, -0.69), col(0x2a2a2a)],
    [box(0.12, 0.03, 1.26), M(0.69, 0.165, 0), col(0x2a2a2a)],
    [box(0.12, 0.03, 1.26), M(-0.69, 0.165, 0), col(0x2a2a2a)],
    [box(1.26, 0.02, 1.26), M(0, 0.158, 0), col(0x3b3326)],
  ]);
}

export function railing() {
  const m = col(0xc9ccd0);
  return bake([
    [cyl(0.035, 0.035, 1.05, 6), M(-0.98, 0.53, 0), m],
    [box(2.0, 0.05, 0.06), M(0, 1.05, 0), m],
    [box(2.0, 0.03, 0.03), M(0, 0.55, 0), m],
  ]);
}

export function jersey() {
  const c = col(0xc8c4bb);
  return bake([
    [box(4, 0.35, 0.62), M(0, 0.17, 0), c],
    [box(4, 0.55, 0.26), M(0, 0.62, 0), c],
    [box(4, 0.06, 0.1), M(0, 0.6, 0.13, -0.5, 0, 0), col(0xd8462f)],
  ]);
}

export function acUnit() {
  const body = col(0xb9bcbe);
  return bake([
    [box(1.6, 1.1, 1.2), M(0, 0.55, 0), body],
    [cyl(0.45, 0.45, 0.04, 14), M(-0.35, 1.11, 0), col(0x2b2e31)],
    [cyl(0.45, 0.45, 0.04, 14), M(0.4, 1.11, 0), col(0x2b2e31)],
    [box(0.1, 0.4, 1.0), M(0.82, 0.3, 0), col(0x8d9194)],
  ]);
}

export function waterTank() {
  const wood = col(0x6b5240);
  const iron = col(0x2c2c2c);
  const list = [
    [cyl(1.4, 1.5, 2.8, 14), M(0, 4.4, 0), wood],
    [new THREE.ConeGeometry(1.55, 0.8, 14), M(0, 6.2, 0), col(0x3a3a3a)],
    [box(3.2, 0.12, 3.2), M(0, 2.95, 0), iron],
  ];
  for (const [x, z] of [[1, 1], [1, -1], [-1, 1], [-1, -1]]) list.push([box(0.14, 2.95, 0.14), M(x * 1.2, 1.47, z * 1.2), iron]);
  return bake(list);
}

export function roofHut() {
  return bake([
    [box(3.2, 2.8, 3.6), M(0, 1.4, 0), col(0xd8d4cc)],
    [box(1.0, 2.1, 0.06), M(0.7, 1.05, 1.82), col(0x3b3f44)],
  ]);
}

export function cafeSet(hex) {
  const white = col(0xf0f0ea);
  const c = col(hex);
  const list = [
    [cyl(0.4, 0.4, 0.04, 14), M(0, 0.74, 0), white],
    [cyl(0.03, 0.03, 0.72, 6), M(0, 0.37, 0), col(0x777777)],
    [cyl(0.02, 0.02, 2.2, 6), M(0, 1.3, 0), white],
    [new THREE.ConeGeometry(1.25, 0.45, 8, 1, true), M(0, 2.3, 0), c],
  ];
  for (const a of [0, Math.PI * 0.66, Math.PI * 1.33]) {
    const x = Math.sin(a) * 0.65;
    const z = Math.cos(a) * 0.65;
    list.push([box(0.42, 0.04, 0.42), M(x, 0.46, z, 0, a, 0), white]);
    list.push([box(0.42, 0.45, 0.04), M(x + Math.sin(a) * 0.2, 0.7, z + Math.cos(a) * 0.2, 0, a, 0), white]);
    list.push([cyl(0.02, 0.02, 0.45, 5), M(x, 0.23, z), col(0x888888)]);
  }
  return bake(list);
}

export function beachUmbrella(hexA, hexB) {
  const list = [[cyl(0.025, 0.025, 2.4, 6), M(0, 1.2, 0, 0.12, 0, 0), col(0xe8e2d4)]];
  const n = 10;
  for (let i = 0; i < n; i++) {
    const g = new THREE.ConeGeometry(1.35, 0.5, n, 1, true, (i / n) * Math.PI * 2, (Math.PI * 2) / n);
    list.push([g, M(0, 2.4, 0.15, 0.12, 0, 0), col(i % 2 ? hexA : hexB)]);
  }
  return bake(list);
}

export function lounger(hex) {
  const frame = col(0xdedede);
  return bake([
    [box(0.62, 0.06, 1.3), M(0, 0.32, 0.25), col(hex)],
    [box(0.62, 0.06, 0.7), M(0, 0.55, -0.62, -0.75, 0, 0), col(hex)],
    [box(0.04, 0.3, 0.04), M(-0.28, 0.15, 0.85), frame],
    [box(0.04, 0.3, 0.04), M(0.28, 0.15, 0.85), frame],
    [box(0.04, 0.3, 0.04), M(-0.28, 0.15, -0.3), frame],
    [box(0.04, 0.3, 0.04), M(0.28, 0.15, -0.3), frame],
  ]);
}

export function lifeguardTower(hexA, hexB) {
  const leg = col(0xe9e5da);
  const list = [];
  for (const [x, z] of [[1.1, 1.1], [1.1, -1.1], [-1.1, 1.1], [-1.1, -1.1]]) list.push([box(0.16, 2.2, 0.16), M(x, 1.1, z), leg]);
  list.push([box(2.8, 0.15, 3.4), M(0, 2.27, 0.2), leg]);
  list.push([box(2.4, 1.9, 2.4), M(0, 3.3, 0), col(hexA)]);
  list.push([box(2.42, 0.35, 2.42), M(0, 3.0, 0), col(hexB)]);
  list.push([box(2.0, 0.8, 0.05), M(0, 3.65, 1.21), col(0x24323c)]);
  list.push([box(3.0, 0.18, 3.0), M(0, 4.33, 0, 0.06, 0, 0), col(hexB)]);
  list.push([box(1.0, 0.08, 3.2), M(0, 1.1, 3.0, -0.72, 0, 0), leg]);
  list.push([cyl(0.04, 0.04, 2.4, 6), M(1.0, 5.4, -1.0), leg]);
  list.push([box(0.02, 0.6, 0.9), M(1.0, 6.2, -0.55), col(0xd8342b)]);
  return bake(list);
}

export function gasPump() {
  return bake([
    [box(1.4, 0.25, 0.7), M(0, 0.12, 0), col(0xbdbdbd)],
    [box(0.75, 1.75, 0.5), M(0, 1.1, 0), col(0xefefef)],
    [box(0.76, 0.35, 0.51), M(0, 1.8, 0), col(0x1d6fbf)],
    [box(0.4, 0.3, 0.02), M(0, 1.35, 0.26), col(0x1a2228)],
    [box(0.4, 0.3, 0.02), M(0, 1.35, -0.26), col(0x1a2228)],
    [cyl(0.03, 0.03, 0.5, 6), M(0.42, 1.0, 0.0), col(0x222222)],
  ]);
}

export function bush() {
  const g = new THREE.IcosahedronGeometry(1, 1);
  const p = g.attributes.position;
  const rng = new RNG(5);
  for (let i = 0; i < p.count; i++) {
    const k = 0.82 + rng.next() * 0.3;
    p.setXYZ(i, p.getX(i) * k, Math.max(p.getY(i) * k * 0.75, -0.1), p.getZ(i) * k);
  }
  g.computeVertexNormals();
  g.translate(0, 0.55, 0);
  // planar UVs for the leaf texture
  const uv = new Float32Array(p.count * 2);
  for (let i = 0; i < p.count; i++) {
    uv[i * 2] = p.getX(i) + p.getZ(i) * 0.5;
    uv[i * 2 + 1] = p.getY(i) + p.getZ(i) * 0.5;
  }
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  return g;
}

// ------------------------------------------------------------------ palms
/**
 * Builds a palm tree: trunk (bark material), fronds (alpha-tested frond material)
 * and a small crown with coconuts (vertex colours).
 */
export function palmTree(seed, { height = 9, lean = 1.2, fronds = 15, detail = 1 } = {}) {
  const rng = new RNG(seed);
  const radial = detail ? 9 : 5;
  const segs = detail ? 12 : 5;
  const dir = rng.range(0, Math.PI * 2);
  const top = new THREE.Vector3(Math.cos(dir) * lean, height, Math.sin(dir) * lean);
  const ctrl = new THREE.Vector3(top.x * 0.1, height * 0.6, top.z * 0.1);
  const curve = new THREE.QuadraticBezierCurve3(new THREE.Vector3(0, 0, 0), ctrl, top);

  // trunk
  const pos = [];
  const nor = [];
  const uv = [];
  const idx = [];
  for (let i = 0; i <= segs; i++) {
    const t = i / segs;
    const c = curve.getPoint(t);
    const tan = curve.getTangent(t).normalize();
    const side = new THREE.Vector3().crossVectors(tan, new THREE.Vector3(0, 0, 1)).normalize();
    const side2 = new THREE.Vector3().crossVectors(tan, side).normalize();
    const r = 0.2 * (1 - 0.32 * t) + 0.1 * Math.pow(1 - t, 8) + 0.012 * Math.sin(t * 40);
    for (let k = 0; k <= radial; k++) {
      const a = (k / radial) * Math.PI * 2;
      const n = side.clone().multiplyScalar(Math.cos(a)).addScaledVector(side2, Math.sin(a));
      pos.push(c.x + n.x * r, c.y + n.y * r, c.z + n.z * r);
      nor.push(n.x, n.y, n.z);
      uv.push(k / radial, (t * height) / 2);
    }
  }
  for (let i = 0; i < segs; i++) {
    for (let k = 0; k < radial; k++) {
      const a = i * (radial + 1) + k;
      const b = a + radial + 1;
      idx.push(a, b, a + 1, a + 1, b, b + 1);
    }
  }
  const trunk = new THREE.BufferGeometry();
  trunk.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  trunk.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  trunk.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  trunk.setIndex(idx);

  // fronds
  const fp = [];
  const fn = [];
  const fu = [];
  const fi = [];
  const up = new THREE.Vector3(0, 1, 0);
  const steps = detail ? 9 : 4;
  for (let f = 0; f < fronds; f++) {
    const az = f * 2.39996 + rng.range(-0.2, 0.2);
    const tier = f / fronds;
    const elev = tier < 0.25 ? rng.range(0.7, 1.05) : tier < 0.6 ? rng.range(0.15, 0.5) : rng.range(-0.35, 0.05);
    const L = rng.range(3.3, 4.6) * (tier < 0.25 ? 0.85 : 1);
    const droop = tier < 0.25 ? rng.range(0.25, 0.45) : rng.range(0.5, 0.85);
    const W = rng.range(0.55, 0.72);
    const h = new THREE.Vector3(Math.cos(az), 0, Math.sin(az));
    const d0 = h.clone().multiplyScalar(Math.cos(elev)).addScaledVector(up, Math.sin(elev));
    const base = fp.length / 3;
    const pt = (s) => top.clone().addScaledVector(d0, L * s).addScaledVector(up, -droop * L * s * s);
    for (let i = 0; i <= steps; i++) {
      const s = i / steps;
      const p = pt(s);
      const tan = pt(Math.min(1, s + 0.02)).sub(pt(Math.max(0, s - 0.02))).normalize();
      const S = new THREE.Vector3().crossVectors(tan, up).normalize();
      const U = new THREE.Vector3().crossVectors(S, tan).normalize();
      const w = W * Math.pow(Math.sin(Math.PI * Math.min(1, s * 1.05 + 0.04)), 0.65);
      const fold = 0.38;
      const l = p.clone().addScaledVector(S, w).addScaledVector(U, w * fold);
      const r = p.clone().addScaledVector(S, -w).addScaledVector(U, w * fold);
      for (const [v, u] of [[l, 0], [p, 0.5], [r, 1]]) {
        fp.push(v.x, v.y, v.z);
        fn.push(U.x, U.y, U.z);
        fu.push(u, s);
      }
    }
    for (let i = 0; i < steps; i++) {
      const a = base + i * 3;
      const b = a + 3;
      fi.push(a, b, a + 1, a + 1, b, b + 1);
      fi.push(a + 1, b + 1, a + 2, a + 2, b + 1, b + 2);
    }
  }
  const frondsGeo = new THREE.BufferGeometry();
  frondsGeo.setAttribute('position', new THREE.Float32BufferAttribute(fp, 3));
  frondsGeo.setAttribute('normal', new THREE.Float32BufferAttribute(fn, 3));
  frondsGeo.setAttribute('uv', new THREE.Float32BufferAttribute(fu, 2));
  frondsGeo.setIndex(fi);
  frondsGeo.computeBoundingSphere();

  const crownList = [[sph(0.3, 8, 6), M(top.x, top.y - 0.1, top.z, 0, 0, 0, 1, 1.3, 1), col(0x5b4a2c)]];
  if (detail) {
    for (let i = 0; i < 4; i++) {
      const a = rng.range(0, Math.PI * 2);
      crownList.push([sph(0.11, 7, 5), M(top.x + Math.cos(a) * 0.22, top.y - 0.3, top.z + Math.sin(a) * 0.22), col(0x6b5a1e)]);
    }
  }
  const crown = bake(crownList);
  trunk.computeBoundingSphere();
  return { trunk, fronds: frondsGeo, crown };
}
