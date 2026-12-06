// Builds the island: ground, sidewalks, buildings, markings, parks, the promenade
// and all street furniture. Static geometry is merged per block (one "chunk").
import * as THREE from 'three';
import { MeshBatch, GeoBuilder } from './geo.js';
import { planBlock, emitBuilding, GROUND } from './buildings.js';
import * as PM from './propModels.js';
import { RNG } from '../utils.js';
import { GROUP, groups } from '../shared.js';

const SLAB = 0.15; // sidewalk / block height
const WHITE = [0.86, 0.86, 0.84];
const YELLOW = [0.88, 0.6, 0.1];

// ------------------------------------------------------------------ prop types
export function definePropTypes(props, lib, quality) {
  const m = lib.m;
  const far = quality.propDist;
  const lit = (geoms, extra = {}) => [
    { geometry: geoms.metal, material: m.paintedMetal, castShadow: true },
    { geometry: geoms.glass, material: m.lampGlass },
    { geometry: geoms.pool, material: m.lightPool, receiveShadow: false, ...extra },
  ];
  props.define('lamp', { radius: 9, collider: { type: 'cyl', r: 0.14, h: 3.5 }, lods: [{ maxDist: Math.max(far, 300), parts: lit(PM.streetLamp()) }] });
  props.define('postLamp', { radius: 5, collider: { type: 'cyl', r: 0.12, h: 3 }, lods: [{ maxDist: far, parts: lit(PM.postLamp()) }] });

  const palms = [
    ['palmA', { height: 11.5, lean: 0.7, fronds: 16 }, 11],
    ['palmB', { height: 8.5, lean: 1.9, fronds: 15 }, 22],
    ['palmC', { height: 6.2, lean: 0.9, fronds: 14 }, 33],
  ];
  for (const [name, o, seed] of palms) {
    const hi = PM.palmTree(seed, { ...o, detail: 1 });
    const lo = PM.palmTree(seed, { ...o, fronds: 9, detail: 0 });
    props.define(name, {
      radius: o.height * 0.8,
      collider: { type: 'cyl', r: 0.24, h: 4 },
      lods: [
        { maxDist: quality.shadowSize >= 2048 ? 110 : 65, parts: [
          { geometry: hi.trunk, material: m.bark, castShadow: true },
          { geometry: hi.fronds, material: m.frond, castShadow: quality.palmShadows, depthMaterial: m.frondDepth },
          { geometry: hi.crown, material: m.plastic },
        ] },
        { maxDist: far * 1.3, parts: [
          { geometry: lo.trunk, material: m.bark, castShadow: quality.shadowSize >= 2048 },
          { geometry: lo.fronds, material: m.frond, castShadow: quality.shadowSize >= 2048, depthMaterial: m.frondDepth },
        ] },
      ],
    });
  }
  const simple = (name, geometry, maxDist, collider = null, radius = 1.5, material = m.plastic, castShadow = false) =>
    props.define(name, { radius, collider, lods: [{ maxDist, parts: [{ geometry, material, castShadow }] }] });
  simple('hydrant', PM.hydrant(), 120, { type: 'cyl', r: 0.17, h: 0.8 }, 1);
  simple('trash', PM.trashCan(), 140, { type: 'cyl', r: 0.3, h: 1.0 }, 1);
  simple('bench', PM.bench(), 140, { type: 'box', hx: 0.95, hy: 0.45, hz: 0.3 }, 1.5, m.plastic, true);
  simple('newsBlue', PM.newsBox(0x2160a8), 110, { type: 'box', hx: 0.26, hy: 0.5, hz: 0.24 }, 1);
  simple('newsRed', PM.newsBox(0xb02a24), 110, { type: 'box', hx: 0.26, hy: 0.5, hz: 0.24 }, 1);
  simple('meter', PM.parkingMeter(), 90, { type: 'cyl', r: 0.06, h: 1.4 }, 1);
  simple('grate', PM.treeGrate(), 90, null, 1.2);
  simple('railing', PM.railing(), 140, { type: 'box', hx: 1.0, hy: 0.55, hz: 0.06 }, 1.5, m.paintedMetal);
  simple('jersey', PM.jersey(), 300, { type: 'box', hx: 2.0, hy: 0.45, hz: 0.32 }, 2.5, m.plastic, true);
  simple('ac', PM.acUnit(), far * 1.4, null, 1.5, m.paintedMetal, true);
  simple('tank', PM.waterTank(), far * 1.5, null, 4, m.plastic, true);
  simple('hut', PM.roofHut(), far * 1.6, null, 3, m.plastic, true);
  simple('pump', PM.gasPump(), 140, { type: 'box', hx: 0.7, hy: 1.0, hz: 0.36 }, 1.5);
  simple('lounger0', PM.lounger(0x2b8fd6), 160, null, 1.2);
  simple('lounger1', PM.lounger(0xf2f2ec), 160, null, 1.2);
  simple('lounger2', PM.lounger(0xe8664f), 160, null, 1.2);
  ['0xd94f4f', '0x2f8fd8', '0xf0b630', '0x34b39a'].forEach((h, i) => simple('umbrella' + i, PM.beachUmbrella(Number(h), 0xf6f3ea), 220, null, 2.2));
  [[0xf28c8c], [0x6fc7c0], [0xf2c46b]].forEach(([h], i) => simple('cafe' + i, PM.cafeSet(h), 150, { type: 'cyl', r: 0.45, h: 0.8 }, 1.6));
  [[0xf6a6b2, 0x55c3d6], [0xffd36e, 0xe2574c], [0x8fd9b6, 0xf39a6b]].forEach(([a, b], i) =>
    simple('lifeguard' + i, PM.lifeguardTower(a, b), 420, { type: 'box', hx: 1.4, hy: 2.2, hz: 1.4 }, 4, m.plastic, true));
  props.define('bush', { radius: 1.2, lods: [{ maxDist: 160, parts: [{ geometry: PM.bush(), material: m.hedge, castShadow: true }] }] });
  const beacon = new THREE.BoxGeometry(0.5, 0.5, 0.5).translate(0, 0.25, 0);
  props.define('beacon', { radius: 1, lods: [{ maxDist: 2000, parts: [{ geometry: beacon, material: m.beacon }] }] });
}

