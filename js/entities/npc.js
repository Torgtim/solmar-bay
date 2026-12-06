// A non-player character on foot (pedestrians and police officers share this):
// skinned body, physics capsule for bullets, health, death and knockback.
import * as THREE from 'three';
import { GROUP, groups } from '../shared.js';
import { WeaponModel } from '../combat/weapons.js';
import { RNG, clamp, dampAngle } from '../utils.js';

const CAP_HALF = 0.55;
const CAP_R = 0.28;
const CENTER = CAP_HALF + CAP_R + 0.03;
const rng = new RNG(777);

const SKIN = [0xf1c7a5, 0xe0ac85, 0xc58c66, 0x9c6a48, 0x7a4e33, 0x5a3825];
const HAIR = [0x1d1510, 0x3b2a1e, 0x6b4a2b, 0xb08850, 0x2a2a2a, 0x8a8a88];
const TOPS = [0xe9e4d8, 0xd65a4a, 0x3b7fc4, 0xf2c14e, 0x2f2f33, 0x6fbfa8, 0xf08fb0, 0x9b6fd1, 0xffffff, 0x4a6b3a];
const BOTTOMS = [0x30425e, 0x23262b, 0xc9b48f, 0x6a7a8c, 0x3f5a3a, 0xe8e4dc, 0x7a4a3a];
const SHOES = [0x2a2a2e, 0xf2f2f0, 0x8a5a36, 0xb03030, 0x2b4a8a];

export function randomPalette() {
  return {
    skin: rng.pick(SKIN), hair: rng.pick(HAIR), shirt: rng.pick(TOPS), pants: rng.pick(BOTTOMS),
    shoes: rng.pick(SHOES), sole: 0xeeeeea, belt: 0x2a2018, lips: 0x9a5a50,
  };
}
export const COP_PALETTE = { skin: 0xc58c66, hair: 0x1d1510, shirt: 0x1f2d4a, pants: 0x161c2c, shoes: 0x111111, sole: 0x222222, belt: 0x0b0b0b, lips: 0x9a5a50 };

let capGeo = null;
function copCap() {
  if (!capGeo) {
    const a = new THREE.CylinderGeometry(0.098, 0.1, 0.07, 14).translate(0, 0.035, 0);
    const b = new THREE.CylinderGeometry(0.1, 0.1, 0.01, 14, 1).scale(1, 1, 1.25).translate(0, 0.005, 0.045);
    capGeo = [a, b];
  }
  return capGeo;
}

export class NPC {
  constructor(game, { palette, pos, yaw = 0, cop = false }) {
    this.game = game;
    this.cop = cop;
    this.human = game.humans.create(palette, 'human_lod1');
    this.human.mesh.castShadow = game.quality.shadowSize >= 2048;
    game.scene.add(this.human.root);
    if (cop) {
      const mat = new THREE.MeshStandardMaterial({ color: 0x141b2c, roughness: 0.6 });
      for (const g of copCap()) {
        const m = new THREE.Mesh(g, mat);
        m.position.set(0, 0.165, -0.01).applyAxisAngle(new THREE.Vector3(1, 0, 0), 0);
        this.human.bones.head.add(m);
      }
    }
    // Physics bodies are pooled: removing Rapier bodies and creating new ones
    // in the freed slots left freshly spawned cars disabled (Rapier 0.21).
    const pool = (game.npcBodyPool ||= []);
    const R = game.physics.R;
    const slot = pool.pop();
    if (slot) {
      this.body = slot.body;
      this.collider = slot.collider;
      this.body.setTranslation({ x: pos.x, y: pos.y + CENTER, z: pos.z }, true);
      this.body.setNextKinematicTranslation({ x: pos.x, y: pos.y + CENTER, z: pos.z });
      this.collider.setCollisionGroups(groups(GROUP.PED, GROUP.PED | GROUP.STATIC));
    } else {
      this.body = game.physics.world.createRigidBody(R.RigidBodyDesc.kinematicPositionBased().setTranslation(pos.x, pos.y + CENTER, pos.z));
      this.collider = game.physics.world.createCollider(
        R.ColliderDesc.capsule(CAP_HALF, CAP_R).setCollisionGroups(groups(GROUP.PED, GROUP.PED | GROUP.STATIC)),
        this.body
      );
    }
    game.physics.targets.set(this.collider.handle, this);
    this.fleshy = true;
    this.pos = new THREE.Vector3(pos.x, pos.y, pos.z);
    this.vel = new THREE.Vector3();
    this.yaw = yaw;
    this.health = cop ? 110 : 60;
    this.dead = false;
    this.deadTime = 0;
    this.speed = 0;
    this.grounded = true;
    this.vy = 0;
    this.flying = false;
    this.aim = false;
    this.aimPitch = 0;
    this.weapon = null;
    this.lookYaw = 0;
    this.human.root.position.copy(this.pos);
    this.human.root.rotation.y = yaw;
  }

