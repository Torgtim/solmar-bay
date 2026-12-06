// The player: on-foot movement with Rapier's character controller, swimming,
// and getting in and out of cars.
import * as THREE from 'three';
import { PALETTES } from './human.js';
import { PlayerWeapons } from '../combat/weapons.js';
import { GROUP, groups } from '../shared.js';
import { clamp, damp, dampAngle, lerp, wrapAngle } from '../utils.js';

const CAPSULE_HALF = 0.55;
const CAPSULE_R = 0.3;
const CENTER = CAPSULE_HALF + CAPSULE_R + 0.03; // body centre above the feet

const SPEED = { walk: 1.65, jog: 4.6, sprint: 7.3, swim: 1.5, swimFast: 2.4 };

export class Player {
  constructor(game, spawn) {
    this.game = game;
    this.human = game.humans.create(PALETTES.hero);
    game.scene.add(this.human.root);
    const R = game.physics.R;
    const world = game.physics.world;
    this.body = world.createRigidBody(R.RigidBodyDesc.kinematicPositionBased().setTranslation(spawn.x, (spawn.y ?? 0.15) + CENTER + 0.25, spawn.z));
    this.collider = world.createCollider(
      R.ColliderDesc.capsule(CAPSULE_HALF, CAPSULE_R).setCollisionGroups(groups(GROUP.PLAYER, GROUP.STATIC | GROUP.PROP)),
      this.body
    );
    this.cc = world.createCharacterController(0.03);
    this.cc.enableAutostep(0.36, 0.12, false);
    this.cc.enableSnapToGround(0.4);
    this.cc.setMaxSlopeClimbAngle((52 * Math.PI) / 180);
    this.cc.setMinSlopeSlideAngle((60 * Math.PI) / 180);
    this.cc.setApplyImpulsesToDynamicBodies(true);
    this.cc.setCharacterMass(80);
    this.queryGroups = groups(GROUP.STATIC, GROUP.STATIC | GROUP.VEHICLE | GROUP.PROP);

    this.pos = new THREE.Vector3(spawn.x, spawn.y ?? 0.15, spawn.z);
    this.vel = new THREE.Vector3();
    this.vy = 0;
    this.yaw = spawn.yaw ?? 0;
    this.grounded = true;
    this.state = 'foot'; // foot | swim | entering | driving | exiting
    this.vehicle = null;
    this.lastVehicle = null;
    this.t = 0;
    this.health = 100;
    this.armor = 0;
    this.money = 5000;
    this.speed = 0;
    this.turn = 0;
    this.accel = 0;
    this.lastSafe = this.pos.clone();
    this.nearCar = null;
    this.exitRequest = false;
    this.human.root.position.copy(this.pos);
    this.human.root.rotation.y = this.yaw;
    this.human.footstep = (side, speed) => game.audio.footstep(this.surface(), speed);
    // bullets can hit the player
    this.fleshy = true;
    game.physics.targets.set(this.collider.handle, this);
    this.weapons = new PlayerWeapons(game, this);
    this.weapons.inv.give('pistol', 60);
    this.weapons.inv.current = null; // start unarmed; Q / 1-5 to draw
    this.palette = PALETTES.hero;
    this.downTime = 0;
  }

  /** Called by the shooting code when a bullet hits the player. */
  onShot(damage, point, dir, shooter) {
    this.damage(damage, shooter);
  }

  /** Damage goes to body armour first. */
  damage(amount, source) {
    if (this.state === 'dead' || this.state === 'busted') return;
    const absorbed = Math.min(this.armor, amount * 0.75);
    this.armor -= absorbed;
    this.health -= amount - absorbed;
    this.game.hud.flashDamage(Math.min(1, amount / 30));
    this.game.cameraRig.addShake(Math.min(0.3, amount / 60));
    if (this.health <= 0) {
      this.health = 0;
      this.game.playerDown('dead');
    }
  }

  /** Leaves any vehicle instantly (death, arrest, respawn). */
  forceOutOfVehicle() {
    const v = this.vehicle;
    if (!v) return;
    const p = v.toWorld(v.geo.door);
    v.driver = null;
    v.setInput({ throttle: 0, brake: 1, steer: 0, handbrake: true });
    this.vehicle = null;
    this.game.scene.add(this.human.root);
    this.collider.setEnabled(true);
    const ground = this.game.physics.castDown(p.x, p.y + 2.5, p.z);
    this.teleport(p.x, ground !== null ? ground + 0.02 : p.y, p.z, v.yaw + Math.PI / 2);
    this.state = 'foot';
  }

