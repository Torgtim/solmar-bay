// Weapons: definitions, procedural gun models, the player's inventory and
// hitscan shooting shared by the player and police officers.
import * as THREE from 'three';
import { bake } from '../world/propModels.js';
import { GROUP, groups } from '../shared.js';

// Specs are modelled on common real-world classes of firearm (9 mm pistol,
// .45 SMG, 12-gauge pump, 5.56 carbine); names are original.
export const WEAPONS = {
  pistol: {
    id: 'pistol', name: 'SP-9 Pistol', short: 'PISTOL', hold: 'pistol', auto: false, damage: 28, pellets: 1, interval: 0.17,
    mag: 15, spread: 0.012, hipSpread: 0.035, range: 90, reload: 1.3, recoil: 0.018, price: 450, ammoPrice: 60, ammoPack: 45,
    sound: { freq: 1700, gain: 0.5, thump: 95 }, muzzle: [0, 0.045, 0.2],
  },
  smg: {
    id: 'smg', name: 'MV-45 SMG', short: 'SMG', hold: 'rifle', auto: true, damage: 19, pellets: 1, interval: 0.075,
    mag: 30, spread: 0.028, hipSpread: 0.055, range: 65, reload: 1.9, recoil: 0.011, price: 1600, ammoPrice: 120, ammoPack: 90,
    sound: { freq: 1500, gain: 0.42, thump: 85 }, muzzle: [0, 0.03, 0.4],
  },
  shotgun: {
    id: 'shotgun', name: 'Pump 12 Shotgun', short: 'SHOTGUN', hold: 'rifle', auto: false, damage: 15, pellets: 8, interval: 0.85,
    mag: 6, spread: 0.065, hipSpread: 0.08, range: 38, reload: 2.6, recoil: 0.06, price: 1300, ammoPrice: 90, ammoPack: 24,
    sound: { freq: 900, gain: 0.75, thump: 60 }, muzzle: [0, 0.035, 0.78],
  },
  rifle: {
    id: 'rifle', name: 'R5 Carbine', short: 'RIFLE', hold: 'rifle', auto: true, damage: 34, pellets: 1, interval: 0.1,
    mag: 30, spread: 0.008, hipSpread: 0.04, range: 160, reload: 2.2, recoil: 0.016, price: 3400, ammoPrice: 160, ammoPack: 90,
    sound: { freq: 1250, gain: 0.6, thump: 75 }, muzzle: [0, 0.04, 0.66],
  },
};
export const WEAPON_ORDER = ['pistol', 'smg', 'shotgun', 'rifle'];

// ------------------------------------------------------------------ models
const M = (x, y, z, rx = 0) => new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, 0, 0)), new THREE.Vector3(1, 1, 1));
const B = (w, h, d) => new THREE.BoxGeometry(w, h, d);
const C = (r, len) => new THREE.CylinderGeometry(r, r, len, 10).rotateX(Math.PI / 2);
const METAL = [0.09, 0.095, 0.1];
const POLY = [0.13, 0.13, 0.12];
const WOOD = [0.36, 0.22, 0.12];

