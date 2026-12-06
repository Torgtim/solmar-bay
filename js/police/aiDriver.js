// Road-following AI for police cars: A* over the street grid, pure-pursuit
// steering, speed control for corners, direct pursuit when the target is in
// sight, and stuck recovery.
import * as THREE from 'three';
import { clamp, lerp } from '../utils.js';
import { qrot } from '../entities/vehiclePhysics.js';

export class RoadGraph {
  constructor(layout) {
    this.layout = layout;
    this.ns = layout.nsRoads;
    this.ew = layout.ewRoads;
    this.nodes = [];
    for (let i = 0; i < this.ns.length; i++) {
      for (let j = 0; j < this.ew.length; j++) this.nodes.push({ i, j, x: this.ns[i].x, z: this.ew[j].z });
    }
  }
  node(i, j) {
    return this.nodes[i * this.ew.length + j];
  }
  nearest(x, z) {
    let best = null;
    let bd = Infinity;
    for (const n of this.nodes) {
      const d = (n.x - x) ** 2 + (n.z - z) ** 2;
      if (d < bd) {
        bd = d;
        best = n;
      }
    }
    return best;
  }
  neighbours(n) {
    const out = [];
    for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const i = n.i + di;
      const j = n.j + dj;
      if (i >= 0 && i < this.ns.length && j >= 0 && j < this.ew.length) out.push(this.node(i, j));
    }
    return out;
  }
  path(a, b) {
    const key = (n) => n.i * 100 + n.j;
    const open = [a];
    const g = new Map([[key(a), 0]]);
    const from = new Map();
    const h = (n) => Math.abs(n.x - b.x) + Math.abs(n.z - b.z);
    while (open.length) {
      open.sort((p, q) => g.get(key(p)) + h(p) - (g.get(key(q)) + h(q)));
      const cur = open.shift();
      if (cur === b) break;
      for (const nb of this.neighbours(cur)) {
        const cost = g.get(key(cur)) + Math.abs(nb.x - cur.x) + Math.abs(nb.z - cur.z);
        if (cost < (g.get(key(nb)) ?? Infinity)) {
          g.set(key(nb), cost);
          from.set(key(nb), cur);
          if (!open.includes(nb)) open.push(nb);
        }
      }
    }
    const out = [b];
    let c = b;
    while (from.has(key(c))) {
      c = from.get(key(c));
      out.unshift(c);
    }
    return out;
  }
  /** A random point on a road, as {x, z, yaw}. */
  randomRoadPoint(rng) {
    const n = rng.pick(this.nodes);
    const nbs = this.neighbours(n);
    const m = rng.pick(nbs);
    const t = rng.range(0.3, 0.7);
    const x = lerp(n.x, m.x, t);
    const z = lerp(n.z, m.z, t);
    const yaw = Math.atan2(m.x - n.x, m.z - n.z);
    // keep right
    const rx = -Math.cos(yaw);
    const rz = Math.sin(yaw);
    return { x: x + rx * 2, z: z + rz * 2, yaw, next: m };
  }
}

const _l = {};
export class AIDriver {
  constructor(game, vehicle, graph) {
    this.game = game;
    this.v = vehicle;
    this.graph = graph;
    this.path = [];
    this.repath = 0;
    this.stuck = 0;
    this.reverse = 0;
    this.direct = false;
  }