  updateDown(dt) {
    this.downTime += dt;
    this.human.root.position.copy(this.pos);
    this.human.root.rotation.y = this.yaw;
    if (this.state === 'busted') {
      // hands up
      this.human.update(dt, { mode: 'foot', speed: 0, grounded: true });
    } else this.human.update(dt, { mode: 'foot', speed: 0, grounded: true, dead: true });
    this.weapons.model.update(this.human);
  }

  surface() {
    const p = this.pos;
    if (p.x > this.game.layout.promenade.x1 - 2.6) return 'sand';
    if (this.state === 'swim') return 'water';
    return 'hard';
  }

  teleport(x, y, z, yaw) {
    this.pos.set(x, y, z);
    this.body.setTranslation({ x, y: y + CENTER, z }, true);
    this.body.setNextKinematicTranslation({ x, y: y + CENTER, z });
    this.vel.set(0, 0, 0);
    this.vy = 0;
    if (yaw !== undefined) this.yaw = yaw;
    this.human.root.position.copy(this.pos);
    this.human.root.rotation.y = this.yaw;
  }

  update(dt, input, cam) {
    this.t += dt;
    if (this.state === 'dead' || this.state === 'busted') {
      this.updateDown(dt);
      return;
    }
    this.weapons.update(dt, input, cam);
    switch (this.state) {
      case 'foot':
      case 'swim':
        this.updateFoot(dt, input, cam);
        break;
      case 'entering':
        this.updateEntering(dt);
        break;
      case 'driving':
        this.updateDriving(dt, input);
        break;
      case 'exiting':
        this.updateExiting(dt);
        break;
    }
    this.weapons.model.update(this.human);
  }

  // ------------------------------------------------------------------ on foot
  updateFoot(dt, input, cam) {
    const swim = this.state === 'swim';
    const mx = input.move.x;
    const my = input.move.y;
    const mag = Math.min(1, Math.hypot(mx, my));
    const fx = Math.sin(cam.yaw);
    const fz = Math.cos(cam.yaw);
    // right = (-cos, 0, sin)
    let dx = fx * my - Math.cos(cam.yaw) * mx;
    let dz = fz * my + Math.sin(cam.yaw) * mx;
    const dl = Math.hypot(dx, dz);
    if (dl > 1e-4) {
      dx /= dl;
      dz /= dl;
    }
    const aiming = this.weapons.aiming && !swim;
    let target = 0;
    if (mag > 0.05) {
      if (swim) target = input.sprint ? SPEED.swimFast : SPEED.swim;
      else if (input.sprint) target = SPEED.sprint;
      else if (input.walk || (input.analog && mag < 0.6)) target = SPEED.walk * Math.max(0.5, mag / 0.6);
      else target = SPEED.jog * (input.analog ? clamp(mag, 0.6, 1) : 1);
      if (aiming) target = Math.min(target, SPEED.walk * 1.25 * Math.max(0.5, mag));
    }
    const lambda = this.grounded || swim ? (target > this.speed ? 6 : 9) : 1.5;
    const prevSpeed = this.speed;
    this.vel.x = damp(this.vel.x, dx * target, lambda, dt);
    this.vel.z = damp(this.vel.z, dz * target, lambda, dt);
    const prevYaw = this.yaw;
    if (aiming) this.yaw = dampAngle(this.yaw, cam.yaw, 20, dt);
    else if (target > 0.1 && (this.grounded || swim)) this.yaw = dampAngle(this.yaw, Math.atan2(dx, dz), swim ? 4 : 11, dt);
    else if (target > 0.1) this.yaw = dampAngle(this.yaw, Math.atan2(dx, dz), 3, dt);
    this.turn = wrapAngle(this.yaw - prevYaw) / Math.max(dt, 1e-4);

    const water = this.game.water;
    if (swim) {
      this.vy = 0;
      const targetY = water.level - 1.42;
      const desired = { x: this.vel.x * dt, y: (targetY - this.pos.y) * Math.min(1, dt * 4), z: this.vel.z * dt };
      this.move(desired);
      const floor = water.floorAt(this.pos.x, this.pos.z);
      if (floor > water.level - 1.3) this.state = 'foot';
      // climb out onto a sea wall / bridge landing
      if (input.pressed('jump')) this.tryClimbOut();
    } else {
      this.vy -= 22 * dt;
      if (this.grounded && input.pressed('jump')) {
        this.vy = 5.2;
        this.grounded = false;
        this.game.audio.jump();
      }
      const desired = { x: this.vel.x * dt, y: this.vy * dt, z: this.vel.z * dt };
      const before = this.pos.y;
      this.move(desired);
      if (this.grounded && this.vy < 0) this.vy = -1;
      if (this.vy > 0 && this.pos.y - before < desired.y * 0.5) this.vy = 0;
      const floor = water.floorAt(this.pos.x, this.pos.z);
      if (this.pos.y < water.level - 1.35 && floor < water.level - 1.4) {
        this.state = 'swim';
        this.game.audio.splash();
      }
      if (this.grounded) this.lastSafe.copy(this.pos);
    }
    if (this.pos.y < -30) this.teleport(this.lastSafe.x, this.lastSafe.y + 1, this.lastSafe.z);
    const hs = Math.hypot(this.vel.x, this.vel.z);
    this.accel = (hs - prevSpeed) / Math.max(dt, 1e-4);
    this.speed = hs;

    // vehicles: find the nearest one we could enter
    this.nearShop = this.state === 'foot' && this.game.shops ? this.game.shops.near(this.pos) : null;
    this.nearCar = this.state === 'foot' && !this.nearShop ? this.game.vehicles.findNearestDoor(this.pos, 5) : null;
    if (this.nearShop && input.pressed('interact')) this.game.shops.open(this.nearShop);
    else if (this.nearCar && input.pressed('interact')) this.startEntering(this.nearCar);

    this.human.root.position.copy(this.pos);
    this.human.root.rotation.y = this.yaw;
    const lookRel = wrapAngle(cam.yaw - this.yaw);
    this.human.update(dt, {
      mode: swim ? 'swim' : 'foot',
      speed: hs,
      grounded: this.grounded,
      vy: this.vy,
      turn: this.turn,
      accel: this.accel,
      look: aiming ? 0 : Math.abs(lookRel) < 1.6 ? lookRel : 0,
      hold: swim ? null : this.human.hold,
      aim: aiming,
      aimPitch: -cam.pitch,
    });
  }