const modelCache = {};
function gunGeometry(id) {
  if (modelCache[id]) return modelCache[id];
  let parts;
  if (id === 'pistol') {
    parts = [
      [B(0.03, 0.032, 0.19), M(0, 0.045, 0.06), METAL],
      [B(0.028, 0.022, 0.16), M(0, 0.02, 0.055), POLY],
      [B(0.028, 0.1, 0.045), M(0, -0.03, -0.01, 0.25), POLY],
      [B(0.006, 0.01, 0.006), M(0, 0.065, 0.14), METAL],
    ];
  } else if (id === 'smg') {
    parts = [
      [B(0.045, 0.07, 0.3), M(0, 0.03, 0.12), METAL],
      [C(0.012, 0.12), M(0, 0.035, 0.33), METAL],
      [B(0.03, 0.15, 0.035), M(0, -0.07, 0.13, 0.15), POLY],
      [B(0.03, 0.09, 0.04), M(0, -0.04, 0.0, 0.25), POLY],
      [B(0.025, 0.03, 0.22), M(0, 0.03, -0.12), METAL],
    ];
  } else if (id === 'shotgun') {
    parts = [
      [C(0.014, 0.62), M(0, 0.04, 0.45), METAL],
      [C(0.012, 0.5), M(0, 0.015, 0.4), METAL],
      [B(0.04, 0.035, 0.14), M(0, 0.015, 0.42), WOOD],
      [B(0.042, 0.06, 0.2), M(0, 0.03, 0.06), METAL],
      [B(0.035, 0.07, 0.32), M(0, 0.0, -0.18, -0.12), WOOD],
      [B(0.03, 0.08, 0.04), M(0, -0.04, 0.0, 0.3), WOOD],
    ];
  } else {
    parts = [
      [B(0.04, 0.06, 0.26), M(0, 0.035, 0.08), METAL],
      [B(0.045, 0.05, 0.22), M(0, 0.035, 0.33), POLY],
      [C(0.009, 0.22), M(0, 0.04, 0.55), METAL],
      [B(0.03, 0.13, 0.06), M(0, -0.05, 0.13, 0.25), METAL],
      [B(0.028, 0.08, 0.04), M(0, -0.03, -0.01, 0.3), POLY],
      [B(0.04, 0.06, 0.24), M(0, 0.02, -0.19), POLY],
      [B(0.025, 0.03, 0.08), M(0, 0.08, 0.1), METAL],
    ];
  }
  modelCache[id] = bake(parts);
  return modelCache[id];
}
let gunMat = null;

const _p = new THREE.Vector3();
const _q = new THREE.Quaternion();
const _d = new THREE.Vector3();
const _m = new THREE.Matrix4();
const UP = new THREE.Vector3(0, 1, 0);
// bone frame (Y along the hand, Z up while aiming) -> gun frame (Z barrel, Y up)
const BONE_TO_GUN = new THREE.Quaternion().setFromEuler(new THREE.Euler(-Math.PI / 2, Math.PI, 0, 'YXZ'));

/** A gun mesh that follows a character's right hand. */
export class WeaponModel {
  constructor(scene) {
    if (!gunMat) gunMat = new THREE.MeshStandardMaterial({ vertexColors: true, metalness: 0.6, roughness: 0.45 });
    this.mesh = new THREE.Mesh(gunGeometry('pistol'), gunMat);
    this.mesh.castShadow = true;
    this.mesh.visible = false;
    this.id = null;
    scene.add(this.mesh);
  }

  set(id) {
    if (this.id === id) return;
    this.id = id;
    this.mesh.visible = !!id;
    if (id) this.mesh.geometry = gunGeometry(id);
  }

  update(human) {
    if (!this.id || !human.root.parent) {
      this.mesh.visible = false;
      return;
    }
    this.mesh.visible = !human.dead;
    human.root.updateMatrixWorld(true);
    const hand = human.bones.R_hand;
    hand.getWorldPosition(_p);
    hand.getWorldQuaternion(_q);
    _d.set(0, 1, 0).applyQuaternion(_q);
    this.mesh.position.copy(_p).addScaledVector(_d, 0.06);
    if (human.w.aim > 0.4 || human.w.carry > 0.4) {
      human.weaponDir(_d);
      _m.lookAt(new THREE.Vector3(), _d.negate(), UP);
      this.mesh.quaternion.setFromRotationMatrix(_m);
    } else {
      this.mesh.quaternion.copy(_q).multiply(BONE_TO_GUN);
    }
  }

  muzzle(out = new THREE.Vector3()) {
    const m = WEAPONS[this.id].muzzle;
    return out.set(m[0], m[1], m[2]).applyQuaternion(this.mesh.quaternion).add(this.mesh.position);
  }

  dispose() {
    this.mesh.removeFromParent();
  }
}

// ------------------------------------------------------------------ inventory
export class Inventory {
  constructor() {
    this.owned = {}; // id -> { mag, reserve }
    this.current = null;
  }
  give(id, ammo) {
    const def = WEAPONS[id];
    if (!this.owned[id]) {
      this.owned[id] = { mag: Math.min(def.mag, ammo), reserve: Math.max(0, ammo - def.mag) };
      if (!this.current) this.current = id;
    } else this.owned[id].reserve += ammo;
  }
  clear() {
    this.owned = {};
    this.current = null;
  }
  get list() {
    return WEAPON_ORDER.filter((id) => this.owned[id]);
  }
  cycle(dir) {
    const opts = [null, ...this.list];
    const i = opts.indexOf(this.current);
    this.current = opts[(i + dir + opts.length) % opts.length];
  }
  select(index) {
    const opts = [null, ...this.list];
    if (index < opts.length) this.current = opts[index];
  }
}