// ------------------------------------------------------------------ city
export function buildCity({ scene, physics, lib, layout, props, signs, quality }) {
  const R = physics.R;
  const world = physics.world;
  const rng = new RNG(20261204);
  const stucco = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.88 });
  const fountainWater = new THREE.MeshStandardMaterial({ color: 0x2f6f7c, roughness: 0.04, metalness: 0.2 });
  const mats = {
    asphalt: lib.m.asphalt, sidewalk: lib.m.sidewalk, concrete: lib.m.concrete, pavers: lib.m.pavers,
    grass: lib.m.grass, roof: lib.m.roof, hedge: lib.m.hedge, storefront: lib.m.storefront,
    stucco, neon: signs.material, markings: lib.m.markings, lampGlass: lib.m.lampGlass, fwater: fountainWater,
    f_deco: lib.m.facade.deco, f_glass: lib.m.facade.glass, f_apartment: lib.m.facade.apartment,
    f_office: lib.m.facade.office, f_med: lib.m.facade.med,
  };
  const noShadow = ['asphalt', 'sidewalk', 'grass', 'pavers', 'markings', 'neon', 'lampGlass', 'fwater'];
  const chunks = [];
  const colliders = [];
  const fixed = (desc) => {
    const c = world.createCollider(desc.setCollisionGroups(groups(GROUP.STATIC, GROUP.ALL)).setFriction(0.9));
    colliders.push(c);
    return c;
  };
  const boxC = (x0, y0, z0, x1, y1, z1) =>
    fixed(R.ColliderDesc.cuboid((x1 - x0) / 2, (y1 - y0) / 2, (z1 - z0) / 2).setTranslation((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2));

  // Everything static goes into one batch: one merged mesh per material keeps
  // draw calls low on phones (the whole island is only a few hundred metres).
  const all = new MeshBatch();

  // ---------------------------------------------------------- ground + seawalls
  const I = layout.island;
  const global = all;
  global.get('asphalt').floor(I.x0, I.z0, I.x1 - 2, I.z1, 0, 5);
  boxC(I.x0, -8, I.z0, I.x1, 0, I.z1);
  const wallUV = (s, y) => [s / 3, y / 3];
  const cw = global.get('concrete');
  cw.wall('nx', I.x0, I.z0, I.x1, I.z1, -5, 0, wallUV);
  cw.wall('nz', I.x0, I.z0, I.x1, I.z1, -5, 0, wallUV);
  cw.wall('pz', I.x0, I.z0, I.x1, I.z1, -5, 0, wallUV);

  // ---------------------------------------------------------- road markings
  const mk = global.get('markings');
  buildMarkings(mk, layout);

  // ---------------------------------------------------------- blocks
  const hotelCounter = { next: 0 };
  const features = {};
  const buildingsOut = [];
  for (const block of layout.blocks) {
    const batch = all;
    const { x0, x1, z0, z1 } = block;
    // curb faces + collider
    for (const s of ['px', 'nx', 'pz', 'nz']) batch.get('concrete').wall(s, x0, z0, x1, z1, 0, SLAB, (u, y) => [u / 1.5, y / 1.5]);
    boxC(x0, 0, z0, x1, SLAB, z1);

    if (block.kind === 'waterfront') {
      buildWaterfront(batch, block, props, rng);
    } else {
      // sidewalk ring
      const sw = batch.get('sidewalk');
      sw.floor(x0, z0, x1, z0 + 4, SLAB, 3);
      sw.floor(x0, z1 - 4, x1, z1, SLAB, 3);
      sw.floor(x0, z0 + 4, x0 + 4, z1 - 4, SLAB, 3);
      sw.floor(x1 - 4, z0 + 4, x1, z1 - 4, SLAB, 3);
      if (block.kind === 'park') buildPark(batch, block, props, rng, fixed, R);
      else {
        sw.floor(x0 + 4, z0 + 4, x1 - 4, z1 - 4, SLAB, 3);
        const plan = planBlock(block, rng, hotelCounter);
        for (const b of plan.buildings) {
          emitBuilding(batch, b);
          for (const p of b.parts) boxC(p.x0, p.y0, p.z0, p.x1, p.y1, p.z1);
          decorateRoof(b, props, rng);
          if (b.hotel) buildHotelExtras(batch, b, signs, rng, boxC);
          buildingsOut.push(b);
        }
        for (const t of plan.terraces) buildTerrace(batch, t, props, rng, boxC);
        if (plan.gas) features.gas = buildGasStation(batch, plan.gas, props, boxC, layout);
        if (plan.lot) buildParkingLot(batch, plan.lot, layout);
      }
    }
  }

  // ---------------------------------------------------------- promenade
  const P = layout.promenade;
  const pb = all;
  const pxEnd = P.x1 - 2.5;
  pb.get('sidewalk').floor(P.x0, P.z0, P.x0 + 4, P.z1, SLAB, 3);
  pb.get('pavers').floor(P.x0 + 4, P.z0, pxEnd, P.z1, SLAB, 2);
  for (const s of ['nx', 'px', 'pz', 'nz']) pb.get('concrete').wall(s, P.x0, P.z0, pxEnd, P.z1, -0.4, SLAB, (u, y) => [u / 1.5, y / 1.5]);
  boxC(P.x0, 0, P.z0, pxEnd, SLAB, P.z1);
  // low coral-stone wall with gaps for beach access
  const wallX0 = pxEnd - 1.4;
  let zc = P.z0 + 2;
  while (zc < P.z1 - 2) {
    const len = Math.min(46, P.z1 - 2 - zc);
    pb.get('stucco').box(wallX0, SLAB, zc, pxEnd, SLAB + 0.62, zc + len, { tile: 1, color: [0.93, 0.88, 0.78] });
    boxC(wallX0, SLAB, zc, pxEnd, SLAB + 0.62, zc + len);
    zc += len + 4.5;
  }
  placePromenadeProps(layout, props, rng);

  // ---------------------------------------------------------- street props
  placeStreetProps(layout, props, rng);

  const group = all.toGroup(mats, { noShadow });
  scene.add(group);
  chunks.push({ group });

  return {
    chunks,
    buildings: buildingsOut,
    features,
    materials: { stucco, fountainWater },
    group,
  };
}

