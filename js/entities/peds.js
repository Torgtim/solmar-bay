// Pedestrians: walk loops around the city block sidewalks and the promenade,
// panic and run when there is shooting, get hit by cars, and drop cash.
import * as THREE from 'three';
import { NPC, randomPalette } from './npc.js';
import { RNG, clamp } from '../utils.js';

const INSET = 2.9; // metres from the curb: clear of lamps, palms and grates
const Y = 0.15;

/** A closed rectangular walking loop. */
class Loop {
  constructor(x0, z0, x1, z1) {
    Object.assign(this, { x0, z0, x1, z1 });
    this.w = x1 - x0;
    this.h = z1 - z0;
    this.len = 2 * (this.w + this.h);
    this.cx = (x0 + x1) / 2;
    this.cz = (z0 + z1) / 2;
  }
  at(s, out) {
    s = ((s % this.len) + this.len) % this.len;
    const { x0, z0, x1, z1, w, h } = this;
    if (s < w) return out.set(x0 + s, Y, z0);
    s -= w;
    if (s < h) return out.set(x1, Y, z0 + s);
    s -= h;
    if (s < w) return out.set(x1 - s, Y, z1);
    s -= w;
    return out.set(x0, Y, z1 - s);
  }
  project(p) {
    // nearest arc length for a point (used to choose the flee direction)
    const cands = [
      [clamp(p.x, this.x0, this.x1) - this.x0, Math.abs(p.z - this.z0)],
      [this.w + clamp(p.z, this.z0, this.z1) - this.z0, Math.abs(p.x - this.x1)],
      [this.w + this.h + this.x1 - clamp(p.x, this.x0, this.x1), Math.abs(p.z - this.z1)],
      [2 * this.w + this.h + this.z1 - clamp(p.z, this.z0, this.z1), Math.abs(p.x - this.x0)],
    ];
    cands.sort((a, b) => a[1] - b[1]);
    return cands[0][0];
  }
}

export class PedManager {
  constructor(game) {
    this.game = game;
    this.list = [];
    const q = game.quality.label;
    this.max = q === 'Low' ? 6 : q === 'Medium' ? 12 : q === 'High' ? 18 : 26;
    this.rng = new RNG(99);
    this.loops = [];
    for (const b of game.layout.blocks) {
      if (b.kind === 'waterfront') continue;
      this.loops.push(new Loop(b.x0 + INSET, b.z0 + INSET, b.x1 - INSET, b.z1 - INSET));
    }
    const P = game.layout.promenade;
    this.loops.push(new Loop(P.x0 + 7, P.z0 + 6, P.x0 + 9.5, P.z1 - 6));
    this.timer = 0;
    this._v = new THREE.Vector3();
    this._p = new THREE.Vector3();
  }

  spawn(focus) {
    // choose a loop point 30-110 m away, preferably behind the camera
    const cam = this.game.camera;
    const fwd = new THREE.Vector3();
    cam.getWorldDirection(fwd);
    // only loops that pass within walking range of the focus
    const near = this.loops.filter((l) => {
      const dx = Math.max(l.x0 - focus.x, 0, focus.x - l.x1);
      const dz = Math.max(l.z0 - focus.z, 0, focus.z - l.z1);
      return Math.hypot(dx, dz) < 100;
    });
    if (!near.length) return;
    for (let tries = 0; tries < 12; tries++) {
      const loop = this.rng.pick(near);
      const s = this.rng.range(0, loop.len);
      const p = loop.at(s, new THREE.Vector3());
      const d = Math.hypot(p.x - focus.x, p.z - focus.z);
      if (d < 30 || d > 110) continue;
      const toP = p.clone().sub(cam.position).normalize();
      if (d < 70 && toP.dot(fwd) > 0.5 && tries < 8) continue;
      const npc = new NPC(this.game, { palette: randomPalette(), pos: p, yaw: 0 });
      npc.loop = loop;
      npc.s = s;
      npc.dir = this.rng.chance(0.5) ? 1 : -1;
      npc.walkSpeed = this.rng.range(1.15, 1.6);
      npc.panic = 0;
      npc.pause = 0;
      npc.cash = this.rng.int(5, 70);
      this.list.push(npc);
      return;
    }
  }

