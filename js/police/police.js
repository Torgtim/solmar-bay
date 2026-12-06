// Wanted level and the police response: patrol cars that chase on the road
// grid with sirens, officers who get out to arrest or shoot, and evasion.
import * as THREE from 'three';
import { NPC, COP_PALETTE } from '../entities/npc.js';
import { AIDriver, RoadGraph } from './aiDriver.js';
import { WEAPONS, fireShot } from '../combat/weapons.js';
import { RNG, clamp } from '../utils.js';
import { GROUP, groups } from '../shared.js';

const THRESHOLDS = [0, 1, 40, 95, 170, 260]; // heat needed for each star
const CARS_PER_LEVEL = [0, 1, 2, 3, 4, 5];

// ------------------------------------------------------------------ wanted
export class Wanted {
  constructor(game) {
    this.game = game;
    this.level = 0;
    this.heat = 0;
    this.unseen = 0;
    this.seen = false;
    this.lastKnown = new THREE.Vector3();
  }

  get evadeTime() {
    return 7 + this.level * 4;
  }

  /** Adds heat for a crime. `min` is the lowest level this crime gives. */
  crime(heat, min, pos) {
    if (!this.witnessed(pos)) return;
    const before = this.level;
    this.heat += heat;
    let lvl = 0;
    for (let i = 0; i < THRESHOLDS.length; i++) if (this.heat >= THRESHOLDS[i]) lvl = i;
    this.level = clamp(Math.max(lvl, min, this.level), 0, 5);
    this.heat = Math.max(this.heat, THRESHOLDS[this.level]);
    this.unseen = 0;
    this.lastKnown.copy(pos);
    if (this.level > before) this.game.events.emit('wantedUp', this.level);
  }

  witnessed(pos) {
    const g = this.game;
    for (const n of g.peds.list) if (!n.dead && n.pos.distanceTo(pos) < 70) return true;
    for (const c of g.police.officers) if (!c.dead && c.pos.distanceTo(pos) < 120) return true;
    for (const c of g.police.cars) if (c.vehicle.position.distanceTo(pos) < 140) return true;
    return false;
  }

  clear() {
    this.level = 0;
    this.heat = 0;
    this.unseen = 0;
  }

  update(dt, seen, pos) {
    if (this.level === 0) return;
    this.seen = seen;
    if (seen) {
      this.unseen = 0;
      this.lastKnown.copy(pos);
    } else {
      // the search centres on the last place you were seen: leave the area to
      // shake them off quickly, hiding nearby only slowly wears them down
      const radius = 50 + this.level * 25;
      const away = Math.hypot(pos.x - this.lastKnown.x, pos.z - this.lastKnown.z) > radius;
      this.unseen += dt * (away ? 1 : 0.35);
      if (this.unseen > this.evadeTime) {
        this.clear();
        this.game.events.emit('wantedLost');
      }
    }
  }
}