// ------------------------------------------------------------------ pieces
function buildMarkings(mk, layout) {
  const y = 0.012;
  const rect = (x0, z0, x1, z1, c) => mk.floor(Math.min(x0, x1), Math.min(z0, z1), Math.max(x0, x1), Math.max(z0, z1), y, 1, c);
  const { nsRoads, ewRoads } = layout;

  const segments = (r, crosses, coordKey) => {
    // stretches of road r between the intersections with `crosses`
    const lo = r.dir === 'ns' ? r.z0 : r.x0;
    const hi = r.dir === 'ns' ? r.z1 : r.x1;
    const cuts = crosses.map((c) => [c[coordKey] - c.w / 2 - 4.6, c[coordKey] + c.w / 2 + 4.6]).filter(([a, b]) => b > lo && a < hi);
    const segs = [];
    let cur = lo;
    for (const [a, b] of cuts.sort((p, q) => p[0] - q[0])) {
      if (a > cur) segs.push([cur, a]);
      cur = Math.max(cur, b);
    }
    if (cur < hi) segs.push([cur, hi]);
    return segs;
  };

  const linesAlong = (r, a, b) => {
    // draw lines for a road stretch [a, b] along its axis
    const along = (off0, off1, s0, s1, c) => (r.dir === 'ns' ? rect(r.x + off0, s0, r.x + off1, s1, c) : rect(s0, r.z + off0, s1, r.z + off1, c));
    along(-0.2, -0.08, a, b, YELLOW);
    along(0.08, 0.2, a, b, YELLOW);
    if (r.lanes === 4) {
      for (let s = a + 1; s < b - 3; s += 9) {
        along(-3.56, -3.44, s, s + 3, WHITE);
        along(3.44, 3.56, s, s + 3, WHITE);
      }
      along(-r.w / 2 + 0.25, -r.w / 2 + 0.37, a, b, WHITE);
      along(r.w / 2 - 0.37, r.w / 2 - 0.25, a, b, WHITE);
    } else {
      along(-3.56, -3.44, a, b, WHITE);
      along(3.44, 3.56, a, b, WHITE);
      if (r.parking) {
        for (let s = a + 3.1; s < b; s += 6.2) {
          along(-r.w / 2, -3.5, s - 0.05, s + 0.05, WHITE);
          along(3.5, r.w / 2, s - 0.05, s + 0.05, WHITE);
        }
      }
    }
  };
  for (const r of nsRoads) for (const [a, b] of segments({ ...r, dir: 'ns', z0: ewRoads[0].z, z1: ewRoads[ewRoads.length - 1].z }, ewRoads, 'z')) linesAlong({ ...r, dir: 'ns' }, a, b);
  for (const r of ewRoads) for (const [a, b] of segments({ ...r, dir: 'ew', x0: nsRoads[0].x, x1: nsRoads[nsRoads.length - 1].x }, nsRoads, 'x')) linesAlong({ ...r, dir: 'ew' }, a, b);

  // crosswalks and stop lines
  for (const it of layout.intersections) {
    const { x: X, z: Z } = it;
    const wn = it.ns.w;
    const we = it.ew.w;
    const hasN = Z > ewRoads[0].z;
    const hasS = Z < ewRoads[ewRoads.length - 1].z;
    const hasW = X > nsRoads[0].x;
    const hasE = X < nsRoads[nsRoads.length - 1].x;
    const zebraNS = (zA, zB) => {
      for (let x = X - wn / 2 + 0.6; x < X + wn / 2 - 0.5; x += 0.95) rect(x, zA, x + 0.5, zB, WHITE);
    };
    const zebraEW = (xA, xB) => {
      for (let z = Z - we / 2 + 0.6; z < Z + we / 2 - 0.5; z += 0.95) rect(xA, z, xB, z + 0.5, WHITE);
    };
    if (hasN) {
      zebraNS(Z - we / 2 - 3.6, Z - we / 2 - 0.6);
      rect(X - wn / 2 + 0.3, Z - we / 2 - 4.5, X - 0.25, Z - we / 2 - 4.05, WHITE);
    }
    if (hasS) {
      zebraNS(Z + we / 2 + 0.6, Z + we / 2 + 3.6);
      rect(X + 0.25, Z + we / 2 + 4.05, X + wn / 2 - 0.3, Z + we / 2 + 4.5, WHITE);
    }
    if (hasW) {
      zebraEW(X - wn / 2 - 3.6, X - wn / 2 - 0.6);
      rect(X - wn / 2 - 4.5, Z + 0.25, X - wn / 2 - 4.05, Z + we / 2 - 0.3, WHITE);
    }
    if (hasE) {
      zebraEW(X + wn / 2 + 0.6, X + wn / 2 + 3.6);
      rect(X + wn / 2 + 4.05, Z - we / 2 + 0.3, X + wn / 2 + 4.5, Z - 0.25, WHITE);
    }
  }
}