  move(desired) {
    this.cc.computeColliderMovement(this.collider, desired, this.game.physics.R.QueryFilterFlags.EXCLUDE_SENSORS, this.queryGroups);
    const m = this.cc.computedMovement();
    this.grounded = this.cc.computedGrounded();
    const t = this.body.translation();
    const nx = t.x + m.x;
    const ny = t.y + m.y;
    const nz = t.z + m.z;
    this.body.setNextKinematicTranslation({ x: nx, y: ny, z: nz });
    // the body moves at the next physics step; track our own position now
    this.body.setTranslation({ x: nx, y: ny, z: nz }, true);
    this.game.physics.world.propagateModifiedBodyPositionsToColliders();
    this.pos.set(nx, ny - CENTER, nz);
  }

  tryClimbOut() {
    const water = this.game.water;
    for (const dist of [1.0, 1.6, 2.2]) {
      const x = this.pos.x + Math.sin(this.yaw) * dist;
      const z = this.pos.z + Math.cos(this.yaw) * dist;
      const floor = water.floorAt(x, z);
      if (floor > water.level + 0.3) {
        const hit = this.game.physics.castDown(x, 30, z);
        const y = hit !== null ? hit : floor + 0.2;
        this.teleport(x, y + 0.05, z, this.yaw);
        this.state = 'foot';
        return;
      }
    }
  }

  // ------------------------------------------------------------------ vehicles
  startEntering(v) {
    const dL = v.toWorld(v.geo.door).distanceTo(this.pos);
    const dR = v.toWorld(v.geo.doorR).distanceTo(this.pos);
    this.enterSide = dR + 0.6 < dL ? 'R' : 'L';
    this.vehicle = v;
    v.driver = this;
    this.state = 'entering';
    this.t = 0;
    this.enterPhase = 'walk';
    this.vel.set(0, 0, 0);
    this.collider.setEnabled(false);
    this.game.audio.door();
  }

