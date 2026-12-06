// Original procedural car designs. Each body is lofted from cross sections
// (wheel arches, greenhouse, windshield rake) and dressed with lights, trim,
// mirrors, plates and a simple interior. Car frame: +Z forward, +X left, Y up,
// origin on the ground at the middle of the car.
import * as THREE from 'three';
import { mergeGeometries, toCreasedNormals } from 'three/addons/utils/BufferGeometryUtils.js';
import { clamp, lerp } from '../utils.js';

export const PAINTS = [
  0xb31b1b, 0xf2f2f0, 0x111214, 0x9aa1a7, 0x1d3f7a, 0x5c6b78, 0x2f5d50, 0xc9a86b, 0x6cb8e0, 0xe36b1f, 0x7a1f2b, 0xe8d24a,
];

// Profiles are [t, value] pairs where t goes from 0 (rear bumper) to 1 (front bumper).
export const CAR_SPECS = {
  coupe: {
    name: 'Vortex GT', length: 4.55, width: 1.94, front: 0.98, rear: 0.92, track: 1.64, wheelR: 0.345, tireW: 0.27,
    bottom: [[0, 0.36], [0.06, 0.2], [0.94, 0.19], [1, 0.32]],
    belt: [[0, 0.76], [0.03, 0.88], [0.14, 0.92], [0.36, 0.93], [0.6, 0.91], [0.86, 0.8], [0.97, 0.7], [1, 0.58]],
    roof: [[0.16, 0.93], [0.27, 1.17], [0.37, 1.255], [0.5, 1.255], [0.59, 1.13], [0.69, 0.92]],
    hw: [[0, 0.84], [0.05, 0.94], [0.22, 0.99], [0.5, 0.95], [0.8, 0.97], [0.95, 0.9], [1, 0.78]],
    roofHW: 0.64, seat: [0.37, 0.46, -0.12], mirrorT: 0.66, doors: [0.6, 0.36],
    physics: { mass: 1480, torque: 520, redline: 7600, gears: [3.3, 2.35, 1.8, 1.42, 1.15, 0.95], final: 3.5, drive: 'rwd', grip: 1.55, steer: 0.6, stiffness: 42, rest: 0.24, travel: 0.17, cdA: 0.6, down: 0.9, brake: 1.15 },
  },
  sedan: {
    name: 'Meridian', length: 4.9, width: 1.86, front: 0.98, rear: 1.07, track: 1.6, wheelR: 0.335, tireW: 0.235,
    bottom: [[0, 0.42], [0.07, 0.24], [0.93, 0.23], [1, 0.38]],
    belt: [[0, 0.84], [0.03, 0.95], [0.2, 0.99], [0.5, 0.98], [0.75, 0.96], [0.93, 0.88], [1, 0.72]],
    roof: [[0.2, 0.99], [0.29, 1.33], [0.38, 1.44], [0.58, 1.44], [0.67, 1.3], [0.76, 0.97]],
    hw: [[0, 0.8], [0.05, 0.92], [0.5, 0.95], [0.93, 0.92], [1, 0.76]],
    roofHW: 0.67, seat: [0.37, 0.52, -0.2], mirrorT: 0.73, doors: [0.71, 0.5, 0.29],
    physics: { mass: 1520, torque: 265, redline: 6700, gears: [3.6, 2.2, 1.5, 1.15, 0.92, 0.76], final: 3.7, drive: 'fwd', grip: 1.22, steer: 0.6, stiffness: 34, rest: 0.28, travel: 0.2, cdA: 0.66, down: 0.2, brake: 1.0 },
  },
  suv: {
    name: 'Atlas', length: 4.85, width: 1.96, front: 0.95, rear: 1.05, track: 1.68, wheelR: 0.38, tireW: 0.255,
    bottom: [[0, 0.56], [0.07, 0.34], [0.93, 0.34], [1, 0.52]],
    belt: [[0, 1.02], [0.03, 1.1], [0.2, 1.13], [0.6, 1.12], [0.83, 1.08], [0.96, 1.0], [1, 0.88]],
    roof: [[0.02, 1.12], [0.06, 1.62], [0.15, 1.72], [0.6, 1.73], [0.7, 1.6], [0.8, 1.12]],
    hw: [[0, 0.88], [0.05, 0.96], [0.5, 0.97], [0.93, 0.95], [1, 0.84]],
    roofHW: 0.74, seat: [0.38, 0.72, -0.15], mirrorT: 0.77, doors: [0.74, 0.5, 0.27],
    physics: { mass: 2050, torque: 400, redline: 6200, gears: [3.9, 2.4, 1.6, 1.2, 0.98, 0.8], final: 3.4, drive: 'awd', grip: 1.12, steer: 0.58, stiffness: 30, rest: 0.32, travel: 0.24, cdA: 0.95, down: 0.1, brake: 1.0 },
  },
  compact: {
    name: 'Pico', length: 3.95, width: 1.76, front: 0.82, rear: 0.66, track: 1.52, wheelR: 0.31, tireW: 0.205,
    bottom: [[0, 0.4], [0.08, 0.22], [0.92, 0.22], [1, 0.36]],
    belt: [[0, 0.9], [0.04, 0.96], [0.3, 0.98], [0.7, 0.95], [0.9, 0.86], [1, 0.72]],
    roof: [[0.03, 0.97], [0.07, 1.36], [0.15, 1.47], [0.55, 1.48], [0.68, 1.3], [0.78, 0.94]],
    hw: [[0, 0.86], [0.05, 0.94], [0.5, 0.96], [0.93, 0.92], [1, 0.8]],
    roofHW: 0.66, seat: [0.35, 0.55, -0.12], mirrorT: 0.75, doors: [0.73, 0.38],
    physics: { mass: 1150, torque: 165, redline: 6800, gears: [3.7, 2.1, 1.4, 1.05, 0.86], final: 4.0, drive: 'fwd', grip: 1.15, steer: 0.64, stiffness: 36, rest: 0.26, travel: 0.2, cdA: 0.62, down: 0.1, brake: 0.95 },
  },
};
export const MODEL_IDS = Object.keys(CAR_SPECS);