  update(dt, target, { aggressive = false, stopDist = 9, maxSpeed = 24 } = {}) {
    const v = this.v;
    const pos = v.position;
    const layout = this.game.layout;
    this.repath -= dt;
    const dist = Math.hypot(target.x - pos.x, target.z - pos.z);
    // direct chase when close and visible
    this.losTimer = (this.losTimer || 0) - dt;
    if (this.losTimer <= 0) {
      this.losTimer = 0.3;
      const o = { x: pos.x, y: pos.y + 1.2, z: pos.z };
      const d = { x: target.x - pos.x, y: target.y + 1 - o.y, z: target.z - pos.z };
      const len = Math.hypot(d.x, d.y, d.z) || 1;
      d.x /= len; d.y /= len; d.z /= len;
      this.los = this.game.physics.rayDistance(o, d, len) >= len - 0.5;
    }
    const offIsland = target.x < layout.island.x0 - 4;
    this.direct = (dist < 55 && this.los) || (offIsland && pos.x < layout.island.x0 + 10);
    let aim;
    let cornerSlow = 1;
    if (this.direct) {
      aim = target;
    } else {
      if (this.repath <= 0 || !this.path.length) {
        this.repath = 1.2;
        const goal = offIsland ? this.graph.node(0, 3) : this.graph.nearest(target.x, target.z);
        const start = this.pickStart(goal);
        this.path = this.graph.path(start, goal).map((n) => ({ x: n.x, z: n.z }));
        if (!offIsland) this.path.push({ x: target.x, z: target.z, final: true });
        else this.path.push({ x: target.x, z: target.z, final: true });
      }
      // drop reached waypoints
      while (this.path.length > 1 && Math.hypot(this.path[0].x - pos.x, this.path[0].z - pos.z) < 9) this.path.shift();
      const wp = this.path[0];
      const nx = this.path[1];
      aim = this.laneOffset(wp, nx);
      if (nx) {
        const a1 = Math.atan2(wp.x - pos.x, wp.z - pos.z);
        const a2 = Math.atan2(nx.x - wp.x, nx.z - wp.z);
        const turn = Math.abs(Math.atan2(Math.sin(a2 - a1), Math.cos(a2 - a1)));
        const dw = Math.hypot(wp.x - pos.x, wp.z - pos.z);
        cornerSlow = lerp(1, lerp(1, 0.32, clamp(turn / 1.6, 0, 1)), clamp(1 - (dw - 8) / 30, 0, 1));
      }
    }
    // steering (car frame: +x is left)
    const rot = v.phys.body.rotation();
    const inv = { x: -rot.x, y: -rot.y, z: -rot.z, w: rot.w };
    const local = qrot(inv, aim.x - pos.x, 0, aim.z - pos.z, _l);
    const ang = Math.atan2(local.x, local.z);
    let steer = clamp(-ang * 2.2, -1, 1);
    let desired = maxSpeed * cornerSlow;
    if (this.direct && !aggressive) desired = Math.min(desired, Math.max(0, (dist - stopDist) * 0.7));
    if (Math.abs(ang) > 1.2) desired = Math.min(desired, 7);
    const speed = v.speed;
    let throttle = clamp((desired - speed) * 0.35, 0, 1);
    let brake = clamp((speed - desired) * 0.25, 0, 1);
    if (desired < 0.5 && Math.abs(speed) < 1) {
      throttle = 0;
      brake = 1;
    }
    // stuck recovery: back up with opposite lock
    if (this.reverse > 0) {
      this.reverse -= dt;
      v.setInput({ throttle: 0, brake: 1, steer: -steer, handbrake: false });
      return dist;
    }
    if (throttle > 0.4 && Math.abs(speed) < 1.2) this.stuck += dt;
    else this.stuck = Math.max(0, this.stuck - dt * 2);
    // progress check: wheels may spin against a kerb or wall at "speed"
    this.progT = (this.progT || 0) + dt;
    if (!this.progPos) this.progPos = { x: pos.x, z: pos.z };
    if (this.progT > 2.5) {
      const moved = Math.hypot(pos.x - this.progPos.x, pos.z - this.progPos.z);
      if (moved < 2.5 && desired > 3) {
        this.stuck = 2;
        this.noProgress = (this.noProgress || 0) + this.progT;
      } else this.noProgress = 0;
      this.progT = 0;
      this.progPos = { x: pos.x, z: pos.z };
    }
    if (this.stuck > 1.6) {
      this.stuck = 0;
      this.reverse = 1.4;
      this.repath = 0;
    }
    v.setInput({ throttle, brake, steer, handbrake: Math.abs(ang) > 1.4 && speed > 12 });
    return dist;
  }

  pickStart(goal) {
    // nearest node that is roughly ahead of the car
    const v = this.v;
    const f = qrot(v.phys.body.rotation(), 0, 0, 1, {});
    let best = null;
    let bs = Infinity;
    for (const n of this.graph.nodes) {
      const dx = n.x - v.position.x;
      const dz = n.z - v.position.z;
      const d = Math.hypot(dx, dz);
      const ahead = (dx * f.x + dz * f.z) / Math.max(d, 1);
      // nodes behind the car cost a U-turn; include the remaining trip to the goal
      const rest = goal ? Math.abs(goal.x - n.x) + Math.abs(goal.z - n.z) : 0;
      const score = d * (ahead > 0.2 ? 1 : 2.5) + (ahead < -0.3 ? 25 : 0) + rest;
      if (score < bs) {
        bs = score;
        best = n;
      }
    }
    return best;
  }

  laneOffset(wp, next) {
    const v = this.v.position;
    const a = next ? Math.atan2(next.x - wp.x, next.z - wp.z) : Math.atan2(wp.x - v.x, wp.z - v.z);
    // right-hand lane: right of travel direction is (-cos(a), sin(a)) in this frame
    const rx = -Math.cos(a);
    const rz = Math.sin(a);
    return { x: wp.x + rx * 1.8, z: wp.z + rz * 1.8 };
  }
}

export { THREE };