  updateEntering(dt) {
    const v = this.vehicle;
    const door = v.toWorld(this.enterSide === 'L' ? v.geo.door : v.geo.doorR);
    if (this.enterPhase === 'walk') {
      const to = door.clone().sub(this.pos);
      to.y = 0;
      const d = to.length();
      if (d > 0.25 && this.t < 2.2) {
        const step = Math.min(d, 3.2 * dt);
        this.pos.addScaledVector(to.normalize(), step);
        this.yaw = dampAngle(this.yaw, Math.atan2(to.x, to.z), 12, dt);
        this.human.root.position.copy(this.pos);
        this.human.root.rotation.y = this.yaw;
        this.human.update(dt, { mode: 'foot', speed: 3.2, grounded: true });
        return;
      }
      // parent the character to the car and slide into the seat
      this.enterPhase = 'sit';
      this.t = 0;
      v.root.add(this.human.root);
      const local = v.root.worldToLocal(this.pos.clone());
      this.enterFrom = local;
      this.human.root.rotation.y = 0;
    }
    const k = Math.min(1, this.t / 0.55);
    const e = k * k * (3 - 2 * k);
    const seat = v.geo.seat;
    this.human.root.position.set(lerp(this.enterFrom.x, seat.x, e), lerp(this.enterFrom.y, seat.y, e), lerp(this.enterFrom.z, seat.z, e));
    this.human.root.rotation.y = lerp(this.enterSide === 'L' ? -Math.PI / 2 : Math.PI / 2, 0, e);
    this.human.update(dt, { mode: 'drive', speed: 0, grounded: true, steer: 0 });
    if (k >= 1) {
      this.state = 'driving';
      this.lastVehicle = v;
      this.game.events.emit('enterVehicle', v);
    }
  }

  updateDriving(dt, input) {
    const v = this.vehicle;
    const wantExit = input.pressed('interact');
    if (wantExit) this.exitRequest = true;
    const inp = {
      throttle: input.throttle,
      brake: input.brake,
      steer: input.steer,
      handbrake: input.handbrake,
    };
    if (this.exitRequest) {
      inp.throttle = 0;
      inp.brake = 1;
      if (Math.abs(v.speed) < 3) this.startExiting();
    }
    v.setInput(inp);
    if (input.pressed('reset') || v.flippedTime > 2.5) v.resetUpright();
    v.hornOn = input.horn;
    // car sinking: get out and swim
    if (v.sinking > 1.4) {
      this.startExiting(true);
      return;
    }
    this.human.root.position.copy(v.geo.seat);
    this.human.update(dt, { mode: 'drive', speed: 0, grounded: true, steer: v.phys.steerAngle / Math.max(0.1, v.phys.P.steer) * -1, look: 0 });
    this.pos.copy(v.position);
  }

  startExiting(swimOut = false) {
    const v = this.vehicle;
    this.exitRequest = false;
    this.state = 'exiting';
    this.t = 0;
    this.swimOut = swimOut;
    // choose a free side
    const sides = this.enterSide === 'R' ? ['R', 'L'] : ['L', 'R'];
    this.exitSide = sides[0];
    for (const s of sides) {
      const p = v.toWorld(s === 'L' ? v.geo.door : v.geo.doorR);
      if (!this.game.physics.blocked(p.x, p.y + 1.0, p.z, 0.35)) {
        this.exitSide = s;
        break;
      }
    }
    this.exitFrom = this.human.root.position.clone();
    this.game.audio.door();
  }

  updateExiting(dt) {
    const v = this.vehicle;
    const k = Math.min(1, this.t / 0.5);
    const e = k * k * (3 - 2 * k);
    const door = (this.exitSide === 'L' ? v.geo.door : v.geo.doorR).clone();
    door.y = 0.05;
    this.human.root.position.lerpVectors(this.exitFrom, door, e);
    this.human.root.rotation.y = lerp(0, this.exitSide === 'L' ? Math.PI / 2 : -Math.PI / 2, e);
    this.human.update(dt, { mode: k < 0.6 ? 'drive' : 'foot', speed: 0, grounded: true });
    v.setInput({ throttle: 0, brake: 1, steer: 0, handbrake: true });
    if (k >= 1) {
      const world = v.toWorld(door);
      const yaw = v.yaw + (this.exitSide === 'L' ? Math.PI / 2 : -Math.PI / 2);
      this.game.scene.add(this.human.root);
      const ground = this.game.physics.castDown(world.x, world.y + 2.5, world.z);
      v.driver = null;
      this.vehicle = null;
      this.collider.setEnabled(true);
      this.teleport(world.x, ground !== null ? ground + 0.02 : world.y, world.z, yaw);
      this.state = this.swimOut ? 'swim' : 'foot';
      if (this.swimOut) this.pos.y = this.game.water.level - 1.42;
      this.game.events.emit('exitVehicle', v);
    }
  }

  get inVehicle() {
    return this.state === 'driving' || this.state === 'entering' || this.state === 'exiting';
  }
}
