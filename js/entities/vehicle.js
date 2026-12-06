// A drivable car: procedural body meshes + Rapier vehicle physics, smooth
// interpolation between physics steps, working lights and crash damage.
import * as THREE from 'three';
import { getCarGeometry } from './carModels.js';
import { VehiclePhysics, qrot } from './vehiclePhysics.js';
import { GROUP, groups } from '../shared.js';
import { toCreasedNormals } from 'three/addons/utils/BufferGeometryUtils.js';
import { clamp } from '../utils.js';

let shared = null;
function sharedMaterials() {
  if (shared) return shared;
  shared = {
    glass: new THREE.MeshStandardMaterial({ color: 0x0b0f13, roughness: 0.04, metalness: 0.25, transparent: true, opacity: 0.8, envMapIntensity: 1.6 }),
    trim: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.5, metalness: 0.25 }),
  };
  return shared;
}

function makeLightsMaterial() {
  const m = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.18, metalness: 0.1 });
  const u = { value: new THREE.Vector4(0, 0, 0, 0) }; // head, tail, brake, reverse
  m.onBeforeCompile = (sh) => {
    sh.uniforms.uLights = u;
    sh.vertexShader = sh.vertexShader
      .replace('void main() {', 'attribute float lightType; varying float vLT;\nvoid main() {')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvLT = lightType;');
    sh.fragmentShader = sh.fragmentShader
      .replace('void main() {', 'varying float vLT; uniform vec4 uLights;\nvoid main() {')
      .replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>
        float lvl = vLT < 0.5 ? uLights.x : (vLT < 1.5 ? max(uLights.y, uLights.z) : uLights.w);
        totalEmissiveRadiance += vColor.rgb * lvl;`
      );
  };
  m.customProgramCacheKey = () => 'sb-carlights';
  m.userData.u = u;
  return m;
}

const _m = new THREE.Matrix4();
const _m2 = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _q2 = new THREE.Quaternion();
const _p = new THREE.Vector3();
const _s = new THREE.Vector3();
const Y = new THREE.Vector3(0, 1, 0);
const XAX = new THREE.Vector3(1, 0, 0);

export class Vehicle {
  constructor(game, modelId, color, pos, yaw) {
    this.game = game;
    this.model = modelId;
    this.geo = getCarGeometry(modelId);
    this.spec = this.geo.spec;
    const q = game.quality;
    const mats = sharedMaterials();
    this.paint = q.physicalPaint
      ? new THREE.MeshPhysicalMaterial({ color, metalness: 0.55, roughness: 0.34, clearcoat: 1, clearcoatRoughness: 0.035 })
      : new THREE.MeshStandardMaterial({ color, metalness: 0.5, roughness: 0.3 });
    this.lightsMat = makeLightsMaterial();
    this.root = new THREE.Group();
    this.bodyGeo = this.geo.body;
    this.body = new THREE.Mesh(this.bodyGeo, this.paint);
    this.trim = new THREE.Mesh(this.geo.trim, mats.trim);
    this.glass = new THREE.Mesh(this.geo.glass, mats.glass);
    this.lights = new THREE.Mesh(this.geo.lights, this.lightsMat);
    for (const m of [this.body, this.trim, this.lights]) {
      m.castShadow = true;
      m.receiveShadow = true;
    }
    this.glass.castShadow = true;
    this.root.add(this.body, this.trim, this.glass, this.lights);
    game.scene.add(this.root);

    const R = game.physics.R;
    const mask = groups(GROUP.VEHICLE, GROUP.STATIC | GROUP.VEHICLE | GROUP.PROP);
    this.phys = new VehiclePhysics(R, game.physics.world, this.geo, pos, yaw, { groupsBody: mask, groupsQuery: mask });
    for (const c of this.phys.colliders) {
      game.physics.owners.set(c.handle, this);
      game.physics.targets.set(c.handle, this); // bullets
    }
    this.fleshy = false;
    this.fireTime = -1; // seconds burning; -1 = not on fire
    this.wrecked = false;
    this.prevPos = new THREE.Vector3();
    this.currPos = new THREE.Vector3();
    this.prevQuat = new THREE.Quaternion();
    this.currQuat = new THREE.Quaternion();
    this.capture();
    this.prevPos.copy(this.currPos);
    this.prevQuat.copy(this.currQuat);
    this.root.position.copy(this.currPos);
    this.root.quaternion.copy(this.currQuat);

    this.driver = null;
    this.persistent = false;
    this.health = 1000;
    this.flippedTime = 0;
    this.lastVel = new THREE.Vector3();
    this.headlights = 0;
    this.sinking = 0;
    this.hornOn = false;
    this.lastImpact = 0;
  }

  capture() {
    const t = this.phys.body.translation();
    const r = this.phys.body.rotation();
    this.currPos.set(t.x, t.y, t.z);
    this.currQuat.set(r.x, r.y, r.z, r.w);
  }

  get position() {
    return this.root.position;
  }
  get speed() {
    return this.phys.speed;
  }
  get yaw() {
    const f = qrot(this.phys.body.rotation(), 0, 0, 1);
    return Math.atan2(f.x, f.z);
  }

  /** World position of a point given in car space. */
  toWorld(local, out = new THREE.Vector3()) {
    return out.copy(local).applyQuaternion(this.root.quaternion).add(this.root.position);
  }

  setInput(inp) {
    Object.assign(this.phys.input, inp);
  }

  prePhysics(h) {
    if (!this.driver && !this.aiControlled) {
      const inp = this.phys.input;
      inp.throttle = 0;
      inp.steer = 0;
      inp.brake = 0;
      inp.handbrake = true;
    }
    this.phys.engineOn = this.sinking < 0.5 && !this.wrecked && this.fireTime < 0;
    // AI and player input must wake a parked (sleeping) body
    const inp = this.phys.input;
    if ((this.driver || this.aiControlled) && (inp.throttle > 0.01 || inp.brake > 0.01) && this.phys.body.isSleeping()) this.phys.body.wakeUp();
    const v = this.phys.body.linvel();
    this.lastVel.set(v.x, v.y, v.z);
    this.phys.step(h);
  }

  postPhysics(h) {
    this.prevPos.copy(this.currPos);
    this.prevQuat.copy(this.currQuat);
    this.capture();
    this.phys.readWheels(h);
    // flipped?
    if (this.phys.upright < 0.35 && Math.abs(this.phys.speed) < 1.5) this.flippedTime += h;
    else this.flippedTime = 0;
    // water
    const water = this.game.water;
    const floor = water.floorAt(this.currPos.x, this.currPos.z);
    if (floor < water.level - 1.0 && this.currPos.y < water.level + 0.1) {
      this.sinking += h;
      const b = this.phys.body;
      const lv = b.linvel();
      b.setLinvel({ x: lv.x * 0.96, y: Math.max(lv.y * 0.9, -0.8), z: lv.z * 0.96 }, true);
    } else this.sinking = 0;
  }

  updateVisual(alpha, night) {
    this.root.position.lerpVectors(this.prevPos, this.currPos, alpha);
    this.root.quaternion.slerpQuaternions(this.prevQuat, this.currQuat, alpha);
    const inp = this.phys.input;
    const driven = !!this.driver || !!this.aiControlled;
    const u = this.lightsMat.userData.u.value;
    const head = driven || this.headlights ? (night > 0.3 ? 2.2 : 0.35) : 0;
    u.x = head;
    u.y = driven && night > 0.3 ? 0.9 : 0;
    const braking = driven && ((this.phys.gear > 0 && inp.brake > 0.05) || inp.handbrake);
    u.z = braking ? 2.6 : 0;
    u.w = driven && this.phys.gear === -1 ? 3 : 0;
  }

  /** Writes this car's 4 wheel transforms into the shared instanced meshes. */
  writeWheels(tyres, rims, base) {
    const sp = this.spec;
    this.root.updateMatrixWorld();
    this.phys.wheels.forEach((w, i) => {
      _p.set(w.x, w.connY - w.susp, w.z);
      _q.setFromAxisAngle(Y, w.steer || 0);
      const right = w.x < 0;
      if (right) _q.multiply(_q2.setFromAxisAngle(Y, Math.PI));
      _q.multiply(_q2.setFromAxisAngle(XAX, right ? -w.spin : w.spin));
      _s.set(sp.tireW, sp.wheelR, sp.wheelR);
      _m.compose(_p, _q, _s);
      _m2.multiplyMatrices(this.root.matrixWorld, _m);
      tyres.setMatrixAt(base + i, _m2);
      rims.setMatrixAt(base + i, _m2);
    });
  }

  /** Called from the physics contact-force events. */
  impact(force) {
    const now = performance.now();
    if (now - this.lastImpact < 120) return;
    this.lastImpact = now;
    const severity = clamp(force / (this.phys.P.mass * 60), 0, 1.5);
    if (severity < 0.08) return;
    // crashes alone wear the car down but rarely set it alight
    this.health = Math.max(this.health - severity * 160, Math.min(this.health, 90));
    if (this.health <= 0 && this.fireTime < 0) this.ignite();
    // where did we hit? along the velocity just before the impact, in car space
    _q.copy(this.currQuat).invert();
    const vl = this.lastVel.clone().applyQuaternion(_q);
    vl.y = 0;
    if (vl.lengthSq() < 0.5) return;
    vl.normalize();
    const c = this.geo.collider.lower;
    const tx = Math.abs(vl.x) > 1e-3 ? (c.hx + 0.05) / Math.abs(vl.x) : 1e9;
    const tz = Math.abs(vl.z) > 1e-3 ? (c.hz + 0.12) / Math.abs(vl.z) : 1e9;
    const t = Math.min(tx, tz);
    const point = new THREE.Vector3(vl.x * t, (c.y0 + c.y1) / 2 + 0.1, vl.z * t);
    this.deform(point, vl.clone().negate(), clamp(severity * 0.22, 0.02, 0.28));
    this.game.events.emit('crash', { vehicle: this, severity });
  }

  deform(point, dir, depth) {
    if (this.bodyGeo === this.geo.body) {
      this.bodyGeo = this.geo.body.clone();
      this.body.geometry = this.bodyGeo;
    }
    const pos = this.bodyGeo.attributes.position;
    const R = 0.85;
    let moved = false;
    for (let i = 0; i < pos.count; i++) {
      const dx = pos.getX(i) - point.x;
      const dy = pos.getY(i) - point.y;
      const dz = pos.getZ(i) - point.z;
      const d = Math.sqrt(dx * dx + dy * dy * 1.6 + dz * dz);
      if (d > R) continue;
      const k = (1 - d / R) ** 2 * depth;
      const n = Math.sin(i * 12.9898) * 0.35 + 1; // crumple noise
      pos.setXYZ(i, pos.getX(i) + dir.x * k * n, pos.getY(i) - k * 0.15 * n, pos.getZ(i) + dir.z * k * n);
      moved = true;
    }
    if (moved) {
      const g = toCreasedNormals(this.bodyGeo, THREE.MathUtils.degToRad(38));
      this.bodyGeo.dispose();
      this.bodyGeo = g;
      this.body.geometry = g;
    }
  }

  resetUpright() {
    this.phys.reset(this.yaw);
    this.capture();
    this.prevPos.copy(this.currPos);
    this.prevQuat.copy(this.currQuat);
  }

  /** Bullet hit (called through physics.targets). */
  onShot(damage, point, dir, shooter) {
    if (this.wrecked) return;
    this.health -= damage * 1.1;
    this.lastAttacker = shooter;
    this.game.events.emit('vehicleShot', { vehicle: this, shooter });
    if (this.health <= 0 && this.fireTime < 0) this.ignite(shooter);
  }

  ignite(by) {
    this.fireTime = 0;
    this.health = Math.min(this.health, 0);
    this.lastAttacker = by || this.lastAttacker;
    this.game.effects.burn(this);
  }

  /** Burning cars explode after a few seconds. */
  tickDamage(dt) {
    if (this.health < 300 && !this.smoking && !this.wrecked) {
      this.smoking = true;
      this.game.effects.burn(this);
    }
    if (this.fireTime < 0 || this.wrecked) return;
    this.fireTime += dt;
    if (this.fireTime > 4.5) this.explode();
  }

  explode() {
    this.wrecked = true;
    this.fireTime = -1;
    this.paint.color.multiplyScalar(0.12);
    if (this.paint.roughness !== undefined) this.paint.roughness = 0.95;
    if (this.siren) this.siren.on = false;
    const b = this.phys.body;
    b.applyImpulse({ x: (Math.random() - 0.5) * 1500, y: this.phys.P.mass * 6, z: (Math.random() - 0.5) * 1500 }, true);
    b.applyTorqueImpulse({ x: (Math.random() - 0.5) * 3000, y: 0, z: (Math.random() - 0.5) * 3000 }, true);
    this.game.explode(this.position.clone(), this);
  }

  dispose() {
    for (const c of this.phys.colliders) {
      this.game.physics.owners.delete(c.handle);
      this.game.physics.targets.delete(c.handle);
    }
    this.phys.dispose();
    this.game.scene.remove(this.root);
    if (this.bodyGeo !== this.geo.body) this.bodyGeo.dispose();
    this.paint.dispose();
    this.lightsMat.dispose();
  }
}