function interp(table, t) {
  if (t <= table[0][0]) return table[0][1];
  for (let i = 1; i < table.length; i++) {
    if (t <= table[i][0]) {
      const [t0, v0] = table[i - 1];
      const [t1, v1] = table[i];
      const k = (t - t0) / (t1 - t0);
      const s = k * k * (3 - 2 * k);
      return lerp(v0, v1, s);
    }
  }
  return table[table.length - 1][1];
}

/** Geometry for one car spec: body (paint), trim, glass, lights + metadata. Cached. */
const cache = new Map();
export function getCarGeometry(id) {
  if (cache.has(id)) return cache.get(id);
  const spec = CAR_SPECS[id];
  const L = spec.length;
  const HW = spec.width / 2;
  const axleF = L / 2 - spec.front;
  const axleR = -L / 2 + spec.rear;
  const Ra = spec.wheelR + 0.055;
  const inner = spec.track / 2 - spec.tireW / 2 - 0.06;
  const roofT0 = spec.roof[0][0];
  const roofT1 = spec.roof[spec.roof.length - 1][0];

  const archY = (z) => {
    let y = -1;
    for (const za of [axleF, axleR]) {
      const d = z - za;
      if (Math.abs(d) < Ra) y = Math.max(y, spec.wheelR + Math.sqrt(Ra * Ra - d * d));
    }
    return y;
  };
  const roofAt = (t) => (t > roofT0 && t < roofT1 ? interp(spec.roof, t) : interp(spec.belt, t) + 0.035);

  const section = (t) => {
    const z = -L / 2 + t * L;
    const bottom = interp(spec.bottom, t);
    const belt = interp(spec.belt, t);
    const roof = Math.max(roofAt(t), belt + 0.035);
    const cab = clamp((roof - belt - 0.05) / 0.25, 0, 1);
    const hw = interp(spec.hw, t) * HW;
    const rhw = lerp(hw * 0.8, spec.roofHW, cab);
    const a = archY(z);
    const yA = Math.max(bottom, a);
    const pts = [
      [0, bottom],
      [Math.min(inner, hw * 0.8), bottom],
      [Math.min(inner, hw * 0.8), yA],
      [hw * 0.97, Math.max(bottom + 0.07, a)],
      [hw, Math.max(a + 0.045, lerp(bottom, belt, 0.45))],
      [hw * 0.985, belt - 0.06],
      [hw * 0.95, belt],
      [lerp(hw * 0.84, hw * 0.92, cab), belt + lerp(0.014, 0.025, cab)],
      [lerp(hw * 0.58, rhw, cab), lerp(belt + 0.027, roof - 0.075, cab)],
      [lerp(hw * 0.3, rhw * 0.9, cab), lerp(belt + 0.033, roof - 0.012, cab)],
      [0, roof],
    ];
    const ring = [];
    for (const [x, y] of pts) ring.push([x, y, z]);
    for (let i = pts.length - 2; i >= 1; i--) ring.push([-pts[i][0], pts[i][1], z]);
    return { ring, cab, roof, belt, bottom, hw, z, t };
  };

  // section positions: denser at the ends and through the wheel arches
  const ts = [];
  for (let i = 0; i <= 64; i++) {
    const u = i / 64;
    ts.push(0.5 - 0.5 * Math.cos(u * Math.PI) * 0.15 + (u - 0.5) * 0.85);
  }
  const t0 = ts[0];
  const t1 = ts[ts.length - 1];
  for (let i = 0; i < ts.length; i++) ts[i] = (ts[i] - t0) / (t1 - t0);
  const secs = ts.map(section);

  const buckets = { paint: [], trim: [], glass: [] };
  const tri = (bucket, a, b, c) => bucket.push(...a, ...b, ...c);
  const N = secs[0].ring.length;
  const half = 10; // ring index of the roof centre
  for (let i = 0; i < secs.length - 1; i++) {
    const A = secs[i];
    const B = secs[i + 1];
    const slope = Math.abs(B.roof - A.roof) / Math.max(1e-4, B.z - A.z);
    const cab = Math.min(A.cab, B.cab);
    const tm = (A.t + B.t) / 2;
    const bPillar = spec.doors.slice(1).some((d) => Math.abs(tm - d) < 0.012);
    for (let k = 0; k < N; k++) {
      const k2 = (k + 1) % N;
      const e = k < half ? k : N - 1 - k; // band index mirrored for the left side (0..9)
      let bucket = buckets.paint;
      if (e <= 2) bucket = buckets.trim;
      else if (e === 7 && cab > 0.55) bucket = bPillar ? buckets.trim : buckets.glass;
      else if (e === 8 && cab > 0.55) bucket = slope > 0.5 ? buckets.trim : buckets.glass;
      else if (e === 9 && cab > 0.55 && slope > 0.5) bucket = buckets.glass;
      const a = A.ring[k];
      const b = A.ring[k2];
      const c = B.ring[k2];
      const d = B.ring[k];
      // outward winding: ring goes from bottom centre up the right (+X) side
      tri(bucket, a, c, d);
      tri(bucket, a, b, c);
    }
  }
  // end caps (fan)
  const cap = (s, front) => {
    const c = [0, (s.bottom + s.belt) / 2, s.z];
    for (let k = 0; k < N; k++) {
      const a = s.ring[k];
      const b = s.ring[(k + 1) % N];
      if (front) tri(buckets.paint, c, a, b);
      else tri(buckets.paint, c, b, a);
    }
  };
  cap(secs[0], false);
  cap(secs[secs.length - 1], true);

  const toGeo = (arr) => {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(arr, 3));
    g.computeVertexNormals();
    return toCreasedNormals(g, THREE.MathUtils.degToRad(38));
  };
  const body = toGeo(buckets.paint);
  let trim = toGeo(buckets.trim);
  const glass = toGeo(buckets.glass);

  // ---------- details
  const fs = secs[secs.length - 2];
  const rs = secs[1];
  const box = (w, h, d, x, y, z, ry = 0, rx = 0) => {
    const g = new THREE.BoxGeometry(w, h, d);
    g.applyMatrix4(new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, 0)), new THREE.Vector3(1, 1, 1)));
    return g;
  };
  const colorize = (g, c) => {
    const n = g.attributes.position.count;
    const arr = new Float32Array(n * 3);
    const col = new THREE.Color(c);
    for (let i = 0; i < n; i++) arr.set([col.r, col.g, col.b], i * 3);
    g.setAttribute('color', new THREE.BufferAttribute(arr, 3));
    g.deleteAttribute('uv');
    return g.index ? g.toNonIndexed() : g;
  };
  const trimParts = [];
  const lightParts = [];
  const light = (g, c, type) => {
    const x = colorize(g, c);
    const n = x.attributes.position.count;
    x.setAttribute('lightType', new THREE.BufferAttribute(new Float32Array(n).fill(type), 1));
    lightParts.push(x);
  };
  const DARK = 0x16181a;
  const zF = L / 2;
  const zR = -L / 2;
  // grille + lower intake + front plate
  trimParts.push(colorize(box(fs.hw * 1.05, 0.13, 0.12, 0, fs.belt - 0.19, zF - 0.04), DARK));
  trimParts.push(colorize(box(fs.hw * 1.3, 0.1, 0.1, 0, fs.bottom + 0.09, zF - 0.03), 0x0d0e0f));
  trimParts.push(colorize(box(0.5, 0.11, 0.02, 0, fs.bottom + 0.2, zF + 0.012), 0xe8e8e2));
  // rear plate + diffuser + exhaust
  trimParts.push(colorize(box(0.32, 0.16, 0.02, 0, rs.belt - 0.26, zR - 0.012), 0xe8e8e2));
  trimParts.push(colorize(box(rs.hw * 1.4, 0.12, 0.1, 0, rs.bottom + 0.08, zR + 0.03), 0x0d0e0f));
  for (const s of [-1, 1]) {
    const ex = new THREE.CylinderGeometry(0.045, 0.045, 0.16, 10).rotateX(Math.PI / 2).translate(s * rs.hw * 0.55, rs.bottom + 0.06, zR + 0.02);
    trimParts.push(colorize(ex, 0x8a8f94));
  }
  // lights: headlights (type 0), tail (1), reverse (2)
  for (const s of [-1, 1]) {
    light(box(0.4, 0.1, 0.16, s * fs.hw * 0.66, fs.belt - 0.08, zF - 0.06, s * 0.28), 0xdfe6ea, 0);
    light(box(0.38, 0.085, 0.1, s * rs.hw * 0.68, rs.belt - 0.07, zR + 0.03, -s * 0.22), 0xa5120f, 1);
    light(box(0.1, 0.05, 0.08, s * rs.hw * 0.4, rs.belt - 0.1, zR + 0.02), 0xd8d8d8, 2);
  }
  light(box(0.5, 0.03, 0.04, 0, rs.belt + 0.01, zR + 0.06), 0xa5120f, 1);
  // mirrors
  const ms = section(spec.mirrorT);
  for (const s of [-1, 1]) {
    trimParts.push(colorize(box(0.06, 0.04, 0.12, s * (ms.hw * 0.95 + 0.03), ms.belt + 0.05, ms.z - 0.05), DARK));
    trimParts.push(colorize(box(0.1, 0.11, 0.16, s * (ms.hw * 0.95 + 0.1), ms.belt + 0.09, ms.z - 0.08, -s * 0.15), DARK));
  }
  // door seams and handles
  for (const d of spec.doors) {
    const sc = section(d);
    for (const s of [-1, 1]) {
      const p = sc.ring;
      for (let k = 3; k < 6; k++) {
        const a = p[k];
        const b = p[k + 1];
        const h = b[1] - a[1];
        const x = (a[0] + b[0]) / 2;
        const g = box(0.006, Math.abs(h) + 0.01, 0.007, s * (x + 0.004), (a[1] + b[1]) / 2, sc.z, 0, 0);
        g.rotateZ(0);
        trimParts.push(colorize(g, 0x070707));
      }
    }
  }
  for (const d of spec.doors.slice(0, -1)) {
    const sc = section(d - 0.035);
    for (const s of [-1, 1]) trimParts.push(colorize(box(0.02, 0.025, 0.13, s * (sc.hw * 0.985 + 0.005), sc.belt - 0.09, sc.z), 0x2b2e31));
  }
  // interior: seats, dashboard, steering wheel (so the cabin is not empty)
  const seatY = spec.seat[1];
  for (const s of [-1, 1]) {
    trimParts.push(colorize(box(0.5, 0.12, 0.5, s * spec.seat[0], seatY - 0.06, spec.seat[2]), 0x1e1f22));
    trimParts.push(colorize(box(0.5, 0.62, 0.12, s * spec.seat[0], seatY + 0.25, spec.seat[2] - 0.3, 0, -0.2), 0x1e1f22));
  }
  const dashZ = section(spec.mirrorT - 0.02).z;
  trimParts.push(colorize(box(HW * 1.7, 0.22, 0.35, 0, interp(spec.belt, spec.mirrorT) - 0.05, dashZ - 0.1), 0x121314));
  const wheel = new THREE.TorusGeometry(0.19, 0.022, 6, 18);
  wheel.applyMatrix4(new THREE.Matrix4().compose(new THREE.Vector3(spec.seat[0], seatY + 0.34, spec.seat[2] + 0.38), new THREE.Quaternion().setFromEuler(new THREE.Euler(-0.42, 0, 0)), new THREE.Vector3(1, 1, 1)));
  trimParts.push(colorize(wheel, 0x0c0c0c));

  const trimMain = trim;
  trimMain.setAttribute('color', new THREE.BufferAttribute(new Float32Array(trimMain.attributes.position.count * 3).fill(0.012), 3));
  trim = mergeGeometries([trimMain, ...trimParts.map((g) => { g.computeVertexNormals(); return g; })]);
  const lights = mergeGeometries(lightParts.map((g) => { g.computeVertexNormals(); return g; }));
  for (const g of [body, trim, glass, lights]) g.computeBoundingSphere();

  const out = {
    spec, body, trim, glass, lights,
    axleF, axleR,
    seat: new THREE.Vector3(spec.seat[0], spec.seat[1], spec.seat[2]),
    door: new THREE.Vector3(HW + 0.75, 0, spec.seat[2] + 0.25),
    doorR: new THREE.Vector3(-(HW + 0.75), 0, spec.seat[2] + 0.25),
    collider: {
      lower: { hx: HW - 0.04, y0: interp(spec.bottom, 0.5) + 0.02, y1: interp(spec.belt, 0.5), hz: L / 2 - 0.08 },
      cabin: { hx: spec.roofHW, y1: interp(spec.roof, 0.45) - 0.03, z0: -L / 2 + roofT0 * L + 0.25, z1: -L / 2 + roofT1 * L - 0.3 },
    },
  };
  cache.set(id, out);
  return out;
}

