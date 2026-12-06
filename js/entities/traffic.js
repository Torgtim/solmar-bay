// Spawns parked cars around the player, owns the shared wheel meshes and
// draws skid marks. Parked cars are real physics cars you can steal.
import * as THREE from 'three';
import { Vehicle } from './vehicle.js';
import { getWheelGeometry, MODEL_IDS, PAINTS } from './carModels.js';
import { RNG } from '../utils.js';

const SKIDS = 1600;

export class VehicleManager {
  constructor(game) {
    this.game = game;
    this.list = [];
    this.max = game.quality.maxCars;
    this.rng = new RNG(4242);
    const wg = getWheelGeometry();
    const cap = (this.max + 6) * 4;
    this.tyres = new THREE.InstancedMesh(wg.tyre, new THREE.MeshStandardMaterial({ color: 0x161718, roughness: 0.92 }), cap);
    this.rims = new THREE.InstancedMesh(wg.rim, new THREE.MeshStandardMaterial({ vertexColors: true, metalness: 0.92, roughness: 0.26 }), cap);
    for (const m of [this.tyres, this.rims]) {
      m.count = 0;
      m.frustumCulled = false;
      m.castShadow = true;
      m.receiveShadow = true;
      m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      game.scene.add(m);
    }
    this.spots = game.layout.parking.map((s) => ({ ...s, decided: false, vehicle: null }));
    this.timer = 0;
    this.buildSkids();
  }

  buildSkids() {
    const g = new THREE.BufferGeometry();
    this.skidPos = new Float32Array(SKIDS * 4 * 3);
    this.skidCol = new Float32Array(SKIDS * 4 * 4);
    const idx = new Uint32Array(SKIDS * 6);
    for (let i = 0; i < SKIDS; i++) idx.set([i * 4, i * 4 + 1, i * 4 + 2, i * 4, i * 4 + 2, i * 4 + 3], i * 6);
    g.setAttribute('position', new THREE.BufferAttribute(this.skidPos, 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('color', new THREE.BufferAttribute(this.skidCol, 4).setUsage(THREE.DynamicDrawUsage));
    g.setIndex(new THREE.BufferAttribute(idx, 1));
    g.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e6);
    const mat = new THREE.MeshBasicMaterial({ color: 0x0a0a0a, vertexColors: true, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3 });
    this.skidMesh = new THREE.Mesh(g, mat);
    this.skidMesh.frustumCulled = false;
    this.skidMesh.renderOrder = 1;
    this.game.scene.add(this.skidMesh);
    this.skidHead = 0;
  }

  addSkid(a, b, side, width, alpha) {
    const i = this.skidHead;
    this.skidHead = (this.skidHead + 1) % SKIDS;
    const sx = side.x * width;
    const sz = side.z * width;
    this.skidPos.set([a.x - sx, a.y, a.z - sz, a.x + sx, a.y, a.z + sz, b.x + sx, b.y, b.z + sz, b.x - sx, b.y, b.z - sz], i * 12);
    for (let k = 0; k < 4; k++) this.skidCol.set([1, 1, 1, alpha], i * 16 + k * 4);
    const g = this.skidMesh.geometry;
    g.attributes.position.needsUpdate = true;
    g.attributes.color.needsUpdate = true;
  }

  spawn(model, color, x, y, z, yaw, persistent = false) {
    const v = new Vehicle(this.game, model, color, new THREE.Vector3(x, y, z), yaw);
    v.persistent = persistent;
    v.skid = [null, null, null, null];
    this.list.push(v);
    return v;
  }

  spawnStarter() {
    const s = this.game.layout.starterCar;
    const v = this.spawn(s.model, PAINTS[s.color], s.x, 0, s.z, s.yaw, true);
    // block the spot it occupies
    for (const sp of this.spots) if (Math.hypot(sp.x - s.x, sp.z - s.z) < 4) sp.decided = true;
    return v;
  }

  remove(v) {
    const i = this.list.indexOf(v);
    if (i >= 0) this.list.splice(i, 1);
    for (const s of this.spots) if (s.vehicle === v) {
      s.vehicle = null;
      s.decided = false;
    }
    v.dispose();
  }

  update(dt, focus) {
    this.timer -= dt;
    if (this.timer > 0) return;
    this.timer = 0.4;
    const player = this.game.player;
    // despawn far, unused cars
    for (const v of this.list.slice()) {
      if (v.driver || v === player.lastVehicle && v.position.distanceTo(focus) < 320) continue;
      const d = v.position.distanceTo(focus);
      if ((!v.persistent && d > 200) || (v.persistent && d > 420) || v.sinking > 12) this.remove(v);
    }
    // spawn into nearby parking spots
    for (const s of this.spots) {
      const d = Math.hypot(s.x - focus.x, s.z - focus.z);
      if (d > 210) {
        if (!s.vehicle) s.decided = false;
        continue;
      }
      if (s.decided || d > 135 || this.list.length >= this.max) continue;
      s.decided = true;
      if (!this.rng.chance(s.lot ? 0.55 : 0.4)) continue;
      // avoid spawning on top of another car
      if (this.list.some((v) => Math.hypot(v.position.x - s.x, v.position.z - s.z) < 4.5)) continue;
      const r = this.rng.next();
      const model = r < 0.36 ? 'sedan' : r < 0.6 ? 'compact' : r < 0.86 ? 'suv' : 'coupe';
      const v = this.spawn(model, this.rng.pick(PAINTS), s.x, s.lot ? 0.17 : 0, s.z, s.yaw);
      s.vehicle = v;
    }
  }

  prePhysics(h) {
    for (const v of this.list) v.prePhysics(h);
  }

  postPhysics(h) {
    for (const v of this.list) v.postPhysics(h);
  }

  updateVisuals(alpha, night) {
    let base = 0;
    for (const v of this.list) {
      v.updateVisual(alpha, night);
      v.writeWheels(this.tyres, this.rims, base);
      base += 4;
      this.updateSkids(v);
    }
    this.tyres.count = this.rims.count = base;
    this.tyres.instanceMatrix.needsUpdate = true;
    this.rims.instanceMatrix.needsUpdate = true;
  }

  updateSkids(v) {
    const ph = v.phys;
    if (!v.driver && Math.abs(ph.speed) < 2) return;
    const side = new THREE.Vector3(1, 0, 0).applyQuaternion(v.root.quaternion);
    ph.wheels.forEach((w, i) => {
      if (!w.contact || w.slip < 0.25 || !w.contactPoint) {
        v.skid[i] = null;
        return;
      }
      const p = new THREE.Vector3(w.contactPoint.x, w.contactPoint.y + 0.02, w.contactPoint.z);
      const last = v.skid[i];
      if (last && last.distanceTo(p) > 0.35) {
        if (last.distanceTo(p) < 3) this.addSkid(last, p, side, v.spec.tireW * 0.45, Math.min(0.75, w.slip));
        v.skid[i] = p;
      } else if (!last) v.skid[i] = p;
    });
  }

  findNearestDoor(pos, maxDist) {
    let best = null;
    let bd = maxDist;
    for (const v of this.list) {
      if (v.driver || v.sinking > 0.5 || v.wrecked) continue;
      const d0 = v.toWorld(v.geo.door).distanceTo(pos);
      const d1 = v.toWorld(v.geo.doorR).distanceTo(pos);
      const d = Math.min(d0, d1 + 0.6);
      const center = v.position.distanceTo(pos);
      if (Math.min(d, center - 1.5) < bd) {
        bd = Math.min(d, center - 1.5);
        best = v;
      }
    }
    return best;
  }
}