function decorateRoof(b, props, rng) {
  const [x0, x1, z0, z1] = b.footprint;
  const y = b.roofTop;
  const w = x1 - x0;
  const d = z1 - z0;
  const n = Math.min(6, 1 + Math.floor((w * d) / 260));
  for (let i = 0; i < n; i++) props.add('ac', rng.range(x0 + 2.5, x1 - 2.5), y, rng.range(z0 + 2.5, z1 - 2.5), rng.pick([0, Math.PI / 2]));
  if ((b.style === 'deco' || b.style === 'med') && rng.chance(0.45) && w > 12 && d > 12) props.add('tank', rng.range(x0 + 4, x1 - 4), y, rng.range(z0 + 4, z1 - 4), rng.range(0, 6));
  if (rng.chance(0.7) && w > 10 && d > 10) props.add('hut', rng.range(x0 + 3, x1 - 3), y, rng.range(z0 + 3, z1 - 3), rng.pick([0, Math.PI / 2, Math.PI]));
  if (b.tower) {
    props.add('beacon', x0 + 0.6, y, z0 + 0.6);
    props.add('beacon', x1 - 0.6, y, z1 - 0.6);
  }
}

function neonQuad(gb, a, b, c, d, n, uv) {
  const [u0, v0, u1, v1] = uv;
  gb.quad(a, b, c, d, n, [[u0, v0], [u1, v0], [u1, v1], [u0, v1]]);
}