// ------------------------------------------------------------------ livery
function textTexture(text) {
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 128;
  const g = c.getContext('2d');
  g.font = '700 84px Inter, Arial, sans-serif';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillStyle = '#10141c';
  g.fillText(text, 256, 60);
  g.font = '600 26px Inter, Arial, sans-serif';
  g.fillText('SOLMAR BAY', 256, 112);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
let doorTex = null;

/** Turns a regular car into a patrol car: two-tone paint, door text, light bar. */
export function applyPoliceLivery(v) {
  const beltY = v.geo.collider.lower.y1 - 0.18;
  v.paint.color.set(0xf4f4f2);
  v.paint.onBeforeCompile = (sh) => {
    sh.uniforms.uBelt = { value: beltY };
    sh.vertexShader = sh.vertexShader.replace('void main() {', 'varying float vObjY;\nvoid main() {').replace('#include <begin_vertex>', '#include <begin_vertex>\nvObjY = position.y;');
    sh.fragmentShader = sh.fragmentShader
      .replace('void main() {', 'varying float vObjY; uniform float uBelt;\nvoid main() {')
      .replace('#include <color_fragment>', '#include <color_fragment>\ndiffuseColor.rgb = mix(vec3(0.015), diffuseColor.rgb, step(uBelt, vObjY));');
  };
  v.paint.customProgramCacheKey = () => 'sb-police';
  v.paint.needsUpdate = true;
  if (!doorTex) doorTex = textTexture('POLICE');
  const hx = v.geo.collider.lower.hx + 0.07;
  const doorMat = new THREE.MeshBasicMaterial({ map: doorTex, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2 });
  for (const s of [-1, 1]) {
    const plane = new THREE.Mesh(new THREE.PlaneGeometry(1.25, 0.31), doorMat);
    plane.position.set(s * hx, beltY + 0.2, v.geo.seat.z + 0.05);
    plane.rotation.y = s > 0 ? Math.PI / 2 : -Math.PI / 2;
    v.root.add(plane);
  }
  // light bar
  const c = v.geo.collider.cabin;
  const roofY = c.y1 + 0.05;
  const roofZ = (c.z0 + c.z1) / 2;
  const base = new THREE.Mesh(new THREE.BoxGeometry(1.15, 0.07, 0.26), new THREE.MeshStandardMaterial({ color: 0x15171a, roughness: 0.4 }));
  base.position.set(0, roofY, roofZ);
  v.root.add(base);
  v.siren = { red: new THREE.MeshBasicMaterial({ color: 0x330000 }), blue: new THREE.MeshBasicMaterial({ color: 0x000833 }), on: false, t: Math.random() * 3 };
  const left = new THREE.Mesh(new THREE.BoxGeometry(0.52, 0.09, 0.22), v.siren.red);
  const right = new THREE.Mesh(new THREE.BoxGeometry(0.52, 0.09, 0.22), v.siren.blue);
  left.position.set(0.28, roofY + 0.07, roofZ);
  right.position.set(-0.28, roofY + 0.07, roofZ);
  v.root.add(left, right);
  v.isPolice = true;
}

export function updateSiren(v, dt) {
  const s = v.siren;
  if (!s) return;
  s.t += dt;
  if (!s.on) {
    s.red.color.setRGB(0.25, 0.02, 0.02);
    s.blue.color.setRGB(0.02, 0.04, 0.3);
    return;
  }
  const ph = (s.t * 2.2) % 1;
  const a = ph < 0.5 ? (Math.sin(s.t * 40) > 0 ? 1 : 0.2) : 0.05;
  const b = ph >= 0.5 ? (Math.sin(s.t * 40) > 0 ? 1 : 0.2) : 0.05;
  s.red.color.setRGB(6 * a, 0.2 * a, 0.15 * a);
  s.blue.color.setRGB(0.2 * b, 0.6 * b, 7 * b);
}

// ------------------------------------------------------------------ manager
export class PoliceManager {
  constructor(game) {
    this.game = game;
    this.wanted = new Wanted(game);
    this.graph = new RoadGraph(game.layout);
    this.cars = []; // { vehicle, driver: AIDriver, crew: 2, deployed }
    this.officers = [];
    this.rng = new RNG(911);
    this.spawnTimer = 0;
    this.seenTimer = 0;
    this.sirenLevel = 0;
    this.sirenLights = [];
    if (game.quality.label === 'High' || game.quality.label === 'Ultra') {
      for (let i = 0; i < 2; i++) {
        const l = new THREE.PointLight(0xff2020, 0, 22, 2);
        game.scene.add(l);
        this.sirenLights.push(l);
      }
    }
  }

  get level() {
    return this.wanted.level;
  }

  targetPos() {
    const p = this.game.player;
    return p.state === 'driving' && p.vehicle ? p.vehicle.position : p.pos;
  }

  spawnCar() {
    const target = this.targetPos();
    const cam = this.game.camera;
    const fwd = new THREE.Vector3();
    cam.getWorldDirection(fwd);
    // score candidate road points: right distance, out of view, free of cars
    let best = null;
    let bestScore = Infinity;
    for (let i = 0; i < 60; i++) {
      const rp = this.graph.randomRoadPoint(this.rng);
      const d = Math.hypot(rp.x - target.x, rp.z - target.z);
      if (d < 70 || d > 230) continue;
      if (this.game.vehicles.list.some((v) => Math.hypot(v.position.x - rp.x, v.position.z - rp.z) < 7)) continue;
      const to = new THREE.Vector3(rp.x - cam.position.x, 0, rp.z - cam.position.z).normalize();
      const inView = to.dot(fwd) > 0.55 && this.canSee({ x: rp.x, y: 0, z: rp.z }, 400);
      const score = Math.abs(d - 120) + (inView ? 200 : 0);
      if (score < bestScore) {
        bestScore = score;
        best = rp;
      }
    }
    if (!best) return;
    const rp = best;
    // face roughly toward the target so the chase starts right away
    // drop it slightly above the road: spawning flush with the ground left the body stuck
    const ground = this.game.physics.castDown(rp.x, 20, rp.z) ?? 0;
    const v = this.game.vehicles.spawn('sedan', 0xffffff, rp.x, ground + 0.5, rp.z, rp.yaw, true);
    applyPoliceLivery(v);
    v.aiControlled = true;
    v.siren.on = true;
    this.cars.push({ vehicle: v, ai: new AIDriver(this.game, v, this.graph), crew: 2, deployed: false, slowTime: 0 });
  }

  deploy(car) {
    car.deployed = true;
    car.vehicle.aiControlled = false;
    const v = car.vehicle;
    for (const side of [v.geo.door, v.geo.doorR]) {
      if (this.officers.length >= 10) break;
      const p = v.toWorld(side);
      const ground = this.game.physics.castDown(p.x, p.y + 2, p.z);
      const cop = new NPC(this.game, { palette: COP_PALETTE, pos: new THREE.Vector3(p.x, (ground ?? 0) + 0.02, p.z), yaw: v.yaw, cop: true });
      cop.giveWeapon('pistol');
      cop.fireTimer = 1 + Math.random();
      cop.arrestTimer = 0;
      cop.car = car;
      cop.strafe = Math.random() < 0.5 ? 1 : -1;
      this.officers.push(cop);
    }
  }

  /** Line of sight from a point to the player (static geometry only). */
  canSee(from, maxDist = 95) {
    const t = this.targetPos();
    const o = { x: from.x, y: from.y + 1.5, z: from.z };
    const d = { x: t.x - o.x, y: t.y + 1.3 - o.y, z: t.z - o.z };
    const len = Math.hypot(d.x, d.y, d.z);
    if (len > maxDist) return false;
    d.x /= len;
    d.y /= len;
    d.z /= len;
    return this.game.physics.rayDistance(o, d, len) >= len - 0.6;
  }

  update(dt) {
    const g = this.game;
    const level = this.wanted.level;
    const target = this.targetPos();
    const player = g.player;

    // who can see the player?
    this.seenTimer -= dt;
    if (level > 0 && this.seenTimer <= 0) {
      this.seenTimer = 0.3;
      let seen = false;
      for (const c of this.cars) if (!seen && this.canSee(c.vehicle.position, 110)) seen = true;
      for (const o of this.officers) if (!seen && !o.dead && this.canSee(o.pos, 85)) seen = true;
      this.seen = seen;
    }
    if (player.state !== 'dead' && player.state !== 'busted') this.wanted.update(dt, level > 0 && this.seen, target);

    // spawn cars to match the wanted level
    this.spawnTimer -= dt;
    const active = this.cars.filter((c) => !c.deployed && c.vehicle.health > 0).length;
    if (level > 0 && this.spawnTimer <= 0 && active < CARS_PER_LEVEL[level] && this.cars.length < CARS_PER_LEVEL[level] + 1) {
      this.spawnTimer = 4 - level * 0.4;
      this.spawnCar();
    }

    // drive
    let nearestSiren = Infinity;
    for (const c of this.cars.slice()) {
      const v = c.vehicle;
      const dist = v.position.distanceTo(target);
      if (!v.root.parent) {
        this.cars.splice(this.cars.indexOf(c), 1);
        continue;
      }
      v.siren.on = level > 0 && v.health > 0 && !(c.deployed && dist > 60);
      updateSiren(v, dt);
      if (v.siren.on) nearestSiren = Math.min(nearestSiren, dist);
      if (v.driver === player) {
        // the player stole it
        if (!c.stolen) {
          c.stolen = true;
          this.wanted.crime(10, 2, player.pos);
        }
        v.siren.on = false;
        continue;
      }
      if (!c.deployed && v.health > 0 && v.sinking <= 0) {
        if (level === 0) {
          // drive off and despawn when out of sight
          v.setInput({ throttle: 0, brake: 1, steer: 0, handbrake: true });
          c.leave = (c.leave || 0) + dt;
          if (c.leave > 3 && (dist > 70 || !this.canSee(v.position))) this.removeCar(c);
          continue;
        }
        const playerSlow = player.state !== 'driving' || Math.abs(player.vehicle.speed) < 3;
        c.ai.update(dt, target, { aggressive: level >= 3 && player.state === 'driving', stopDist: 10, maxSpeed: 22 + level * 2 });
        if (dist < 20 && Math.abs(v.speed) < 4 && playerSlow) {
          c.slowTime += dt;
          if (c.slowTime > (player.state === 'driving' ? 1.5 : 0.3)) {
            v.setInput({ throttle: 0, brake: 1, steer: 0, handbrake: true });
            this.deploy(c);
          }
        } else c.slowTime = 0;
      } else if (!c.deployed) {
        v.setInput({ throttle: 0, brake: 0, steer: 0, handbrake: true });
      }
      // hopelessly stuck and out of sight: recycle it (another one spawns)
      const hopeless = c.ai.noProgress > 10 && !c.deployed && dist > 50 && !this.canSee(v.position, 300);
      if (hopeless || dist > 260 || (level === 0 && c.deployed && dist > 90)) this.removeCar(c);
    }
    this.updateSirenLights();
    this.sirenLevel = nearestSiren < Infinity ? clamp(1 - nearestSiren / 160, 0, 1) : 0;

    // officers on foot
    for (const o of this.officers.slice()) {
      this.updateOfficer(o, dt, level, target);
      o.updateBody(dt);
      const d = o.pos.distanceTo(target);
      if ((o.dead && (o.deadTime > 30 || d > 100)) || (!o.dead && level === 0 && d > 70) || d > 220) {
        this.officers.splice(this.officers.indexOf(o), 1);
        o.dispose();
      }
    }
  }

  updateSirenLights() {
    if (!this.sirenLights.length) return;
    const t = this.targetPos();
    const lit = this.cars.filter((c) => c.vehicle.siren && c.vehicle.siren.on).sort((a, b) => a.vehicle.position.distanceTo(t) - b.vehicle.position.distanceTo(t));
    this.sirenLights.forEach((l, i) => {
      const c = lit[i];
      if (!c) {
        l.intensity = 0;
        return;
      }
      const s = c.vehicle.siren;
      const red = s.red.color.r > 1;
      const blue = s.blue.color.b > 1;
      l.color.set(red ? 0xff2020 : 0x2040ff);
      l.intensity = red || blue ? 30 : 0;
      c.vehicle.toWorld(new THREE.Vector3(0, c.vehicle.geo.collider.cabin.y1 + 0.4, 0), l.position);
    });
  }

  updateOfficer(o, dt, level, target) {
    if (o.dead) return;
    const g = this.game;
    const player = g.player;
    const d = Math.hypot(target.x - o.pos.x, target.z - o.pos.z);
    o.lookYaw = 0;
    if (level === 0 || player.state === 'dead' || player.state === 'busted') {
      o.aim = false;
      o.speed = 0;
      o.moveCC(0, 0, dt);
      return;
    }
    o.losTimer = (o.losTimer || 0) - dt;
    if (o.losTimer <= 0) {
      o.losTimer = 0.25 + Math.random() * 0.15;
      o.los = this.canSee(o.pos, 90);
    }
    const lethal = level >= 2;
    const want = lethal ? (o.los ? 16 : 3) : 1.1;
    let mx = 0;
    let mz = 0;
    let speed = 0;
    if (d > want) {
      speed = d > 8 ? 5.4 : 2.6;
      mx = ((target.x - o.pos.x) / d) * speed * dt;
      mz = ((target.z - o.pos.z) / d) * speed * dt;
    } else if (lethal && o.los) {
      // slow sidestep while shooting
      o.strafeTimer = (o.strafeTimer || 0) - dt;
      if (o.strafeTimer <= 0) {
        o.strafeTimer = 1.5 + Math.random() * 2;
        o.strafe = -o.strafe;
      }
      const sx = -(target.z - o.pos.z) / d;
      const sz = (target.x - o.pos.x) / d;
      speed = 1.2;
      mx = sx * o.strafe * speed * dt;
      mz = sz * o.strafe * speed * dt;
    }
    o.speed = o.moveCC(mx, mz, dt);
    o.faceTowards(target.x, target.z, dt, 10);

    // arrest at one star (player on foot)
    if (!lethal && player.state === 'foot' && d < 1.8) {
      o.arrestTimer += dt;
      if (o.arrestTimer > 1.1) g.playerDown('busted');
    } else o.arrestTimer = 0;

    // shooting
    o.aim = lethal && o.los && d < 45;
    if (o.aim) {
      const dy = target.y + 1.2 - (o.pos.y + 1.4);
      o.aimPitch = Math.atan2(dy, d);
      o.fireTimer -= dt;
      if (o.fireTimer <= 0) {
        o.fireTimer = Math.max(0.35, 1.25 - level * 0.12) + Math.random() * 0.6;
        this.copShoot(o, target, d);
      }
    }
  }

  copShoot(o, target, d) {
    const g = this.game;
    const def = WEAPONS.pistol;
    const origin = o.chest();
    const aim = new THREE.Vector3(target.x, target.y + 1.1, target.z);
    const moving = g.player.state === 'driving' ? Math.abs(g.player.vehicle.speed) / 10 : g.player.speed / 5;
    const spread = 0.025 + d * 0.0016 + moving * 0.03 - this.level * 0.003;
    const dir = aim.sub(origin).normalize();
    o.human.root.updateMatrixWorld(true);
    o.weapon.update(o.human);
    const muzzle = o.weapon.muzzle();
    fireShot(g, { origin, dir, def: { ...def, damage: 9 + this.level * 1.5 }, shooter: o, spread: Math.max(0.012, spread), excludeCollider: o.collider, muzzle });
    g.effects.muzzle(muzzle, dir);
  }

  removeCar(c) {
    const i = this.cars.indexOf(c);
    if (i >= 0) this.cars.splice(i, 1);
    if (c.vehicle.driver !== this.game.player) this.game.vehicles.remove(c.vehicle);
  }

  /** Clears every police unit (after a respawn). */
  reset() {
    for (const c of this.cars.slice()) this.removeCar(c);
    for (const o of this.officers) o.dispose();
    this.officers = [];
    this.wanted.clear();
  }

  /** Is the player close to any officer (for UI and evasion hints)? */
  get pursuing() {
    return this.wanted.level > 0;
  }
}

export { groups, GROUP };