  giveWeapon(id) {
    this.weapon = new WeaponModel(this.game.scene);
    this.weapon.set(id);
  }

  chest(out = new THREE.Vector3()) {
    return out.copy(this.pos).add({ x: 0, y: 1.35, z: 0 });
  }
  aimPoint() {
    return this.chest();
  }

  /** Called by the shooting code when a bullet hits this character. */
  onShot(damage, point, dir, shooter) {
    if (this.dead) return;
    const head = point.y - this.pos.y > 1.55;
    this.health -= damage * (head ? 2.5 : 1);
    this.lastAttacker = shooter;
    this.game.events.emit('npcHurt', { npc: this, shooter });
    if (this.health <= 0) this.die(dir, shooter, 2);
  }

  die(dir, killer, push = 2) {
    if (this.dead) return;
    this.dead = true;
    this.deadTime = 0;
    this.health = 0;
    this.groundY = this.pos.y;
    this.game.physics.targets.delete(this.collider.handle);
    // park the capsule underground instead of disabling it (see the pool note)
    this.collider.setCollisionGroups(0);
    // face the hit so the body falls away from it
    if (dir) this.yaw = Math.atan2(-dir.x, -dir.z);
    if (dir && push > 0) {
      this.vel.set(dir.x * push, Math.max(0.5, push * 0.4), dir.z * push);
      this.flying = push > 4;
    } else this.vel.set(0, 0, 0);
    this.game.events.emit('npcKilled', { npc: this, killer });
  }

  /** Move with the shared character controller (collides with buildings). */
  moveCC(dx, dz, dt) {
    const g = this.game;
    this.vy -= 22 * dt;
    const cc = g.npcController;
    cc.computeColliderMovement(this.collider, { x: dx, y: this.vy * dt, z: dz }, g.physics.R.QueryFilterFlags.EXCLUDE_SENSORS, groups(GROUP.STATIC, GROUP.STATIC));
    const m = cc.computedMovement();
    this.grounded = cc.computedGrounded();
    if (this.grounded) this.vy = -1;
    this.setPos(this.pos.x + m.x, this.pos.y + m.y, this.pos.z + m.z);
    return Math.hypot(m.x, m.z) / Math.max(dt, 1e-4);
  }

  setPos(x, y, z) {
    this.pos.set(x, y, z);
    this.body.setNextKinematicTranslation({ x, y: y + CENTER, z });
    this.body.setTranslation({ x, y: y + CENTER, z }, true);
  }

  faceTowards(x, z, dt, rate = 8) {
    this.yaw = dampAngle(this.yaw, Math.atan2(x - this.pos.x, z - this.pos.z), rate, dt);
  }

  updateBody(dt) {
    if (this.dead) {
      this.deadTime += dt;
      if (this.vel.lengthSq() > 0.01) {
        // knocked through the air (car hits, explosions)
        this.vel.y -= 18 * dt;
        this.pos.addScaledVector(this.vel, dt);
        const ground = this.groundY ?? 0.15;
        if (this.pos.y <= ground) {
          this.pos.y = ground;
          this.vel.multiplyScalar(this.flying ? 0.35 : 0);
          this.vel.y = Math.abs(this.vel.y) > 2 ? Math.abs(this.vel.y) * 0.3 : 0;
          if (this.vel.lengthSq() < 0.5) this.vel.set(0, 0, 0);
        }
      }
    }
    this.human.root.position.copy(this.pos);
    this.human.root.rotation.y = this.yaw;
    this.human.update(dt, {
      mode: 'foot',
      speed: this.dead ? 0 : this.speed,
      grounded: true,
      aim: this.aim,
      aimPitch: this.aimPitch,
      hold: this.weapon ? 'pistol' : null,
      look: this.lookYaw,
      dead: this.dead,
    });
    if (this.weapon) this.weapon.update(this.human);
  }

  dispose() {
    const g = this.game;
    g.physics.targets.delete(this.collider.handle);
    this.collider.setCollisionGroups(0);
    const far = { x: 0, y: -500 - (g.npcBodyPool || []).length * 3, z: 0 };
    this.body.setTranslation(far, true);
    this.body.setNextKinematicTranslation(far);
    (g.npcBodyPool ||= []).push({ body: this.body, collider: this.collider });
    g.scene.remove(this.human.root);
    this.human.material.dispose();
    if (this.weapon) this.weapon.dispose();
  }
}

export { CENTER as NPC_CENTER, clamp };