function buildHotelExtras(batch, b, signs, rng, boxC) {
  const [x0, x1, z0, z1] = b.footprint;
  const h = b.h;
  const tint = b.parts[0].tint;
  const finTint = [Math.min(1, tint[0] * 1.08), Math.min(1, tint[1] * 1.08), Math.min(1, tint[2] * 1.08)];
  const zf = z0 + (z1 - z0) * 0.22;
  const st = batch.get('stucco');
  // vertical fin with stacked neon letters on both faces
  const fy0 = Math.max(GROUND + 0.6, h * 0.42);
  const fy1 = h + 3.6;
  st.box(x1, GROUND + 0.4, zf - 0.28, x1 + 1.5, fy1, zf + 0.28, { tile: 1, color: finTint });
  const neon = batch.get('neon');
  const uvV = signs.uvV(b.hotel.name);
  neonQuad(neon, [x1 + 0.12, fy0, zf + 0.3], [x1 + 1.38, fy0, zf + 0.3], [x1 + 1.38, fy1 - 0.3, zf + 0.3], [x1 + 0.12, fy1 - 0.3, zf + 0.3], [0, 0, 1], uvV);
  neonQuad(neon, [x1 + 1.38, fy0, zf - 0.3], [x1 + 0.12, fy0, zf - 0.3], [x1 + 0.12, fy1 - 0.3, zf - 0.3], [x1 + 1.38, fy1 - 0.3, zf - 0.3], [0, 0, -1], uvV);
  // front parapet with the hotel name
  const zs = z0 + (z1 - z0) * 0.62;
  const W = Math.min(7.2, (z1 - z0) * 0.55);
  st.box(x1 - 0.5, h, zs - W / 2 - 0.6, x1, h + 2.1, zs + W / 2 + 0.6, { tile: 1, color: tint });
  neonQuad(neon, [x1 + 0.04, h + 0.2, zs + W / 2], [x1 + 0.04, h + 0.2, zs - W / 2], [x1 + 0.04, h + 0.2 + W / 4, zs - W / 2], [x1 + 0.04, h + 0.2 + W / 4, zs + W / 2], [1, 0, 0], signs.uvH(b.hotel.name));
  // canopy over the entrance
  const ze = (z0 + z1) / 2;
  st.box(x1, 3.4, ze - 2.2, x1 + 2.6, 3.62, ze + 2.2, { tile: 1, color: [0.97, 0.97, 0.95] });
  batch.get('lampGlass').quad([x1 + 0.2, 3.39, ze - 2], [x1 + 2.4, 3.39, ze - 2], [x1 + 2.4, 3.39, ze + 2], [x1 + 0.2, 3.39, ze + 2], [0, -1, 0], [[0, 0], [1, 0], [1, 1], [0, 1]]);
}

function buildTerrace(batch, t, props, rng, boxC) {
  const { x0, x1, z0, z1 } = t;
  batch.get('pavers').floor(x0, z0, x1, z1, SLAB + 0.03, 2);
  const zc = (z0 + z1) / 2;
  const hz = batch.get('hedge');
  const hx0 = x1 - 0.9;
  const hedgeSeg = (a, b) => {
    if (b - a < 1) return;
    hz.box(hx0, SLAB, a, x1 - 0.1, SLAB + 0.75, b, { tile: 1.2 });
    boxC(hx0, SLAB, a, x1 - 0.1, SLAB + 0.75, b);
  };
  hedgeSeg(z0 + 0.4, zc - 1.8);
  hedgeSeg(zc + 1.8, z1 - 0.4);
  for (let z = z0 + 2.2; z < z1 - 1.5; z += 3.6) {
    if (Math.abs(z - zc) < 2.2) continue;
    props.add('cafe' + rng.int(0, 2), x0 + 2.1, SLAB + 0.03, z, rng.range(0, 6));
  }
}

function buildGasStation(batch, g, props, boxC, layout) {
  const { x0, x1, z0, z1 } = g;
  batch.get('concrete').floor(x0, z0, x1, z1, SLAB + 0.03, 3);
  const cx0 = x0 + 3;
  const cx1 = x1 - 13;
  const cz0 = z0 + 3;
  const cz1 = z1 - 3;
  const st = batch.get('stucco');
  st.box(cx0, 5.4, cz0, cx1, 6.2, cz1, { tile: 1, color: [0.95, 0.95, 0.95], bottom: false });
  st.box(cx0 - 0.02, 5.6, cz0 - 0.02, cx1 + 0.02, 6.0, cz1 + 0.02, { tile: 1, color: [0.12, 0.45, 0.85], top: false });
  batch.get('lampGlass').quad([cx0 + 0.5, 5.39, cz0 + 0.5], [cx1 - 0.5, 5.39, cz0 + 0.5], [cx1 - 0.5, 5.39, cz1 - 0.5], [cx0 + 0.5, 5.39, cz1 - 0.5], [0, -1, 0], [[0, 0], [1, 0], [1, 1], [0, 1]]);
  const cols = [[cx0 + 2, cz0 + 2], [cx1 - 2, cz0 + 2], [cx0 + 2, cz1 - 2], [cx1 - 2, cz1 - 2]];
  for (const [x, z] of cols) {
    st.box(x - 0.3, SLAB, z - 0.3, x + 0.3, 5.4, z + 0.3, { tile: 1, color: [0.9, 0.9, 0.9] });
    boxC(x - 0.3, SLAB, z - 0.3, x + 0.3, 5.4, z + 0.3);
  }
  const mx = (cx0 + cx1) / 2;
  for (const z of [cz0 + (cz1 - cz0) * 0.33, cz0 + (cz1 - cz0) * 0.67]) {
    props.add('pump', mx - 4, SLAB + 0.03, z, Math.PI / 2);
    props.add('pump', mx + 4, SLAB + 0.03, z, Math.PI / 2);
    layout.parking.push({ x: mx - 7, z, yaw: Math.PI, lot: true });
  }
  // kiosk
  const kb = { parts: [{ x0: x1 - 11, x1: x1 - 1, z0: z0 + 4, z1: z1 - 4, y0: 0, y1: GROUND, style: 'office', tint: [1, 1, 1], shop: true }], uOff: 6 };
  emitBuilding(batch, kb);
  boxC(x1 - 11, 0, z0 + 4, x1 - 1, GROUND, z1 - 4);
  return { x: mx, z: (cz0 + cz1) / 2, x0, x1, z0, z1 };
}