  /** Scare everyone near a position (gunshots, explosions, crashes). */
  scare(pos, radius, from) {
    for (const n of this.list) {
      if (n.dead) continue;
      const d = n.pos.distanceTo(pos);
      if (d > radius) continue;
      n.panic = 10 + Math.random() * 6;
      const threat = from || pos;
      const ahead = n.loop.at(n.s + n.dir * 2, this._p);
      const toward = ahead.distanceTo(threat) < n.pos.distanceTo(threat);
      if (toward) n.dir = -n.dir;
    }
  }

  update(dt, focus) {
    this.timer -= dt;
    if (this.timer <= 0) {
      this.timer = 0.5;
      for (const n of this.list.slice()) {
        const d = n.pos.distanceTo(focus);
        if (d > 140 || (n.dead && (n.deadTime > 40 || d > 90))) this.remove(n);
      }
      const alive = this.list.filter((n) => !n.dead).length;
      for (let k = 0; k < Math.min(3, this.max - alive); k++) this.spawn(focus);
    }
    const vehicles = this.game.vehicles.list;
    for (const n of this.list) {
      if (!n.dead) {
        if (n.pause > 0) {
          n.pause -= dt;
          n.speed = 0;
        } else {
          const speed = n.panic > 0 ? 5.6 : n.walkSpeed;
          n.panic = Math.max(0, n.panic - dt);
          n.s += n.dir * speed * dt;
          const p = n.loop.at(n.s, this._p);
          const ahead = n.loop.at(n.s + n.dir * 1.2, this._v);
          n.yaw = Math.atan2(ahead.x - p.x, ahead.z - p.z);
          n.setPos(p.x, p.y, p.z);
          n.speed = speed;
          if (n.panic <= 0 && this.rng.chance(dt * 0.02)) n.pause = this.rng.range(2, 6);
        }
        this.checkVehicles(n, vehicles);
        this.pushFromPlayer(n);
      }
      n.updateBody(dt);
    }
  }

  checkVehicles(n, vehicles) {
    for (const v of vehicles) {
      const sp = Math.abs(v.speed);
      if (sp < 3) continue;
      const dx = n.pos.x - v.position.x;
      const dz = n.pos.z - v.position.z;
      if (dx * dx + dz * dz > 20) continue;
      const local = n.pos.clone().sub(v.position).applyQuaternion(v.root.quaternion.clone().invert());
      if (Math.abs(local.x) < v.spec.width / 2 + 0.3 && Math.abs(local.z) < v.spec.length / 2 + 0.3 && local.y < 1.6) {
        const lv = v.phys.body.linvel();
        const dir = new THREE.Vector3(lv.x, 0, lv.z).normalize();
        n.groundY = Y;
        n.die(dir, v.driver || v, Math.min(14, sp * 0.8));
        this.game.audio.thump(80, 0.2, 0.5);
        this.game.events.emit('pedHitByCar', { npc: n, vehicle: v });
        return;
      }
      if (sp > 6 && dx * dx + dz * dz < 64) n.panic = Math.max(n.panic, 3);
    }
  }

  pushFromPlayer(n) {
    const p = this.game.player;
    if (p.state !== 'foot') return;
    const dx = n.pos.x - p.pos.x;
    const dz = n.pos.z - p.pos.z;
    const d2 = dx * dx + dz * dz;
    if (d2 < 0.45 && n.pause <= 0) n.pause = 0.6; // step aside: stop and let the player pass
  }

  remove(n) {
    const i = this.list.indexOf(n);
    if (i >= 0) this.list.splice(i, 1);
    n.dispose();
  }
}