// ------------------------------------------------------------------ shooting
const ray = { ray: null };

/**
 * Fires one shot (all pellets) from `origin` toward `dir`. Damages whatever is
 * hit through the physics target registry and draws effects.
 * Returns true if any pellet hit a character or vehicle.
 */
export function fireShot(game, { origin, dir, def, shooter, spread, excludeCollider, muzzle }) {
  const R = game.physics.R;
  if (!ray.ray) ray.ray = new R.Ray({ x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: 1 });
  const mask = groups(GROUP.ALL, GROUP.STATIC | GROUP.VEHICLE | GROUP.PED | GROUP.PLAYER);
  let hitSomeone = false;
  const d = new THREE.Vector3();
  for (let i = 0; i < def.pellets; i++) {
    d.copy(dir);
    if (spread > 0) {
      d.x += (Math.random() - 0.5) * 2 * spread;
      d.y += (Math.random() - 0.5) * 2 * spread;
      d.z += (Math.random() - 0.5) * 2 * spread;
    }
    d.normalize();
    ray.ray.origin = { x: origin.x, y: origin.y, z: origin.z };
    ray.ray.dir = { x: d.x, y: d.y, z: d.z };
    const hit = game.physics.world.castRayAndGetNormal(ray.ray, def.range, true, undefined, mask, excludeCollider);
    let dist = hit ? hit.timeOfImpact : def.range;
    const point = origin.clone().addScaledVector(d, dist);
    // water surface
    const wl = game.water.level;
    if (d.y < 0 && origin.y > wl && point.y < wl) {
      const t = (wl - origin.y) / d.y;
      if (t < dist && game.water.floorAt(origin.x + d.x * t, origin.z + d.z * t) < wl) {
        dist = t;
        point.copy(origin).addScaledVector(d, t);
        game.effects.impact(point, null, 'water');
        if (i === 0) game.effects.tracer(muzzle || origin, point);
        continue;
      }
    }
    if (i === 0 || i % 3 === 0) game.effects.tracer(muzzle || origin, point);
    if (!hit) continue;
    const target = game.physics.targets.get(hit.collider.handle);
    if (target) {
      const n = hit.normal;
      target.onShot(def.damage, point, d, shooter, n);
      game.effects.impact(point, n, target.fleshy ? 'flesh' : 'metal');
      hitSomeone = true;
    } else {
      const sand = point.x > game.layout.promenade.x1 - 3;
      game.effects.impact(point, hit.normal, sand ? 'sand' : 'concrete');
      if (Math.random() < 0.3) game.audio.ricochet(point);
    }
  }
  game.audio.gunshot(def, origin);
  game.events.emit('shot', { shooter, position: origin, def });
  return hitSomeone;
}

/** The player's weapon handling: aiming, firing, recoil and reloading. */
export class PlayerWeapons {
  constructor(game, player) {
    this.game = game;
    this.player = player;
    this.inv = new Inventory();
    this.model = new WeaponModel(game.scene);
    this.cooldown = 0;
    this.reloading = 0;
    this.triggerHeld = false;
    this.bloom = 0;
    this.lockTarget = null;
  }

  get def() {
    return this.inv.current ? WEAPONS[this.inv.current] : null;
  }
  get ammo() {
    return this.inv.current ? this.inv.owned[this.inv.current] : null;
  }

  startReload() {
    const a = this.ammo;
    const def = this.def;
    if (!a || this.reloading > 0 || a.reserve <= 0 || a.mag >= def.mag) return;
    this.reloading = def.reload;
    this.game.audio.reload();
  }