function buildParkingLot(batch, lot, layout) {
  const { x0, x1, z0, z1 } = lot;
  batch.get('asphalt').floor(x0, z0, x1, z1, SLAB + 0.02, 5);
  const mk = batch.get('markings');
  const rows = [x0 + 6, x1 - 6];
  for (const xr of rows) {
    for (let z = z0 + 1; z + 2.8 < z1 - 1; z += 2.8) {
      mk.floor(xr - 5.5, z, xr + 0.0 - 0.6, z + 0.12, SLAB + 0.035, 1, WHITE);
      layout.parking.push({ x: xr - 3, z: z + 1.4, yaw: xr < (x0 + x1) / 2 ? -Math.PI / 2 : Math.PI / 2, lot: true, perpendicular: true });
    }
  }
}

function buildPark(batch, b, props, rng, fixed, R) {
  const { x0, x1, z0, z1 } = b;
  const cx = (x0 + x1) / 2;
  const cz = (z0 + z1) / 2;
  const ix0 = x0 + 4;
  const ix1 = x1 - 4;
  const iz0 = z0 + 4;
  const iz1 = z1 - 4;
  const pw = 2.5;
  const g = batch.get('grass');
  g.floor(ix0, iz0, cx - pw, cz - pw, SLAB, 4);
  g.floor(cx + pw, iz0, ix1, cz - pw, SLAB, 4);
  g.floor(ix0, cz + pw, cx - pw, iz1, SLAB, 4);
  g.floor(cx + pw, cz + pw, ix1, iz1, SLAB, 4);
  const pv = batch.get('pavers');
  pv.floor(cx - pw, iz0, cx + pw, iz1, SLAB, 2);
  pv.floor(ix0, cz - pw, cx - pw, cz + pw, SLAB, 2);
  pv.floor(cx + pw, cz - pw, ix1, cz + pw, SLAB, 2);
  // fountain in the middle
  const basin = new THREE.CylinderGeometry(4.2, 4.4, 0.7, 28);
  const inner = new THREE.CylinderGeometry(3.85, 3.85, 0.05, 28);
  const col1 = new THREE.CylinderGeometry(0.35, 0.5, 2.2, 12);
  const bowl = new THREE.CylinderGeometry(1.3, 0.4, 0.4, 16);
  const c = batch.get('concrete');
  c.add(basin, new THREE.Matrix4().makeTranslation(cx, SLAB + 0.35, cz));
  c.add(col1, new THREE.Matrix4().makeTranslation(cx, SLAB + 1.1, cz));
  c.add(bowl, new THREE.Matrix4().makeTranslation(cx, SLAB + 2.2, cz));
  batch.get('fwater').add(inner, new THREE.Matrix4().makeTranslation(cx, SLAB + 0.6, cz));
  fixed(R.ColliderDesc.cylinder(0.4, 4.3).setTranslation(cx, SLAB + 0.35, cz));
  // palms, bushes, benches, lamps
  for (let i = 0; i < 26; i++) {
    const x = rng.range(ix0 + 3, ix1 - 3);
    const z = rng.range(iz0 + 3, iz1 - 3);
    if (Math.abs(x - cx) < 6 || Math.abs(z - cz) < 6) continue;
    props.add(rng.pick(['palmA', 'palmB', 'palmC']), x, SLAB, z, rng.range(0, 6), rng.range(0.85, 1.15));
  }
  for (let i = 0; i < 30; i++) {
    const x = rng.range(ix0 + 2, ix1 - 2);
    const z = rng.range(iz0 + 2, iz1 - 2);
    if (Math.abs(x - cx) < 5 || Math.abs(z - cz) < 5) continue;
    props.add('bush', x, SLAB, z, rng.range(0, 6), rng.range(0.6, 1.3));
  }
  for (const s of [-1, 1]) {
    for (let k = 1; k <= 3; k++) {
      props.add('bench', cx + s * (pw + 0.6), SLAB, cz + k * 14, s > 0 ? -Math.PI / 2 : Math.PI / 2);
      props.add('bench', cx + s * (pw + 0.6), SLAB, cz - k * 14, s > 0 ? -Math.PI / 2 : Math.PI / 2);
      props.add('postLamp', cx + s * (pw + 0.5), SLAB, cz + k * 14 + 7, 0);
      props.add('postLamp', cx + s * (pw + 0.5), SLAB, cz - k * 14 - 7, 0);
    }
  }
}

