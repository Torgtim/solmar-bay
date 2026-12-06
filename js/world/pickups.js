// Spinning pickups dropped in the world: cash, ammo and health.
import * as THREE from 'three';
import { WEAPONS } from '../combat/weapons.js';

const TYPES = {
  cash: { color: 0x3fbf5f, emissive: 0x0b3a14 },
  ammo: { color: 0xd8b23a, emissive: 0x3a2a05 },
  health: { color: 0xe8eef0, emissive: 0x3a0505 },
};

export class Pickups {
  constructor(game) {
    this.game = game;
    this.list = [];
    this.geo = {
      cash: new THREE.BoxGeometry(0.32, 0.06, 0.16),
      ammo: new THREE.BoxGeometry(0.26, 0.18, 0.16),
      health: new THREE.BoxGeometry(0.3, 0.22, 0.22),
    };
    this.mats = {};
    for (const [k, t] of Object.entries(TYPES)) this.mats[k] = new THREE.MeshStandardMaterial({ color: t.color, emissive: t.emissive, roughness: 0.5 });
  }

  spawn(type, pos, amount, extra = {}) {
    const mesh = new THREE.Mesh(this.geo[type], this.mats[type]);
    mesh.position.set(pos.x, (pos.y ?? 0.15) + 0.35, pos.z);
    mesh.castShadow = true;
    this.game.scene.add(mesh);
    this.list.push({ type, mesh, amount, t: Math.random() * 6, life: 60, ...extra });
  }

  update(dt) {
    const p = this.game.player;
    const pos = p.state === 'driving' ? p.vehicle.position : p.pos;
    for (const it of this.list.slice()) {
      it.t += dt;
      it.life -= dt;
      it.mesh.rotation.y = it.t * 2.2;
      it.mesh.position.y += Math.sin(it.t * 3) * 0.002;
      const d = it.mesh.position.distanceTo(new THREE.Vector3(pos.x, pos.y + 0.5, pos.z));
      if (d < 1.4 && p.state !== 'dead') {
        this.collect(it);
        this.remove(it);
      } else if (it.life <= 0) this.remove(it);
    }
  }

  collect(it) {
    const g = this.game;
    const p = g.player;
    if (it.type === 'cash') {
      p.money += it.amount;
      g.hud.note(`+$${it.amount}`, 1500);
      g.audio.cash();
    } else if (it.type === 'ammo') {
      p.weapons.inv.give(it.weapon, it.amount);
      g.hud.note(`+${it.amount} ${WEAPONS[it.weapon].short.toLowerCase()} ammo`, 1500);
      g.audio.reload(0.6);
    } else {
      p.health = Math.min(100, p.health + it.amount);
      g.audio.cash();
    }
  }

  remove(it) {
    const i = this.list.indexOf(it);
    if (i >= 0) this.list.splice(i, 1);
    this.game.scene.remove(it.mesh);
  }
}