  update(dt, input, cam) {
    const p = this.player;
    const onFoot = p.state === 'foot';
    this.cooldown -= dt;
    this.bloom = Math.max(0, this.bloom - dt * 2.5);
    if (onFoot) {
      if (input.pressed('nextWeapon')) this.switchTo(() => this.inv.cycle(1));
      if (input.pressed('prevWeapon')) this.switchTo(() => this.inv.cycle(-1));
      for (let k = 0; k <= 4; k++) if (input.pressed('weapon' + k)) this.switchTo(() => this.inv.select(k));
      if (input.pressed('reload')) this.startReload();
    }
    if (this.reloading > 0) {
      this.reloading -= dt;
      if (this.reloading <= 0) {
        const a = this.ammo;
        const take = Math.min(this.def.mag - a.mag, a.reserve);
        a.mag += take;
        a.reserve -= take;
      }
    }
    const def = this.def;
    const visible = onFoot || p.state === 'swim' ? (p.state === 'swim' ? null : this.inv.current) : null;
    this.model.set(visible);
    p.human.hold = def && onFoot ? def.hold : null;
    this.aiming = !!(def && onFoot && (input.aim || (input.fire && input.mode !== 'touch')));
    if (!def || !onFoot) {
      this.triggerHeld = input.fire;
      return;
    }
    const a = this.ammo;
    // quick taps on touch can start and end between two frames: count the edge too
    const wantFire = (input.fire && (def.auto || !this.triggerHeld)) || input.pressed('fire');
    this.triggerHeld = input.fire;
    if (wantFire && this.cooldown <= 0 && this.reloading <= 0) {
      if (a.mag <= 0) {
        if (a.reserve > 0) this.startReload();
        else if (!this.clicked) {
          this.game.audio.dryFire();
          this.clicked = true;
        }
      } else this.fire(cam, input.mode === 'touch');
    }
    if (!input.fire) this.clicked = false;
  }

  switchTo(fn) {
    const before = this.inv.current;
    fn();
    if (this.inv.current !== before) {
      this.reloading = 0;
      this.cooldown = 0.25;
      this.game.audio.reload(0.4);
    }
  }

  /** Aim direction from the camera through the crosshair, with touch auto-aim. */
  aimRay(cam, autoAim) {
    const camera = this.game.camera;
    const origin = camera.position.clone();
    const dir = new THREE.Vector3();
    camera.getWorldDirection(dir);
    this.lockTarget = null;
    if (autoAim) {
      const t = this.game.findAimTarget(origin, dir, 40, 0.42);
      if (t) {
        this.lockTarget = t;
        dir.copy(t.aimPoint()).sub(origin).normalize();
      }
    }
    return { origin, dir };
  }

  fire(cam, touch) {
    const def = this.def;
    const a = this.ammo;
    const p = this.player;
    a.mag--;
    this.cooldown = def.interval;
    const { origin, dir } = this.aimRay(cam, touch);
    // find the aimed point from the camera, then shoot from the muzzle toward it
    const physics = this.game.physics;
    const mask = groups(GROUP.ALL, GROUP.STATIC | GROUP.VEHICLE | GROUP.PED);
    const skip = Math.max(0, this.game.cameraRig.dist + 0.4);
    const start = origin.clone().addScaledVector(dir, skip);
    const dist = physics.rayDistance(start, dir, def.range, mask) + skip;
    const aimPoint = origin.clone().addScaledVector(dir, dist);
    p.human.root.updateMatrixWorld(true);
    this.model.update(p.human);
    const muzzle = this.model.muzzle();
    const chest = p.pos.clone().add(new THREE.Vector3(0, 1.45, 0));
    const shotDir = aimPoint.clone().sub(chest).normalize();
    const moving = Math.min(1, p.speed / 4);
    const spread = (this.aiming && !touch ? def.spread : def.hipSpread) * (1 + moving * 0.8) + this.bloom * 0.02;
    fireShot(this.game, { origin: chest, dir: shotDir, def, shooter: p, spread, excludeCollider: p.collider, muzzle });
    this.game.effects.muzzle(muzzle, shotDir, def.pellets > 1);
    this.bloom = Math.min(1.5, this.bloom + 0.35);
    // recoil kicks the camera up a little
    this.game.cameraRig.pitch -= def.recoil * (0.7 + Math.random() * 0.6);
    this.game.cameraRig.yaw += (Math.random() - 0.5) * def.recoil * 0.6;
    this.game.cameraRig.addShake(def.pellets > 1 ? 0.12 : 0.03);
    if (a.mag <= 0 && a.reserve > 0) setTimeout(() => this.startReload(), 250);
  }
}