function buildWaterfront(batch, b, props, rng) {
  const { x0, x1, z0, z1, side } = b;
  const walk = 5;
  const sw = 4;
  if (side === 'w') {
    batch.get('pavers').floor(x0, z0, x0 + walk, z1, SLAB, 2);
    batch.get('grass').floor(x0 + walk, z0, x1 - sw, z1, SLAB, 4);
    batch.get('sidewalk').floor(x1 - sw, z0, x1, z1, SLAB, 3);
    for (let z = z0 + 1; z < z1 - 1; z += 2) props.add('railing', x0 + 0.25, SLAB, z + 1, Math.PI / 2);
    for (let z = z0 + 10; z < z1 - 6; z += 15) props.add(rng.pick(['palmA', 'palmB']), x0 + walk + 4 + rng.range(0, 6), SLAB, z + rng.range(-3, 3), rng.range(0, 6), rng.range(0.85, 1.1));
    for (let z = z0 + 18; z < z1; z += 30) {
      props.add('postLamp', x0 + walk + 0.4, SLAB, z, 0);
      props.add('bench', x0 + 1.4, SLAB, z + 8, -Math.PI / 2);
    }
  } else {
    const north = side === 'n';
    const wz0 = north ? z0 : z1 - walk;
    const wz1 = north ? z0 + walk : z1;
    const gz0 = north ? z0 + walk : z0 + sw;
    const gz1 = north ? z1 - sw : z1 - walk;
    batch.get('pavers').floor(x0, wz0, x1, wz1, SLAB, 2);
    batch.get('grass').floor(x0, gz0, x1, gz1, SLAB, 4);
    if (north) batch.get('sidewalk').floor(x0, z1 - sw, x1, z1, SLAB, 3);
    else batch.get('sidewalk').floor(x0, z0, x1, z0 + sw, SLAB, 3);
    const edgeZ = north ? z0 + 0.25 : z1 - 0.25;
    for (let x = x0 + 1; x < x1 - 1; x += 2) props.add('railing', x + 1, SLAB, edgeZ, 0);
    for (let x = x0 + 10; x < x1 - 6; x += 16) props.add(rng.pick(['palmA', 'palmB', 'palmC']), x + rng.range(-3, 3), SLAB, (gz0 + gz1) / 2 + rng.range(-3, 3), rng.range(0, 6));
    for (let x = x0 + 20; x < x1; x += 32) {
      props.add('postLamp', x, SLAB, north ? wz1 - 0.4 : wz0 + 0.4, 0);
      props.add('bench', x + 9, SLAB, north ? z0 + 1.4 : z1 - 1.4, north ? Math.PI : 0);
    }
  }
}

function placePromenadeProps(layout, props, rng) {
  const P = layout.promenade;
  for (let z = P.z0 + 6; z < P.z1 - 4; z += 10.5) {
    props.add('grate', P.x0 + 2.1, 0, z);
    props.add(rng.chance(0.7) ? 'palmB' : 'palmA', P.x0 + 2.1, SLAB, z, rng.range(0, 6), rng.range(0.9, 1.15));
  }
  for (let z = P.z0 + 12; z < P.z1; z += 26) props.add('postLamp', P.x0 + 10.5, SLAB, z, 0);
  for (let z = P.z0 + 20; z < P.z1; z += 21) props.add('bench', P.x1 - 4.9, SLAB, z, Math.PI / 2);
  for (let z = P.z0 + 30; z < P.z1; z += 62) props.add('trash', P.x0 + 4.8, SLAB, z, 0);
  // beach
  const B = layout.beach;
  let k = 0;
  for (let z = -350; z <= 350; z += 140) props.add('lifeguard' + (k++ % 3), 266, beachY(266), z + rng.range(-10, 10), Math.PI / 2 + rng.range(-0.1, 0.1));
  for (let i = 0; i < 34; i++) {
    const zc = rng.range(-380, 380);
    const xc = rng.range(242, 275);
    const n = rng.int(1, 4);
    const um = 'umbrella' + rng.int(0, 3);
    for (let j = 0; j < n; j++) {
      const x = xc + j * 3.2;
      const z = zc + rng.range(-1, 1);
      props.add(um, x, beachY(x), z, rng.range(0, 6));
      props.add('lounger' + rng.int(0, 2), x + 0.9, beachY(x), z + 1.4, Math.PI + rng.range(-0.2, 0.2));
    }
  }
  void B;
}