/** Shared unit wheel (radius 1, width 1, axle along X): tyre and rim. */
let wheelGeo = null;
export function getWheelGeometry() {
  if (wheelGeo) return wheelGeo;
  const prof = [[0.63, -0.42], [0.86, -0.5], [0.96, -0.46], [1.0, -0.34], [1.0, 0.34], [0.96, 0.46], [0.86, 0.5], [0.63, 0.42]].map(([r, y]) => new THREE.Vector2(r, y));
  const tyre = new THREE.LatheGeometry(prof, 28).rotateZ(-Math.PI / 2);
  const parts = [];
  const add = (g, c) => {
    const n = g.attributes.position.count;
    const col = new THREE.Color(c);
    const arr = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) arr.set([col.r, col.g, col.b], i * 3);
    g.setAttribute('color', new THREE.BufferAttribute(arr, 3));
    if (g.attributes.uv) g.deleteAttribute('uv');
    parts.push(g.index ? g.toNonIndexed() : g);
  };
  add(new THREE.CylinderGeometry(0.64, 0.64, 0.82, 24, 1, true).rotateZ(Math.PI / 2), 0x2b2d30); // barrel
  add(new THREE.CylinderGeometry(0.5, 0.5, 0.06, 24).rotateZ(Math.PI / 2).translate(0.05, 0, 0), 0x3a3d40); // brake disc
  add(new THREE.CylinderGeometry(0.15, 0.17, 0.12, 14).rotateZ(Math.PI / 2).translate(0.38, 0, 0), 0xc8ccd0); // hub
  add(new THREE.TorusGeometry(0.62, 0.035, 6, 28).rotateY(Math.PI / 2).translate(0.4, 0, 0), 0xd4d8dc); // lip
  for (let i = 0; i < 5; i++) {
    const a = (i / 5) * Math.PI * 2;
    const s = new THREE.BoxGeometry(0.08, 0.5, 0.13);
    s.translate(0, 0.36, 0);
    s.rotateX(a);
    s.translate(0.37, 0, 0);
    add(s, 0xc4c8cc);
  }
  const rim = mergeGeometries(parts);
  rim.computeVertexNormals();
  wheelGeo = { tyre, rim };
  return wheelGeo;
}
