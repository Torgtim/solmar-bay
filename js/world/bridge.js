// The causeway bridge to the mainland, the closed-off mainland landing and the
// distant downtown skyline that frames sunsets over the bay.
import * as THREE from 'three';
import { MeshBatch, GeoBuilder } from './geo.js';
import { RNG, smoothstep } from '../utils.js';
import { GROUP, groups } from '../shared.js';

/** Adds a quad, flipping the winding if needed so it faces along n. */
function Q(gb, a, b, c, d, n, uvs, color) {
  const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2];
  const vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
  const cx = uy * vz - uz * vy, cy = uz * vx - ux * vz, cz = ux * vy - uy * vx;
  if (cx * n[0] + cy * n[1] + cz * n[2] < 0) gb.quad(a, d, c, b, n, [uvs[0], uvs[3], uvs[2], uvs[1]], color);
  else gb.quad(a, b, c, d, n, uvs, color);
}

export function bridgeHeight(layout, x) {
  const b = layout.bridge;
  if (x > b.x0 || x < b.x1) return 0;
  return b.height * smoothstep(-360, -640, x) * (1 - smoothstep(-850, -1125, x));
}

export function buildBridge({ scene, physics, lib, layout, props }) {
  const R = physics.R;
  const world = physics.world;
  const b = layout.bridge;
  const W = b.w / 2; // road half width
  const E = W + 1.2; // deck half width incl. barriers
  const batch = new MeshBatch();
  const road = batch.get('asphalt');
  const con = batch.get('concrete');
  const mk = batch.get('markings');
  const step = 5;
  const colPos = [];
  const colIdx = [];
  const pushV = (x, y, z) => {
    colPos.push(x, y, z);
    return colPos.length / 3 - 1;
  };
  const WHITE = [0.86, 0.86, 0.84];
  const YELLOW = [0.88, 0.6, 0.1];
  const y = (x) => bridgeHeight(layout, x);

  for (let x = b.x0; x > b.x1; x -= step) {
    const xa = x;
    const xb = Math.max(x - step, b.x1);
    const ya = y(xa);
    const yb = y(xb);
    // road surface (quad facing up; going -x)
    Q(road, [xa, ya, W], [xa, ya, -W], [xb, yb, -W], [xb, yb, W], [0, 1, 0], [[xa / 5, W / 5], [xa / 5, -W / 5], [xb / 5, -W / 5], [xb / 5, W / 5]]);
    // barrier tops, sides and deck sides
    for (const s of [-1, 1]) {
      const zi = s * W;
      const zo = s * E;
      const top = 0.95;
      Q(con, [xa, ya + top, zo], [xa, ya + top, zi], [xb, yb + top, zi], [xb, yb + top, zo], [0, 1, 0], [[0, 0], [1, 0], [1, 1], [0, 1]]);
      if (s > 0) {
        Q(con, [xb, yb, zi], [xa, ya, zi], [xa, ya + top, zi], [xb, yb + top, zi], [0, 0, -1], [[xb / 3, 0], [xa / 3, 0], [xa / 3, top / 3], [xb / 3, top / 3]]);
        Q(con, [xa, ya - 1.6, zo], [xb, yb - 1.6, zo], [xb, yb + top, zo], [xa, ya + top, zo], [0, 0, 1], [[xa / 3, -0.5], [xb / 3, -0.5], [xb / 3, 0.3], [xa / 3, 0.3]]);
      } else {
        Q(con, [xa, ya, zi], [xb, yb, zi], [xb, yb + top, zi], [xa, ya + top, zi], [0, 0, 1], [[xa / 3, 0], [xb / 3, 0], [xb / 3, top / 3], [xa / 3, top / 3]]);
        Q(con, [xb, yb - 1.6, zo], [xa, ya - 1.6, zo], [xa, ya + top, zo], [xb, yb + top, zo], [0, 0, -1], [[xb / 3, -0.5], [xa / 3, -0.5], [xa / 3, 0.3], [xb / 3, 0.3]]);
      }
      // collider strip for the barrier (inner wall + top)
      const a0 = pushV(xa, ya, zi);
      const a1 = pushV(xa, ya + 1.0, zi);
      const b0 = pushV(xb, yb, zi);
      const b1 = pushV(xb, yb + 1.0, zi);
      colIdx.push(a0, b0, a1, a1, b0, b1);
    }
    // underside
    Q(con, [xb, yb - 1.6, -E], [xa, ya - 1.6, -E], [xa, ya - 1.6, E], [xb, yb - 1.6, E], [0, -1, 0], [[0, 0], [1, 0], [1, 1], [0, 1]]);
    // collider: road surface
    const r0 = pushV(xa, ya, -W);
    const r1 = pushV(xa, ya, W);
    const r2 = pushV(xb, yb, -W);
    const r3 = pushV(xb, yb, W);
    colIdx.push(r0, r1, r2, r2, r1, r3);
    // markings (follow the slope)
    const lane = (z0, z1, c) => Q(mk, [xa, ya + 0.012, z1], [xa, ya + 0.012, z0], [xb, yb + 0.012, z0], [xb, yb + 0.012, z1], [0, 1, 0], [[0, 0], [1, 0], [1, 1], [0, 1]], c);
    lane(-0.2, -0.08, YELLOW);
    lane(0.08, 0.2, YELLOW);
    lane(-W + 0.25, -W + 0.37, WHITE);
    lane(W - 0.37, W - 0.25, WHITE);
    if (Math.floor(-x / step) % 3 === 0) {
      lane(-3.56, -3.44, WHITE);
      lane(3.44, 3.56, WHITE);
    }
  }
  // piers
  const pier = new THREE.CylinderGeometry(0.75, 0.9, 1, 16);
  for (let x = b.x0 - 25; x > b.x1 + 10; x -= 32) {
    const top = y(x) - 1.6;
    for (const z of [-4.5, 4.5]) {
      const h = top + 7;
      con.add(pier, new THREE.Matrix4().compose(new THREE.Vector3(x, top - h / 2, z), new THREE.Quaternion(), new THREE.Vector3(1, h, 1)));
      world.createCollider(R.ColliderDesc.cylinder(h / 2, 0.85).setTranslation(x, top - h / 2, z).setCollisionGroups(groups(GROUP.STATIC, GROUP.ALL)));
    }
    con.box(x - 1, top - 0.9, -E + 0.4, x + 1, top, E - 0.4, { tile: 2 });
  }
  // lamps along the bridge
  let k = 0;
  for (let x = b.x0 - 20; x > b.x1 + 10; x -= 40, k++) {
    const s = k % 2 ? 1 : -1;
    props.add('lamp', x, y(x) + 0.95, s * (W + 0.55), s < 0 ? 0 : Math.PI);
  }
  world.createCollider(
    R.ColliderDesc.trimesh(new Float32Array(colPos), new Uint32Array(colIdx)).setCollisionGroups(groups(GROUP.STATIC, GROUP.ALL)).setFriction(0.9)
  );

  // ---------------------------------------------------------- mainland landing
  const M = layout.mainland;
  batch.get('asphalt').floor(M.x0, M.z0, M.x1, M.z1, 0, 5);
  batch.get('concrete').wall('px', M.x0, M.z0, M.x1, M.z1, -5, 0, (s, yy) => [s / 3, yy / 3]);
  batch.get('concrete').wall('pz', M.x0, M.z0, M.x1, M.z1, -5, 0, (s, yy) => [s / 3, yy / 3]);
  batch.get('concrete').wall('nz', M.x0, M.z0, M.x1, M.z1, -5, 0, (s, yy) => [s / 3, yy / 3]);
  world.createCollider(
    R.ColliderDesc.cuboid((M.x1 - M.x0) / 2, 4, (M.z1 - M.z0) / 2).setTranslation((M.x0 + M.x1) / 2, -4, (M.z0 + M.z1) / 2).setCollisionGroups(groups(GROUP.STATIC, GROUP.ALL))
  );
  // road closed: barriers across the whole landing plus an invisible wall behind
  const bx = M.x1 - 90;
  for (let z = M.z0 + 2; z < M.z1 - 1; z += 4) props.add('jersey', bx, 0, z + 2, Math.PI / 2);
  world.createCollider(R.ColliderDesc.cuboid(1, 6, (M.z1 - M.z0) / 2).setTranslation(bx - 3, 5, 0).setCollisionGroups(groups(GROUP.STATIC, GROUP.ALL)));
  for (let x = M.x1 - 6; x > bx + 6; x -= 4) {
    props.add('jersey', x, 0, 0.0, 0);
  }

  const group = batch.toGroup({ asphalt: lib.m.asphalt, concrete: lib.m.concrete, markings: lib.m.markings }, { noShadow: ['markings', 'asphalt'] });
  scene.add(group);

  // ---------------------------------------------------------- skyline
  const sky = new MeshBatch();
  const rng = new RNG(77);
  const fac = ['glass', 'office', 'apartment', 'glass', 'glass'];
  const tints = [[0.75, 0.88, 1.0], [0.8, 1.0, 0.92], [1.0, 0.86, 0.72], [0.92, 0.93, 0.95], [0.68, 0.78, 0.96]];
  const ground = sky.get('asphalt');
  ground.floor(-1850, -760, M.x0, 760, 0, 8);
  for (let i = 0; i < 70; i++) {
    const x = rng.range(-1820, -1420);
    const z = rng.range(-720, 720);
    const w = 3 * rng.int(8, 16);
    const d = 3 * rng.int(8, 16);
    const center = Math.exp(-((z / 380) ** 2));
    const h = 4.5 + 4 * rng.int(6, 12 + Math.round(45 * center));
    const style = rng.pick(fac);
    const tint = rng.pick(tints);
    const uOff = rng.int(0, 11) * 3;
    const fb = sky.get('f_' + style);
    for (const side of ['px', 'nx', 'pz', 'nz']) {
      fb.wall(side, x, z, x + w, z + d, 0, h, (s, yy) => [(s + uOff) / 12, (yy - 4.5) / 12], tint);
    }
    sky.get('roof').floor(x, z, x + w, z + d, h, 6);
    if (h > 120) props.add('beacon', x + w / 2, h, z + d / 2);
  }
  const skyGroup = sky.toGroup(
    { asphalt: lib.m.asphalt, roof: lib.m.roof, f_glass: lib.m.facade.glass, f_office: lib.m.facade.office, f_apartment: lib.m.facade.apartment },
    { castShadow: false, receiveShadow: false }
  );
  scene.add(skyGroup);
  return { group, skyGroup, heightAt: (x) => bridgeHeight(layout, x) };
}