/** Beach height profile (must match water shader and beach mesh). */
export function beachY(x, z = 0) {
  let y;
  if (x < 232) y = 0.05;
  else if (x < 282) y = 0.05 - (x - 232) * 0.0125 + 0.12 * Math.sin(x * 0.35 + z * 0.05) * Math.sin(z * 0.11) * Math.max(0, 1 - Math.abs(x - 248) / 16);
  else if (x < 305) y = -0.575 - (x - 282) * 0.045;
  else if (x < 420) y = -1.61 - (x - 305) * 0.038;
  else y = -5.98 - (x - 420) * 0.02;
  const tz = Math.abs(z) - 405;
  if (tz > 0) y -= tz * 0.09;
  return y;
}

function placeStreetProps(layout, props, rng) {
  const { nsRoads, ewRoads } = layout;
  const nearCross = (v, crosses, key, pad) => crosses.some((c) => Math.abs(v - c[key]) < c.w / 2 + pad);
  const zMin = ewRoads[0].z;
  const zMax = ewRoads[ewRoads.length - 1].z;
  const xMin = nsRoads[0].x;
  const xMax = nsRoads[nsRoads.length - 1].x;
  const deco = (x) => x > 90;

  for (const r of nsRoads) {
    for (const s of [-1, 1]) {
      const x = r.x + s * (r.w / 2 + 0.55);
      if (x < layout.island.x0 + 2 || x > layout.promenade.x0 + 0.5) continue;
      let i = 0;
      for (let z = zMin + 14; z < zMax - 10; z += 31, i++) {
        if (nearCross(z, ewRoads, 'z', 9)) continue;
        props.add('lamp', x, SLAB, z + (s > 0 ? 9 : 0), s < 0 ? Math.PI / 2 : -Math.PI / 2);
      }
      const palmy = r.parking || deco(r.x) || r.x === 0;
      if (palmy) {
        for (let z = zMin + 20; z < zMax - 10; z += 15.5) {
          if (nearCross(z, ewRoads, 'z', 10)) continue;
          const px = x + s * 1.3;
          if (s > 0 && px > layout.promenade.x0 - 0.5) continue;
          props.add('grate', px, 0, z + 4);
          props.add(rng.pick(['palmA', 'palmB', 'palmC']), px, SLAB, z + 4, rng.range(0, 6), rng.range(0.85, 1.12));
        }
      }
    }
  }
  for (const r of ewRoads) {
    for (const s of [-1, 1]) {
      const z = r.z + s * (r.w / 2 + 0.55);
      for (let x = xMin + 14; x < xMax - 10; x += 31) {
        if (nearCross(x, nsRoads, 'x', 9)) continue;
        props.add('lamp', x + (s > 0 ? 11 : 0), SLAB, z, s < 0 ? 0 : Math.PI);
      }
      if (r.z === 0 || Math.abs(r.z) === 130) {
        for (let x = xMin + 18; x < xMax - 10; x += 16) {
          if (nearCross(x, nsRoads, 'x', 10)) continue;
          props.add('grate', x + 5, 0, z + s * 1.3);
          props.add(rng.pick(['palmA', 'palmB', 'palmC']), x + 5, SLAB, z + s * 1.3, rng.range(0, 6), rng.range(0.85, 1.12));
        }
      }
      if (r.parking) {
        for (let x = xMin + 12; x < xMax - 10; x += 12.4) {
          if (nearCross(x, nsRoads, 'x', 9)) continue;
          props.add('meter', x, SLAB, z + s * 0.35, s < 0 ? Math.PI : 0);
        }
      }
    }
  }
  // corner furniture for every intersection
  for (const it of layout.intersections) {
    const corners = [[-1, -1], [1, -1], [-1, 1], [1, 1]];
    for (const [sx, sz] of corners) {
      const x = it.x + sx * (it.ns.w / 2 + 2.2);
      const z = it.z + sz * (it.ew.w / 2 + 2.2);
      if (x < layout.island.x0 + 1 || x > layout.promenade.x0 || z < layout.island.z0 + 1 || z > layout.island.z1 - 1) continue;
      const r = rng.next();
      if (r < 0.3) props.add('hydrant', x + sx * 0.8, SLAB, z - sz * 4, 0);
      else if (r < 0.55) props.add('trash', x, SLAB, z - sz * 5, 0);
      else if (r < 0.75) props.add(rng.chance(0.5) ? 'newsBlue' : 'newsRed', x + sx * 0.6, SLAB, z - sz * 3.5, sx > 0 ? -Math.PI / 2 : Math.PI / 2);
    }
  }
}
