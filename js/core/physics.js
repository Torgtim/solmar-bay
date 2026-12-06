// Rapier world wrapper: fixed-step simulation, collision events and queries.
import RAPIER from '../../lib/rapier.mjs';
import { GROUP, groups } from '../shared.js';

export class Physics {
  static async create() {
    await RAPIER.init();
    return new Physics();
  }

  constructor() {
    this.R = RAPIER;
    this.world = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
    this.h = 1 / 60;
    this.world.timestep = this.h;
    this.events = new RAPIER.EventQueue(true);
    this.acc = 0;
    this.alpha = 0;
    this.owners = new Map(); // collider handle -> object with impact(force)
    this.targets = new Map(); // collider handle -> object with onShot(damage, point, dir, shooter)
    this.staticGroups = groups(GROUP.ALL, GROUP.STATIC);
    this._ray = new RAPIER.Ray({ x: 0, y: 0, z: 0 }, { x: 0, y: -1, z: 0 });
    this._ball = new RAPIER.Ball(0.3);
  }

  /**
   * Advances the simulation in fixed steps. `pre(h)` runs before every step
   * (vehicle forces), `post(h)` after it (read back transforms).
   */
  step(dt, pre, post) {
    this.acc += Math.min(dt, 0.1);
    let n = 0;
    while (this.acc >= this.h && n < 4) {
      pre && pre(this.h);
      this.world.step(this.events);
      post && post(this.h);
      this.drainEvents();
      this.acc -= this.h;
      n++;
    }
    if (n === 4) this.acc = 0;
    this.alpha = this.acc / this.h;
  }

  drainEvents() {
    this.events.drainContactForceEvents((e) => {
      const f = e.totalForceMagnitude();
      const a = this.owners.get(e.collider1());
      const b = this.owners.get(e.collider2());
      if (a) a.impact(f);
      if (b && b !== a) b.impact(f);
    });
  }

  /** Height of the first static surface below (x, y, z), or null. */
  castDown(x, y, z, maxDist = 60) {
    this._ray.origin = { x, y, z };
    this._ray.dir = { x: 0, y: -1, z: 0 };
    const hit = this.world.castRay(this._ray, maxDist, true, undefined, this.staticGroups);
    return hit ? y - hit.timeOfImpact : null;
  }

  /** Distance along a ray to static geometry, or maxDist if nothing is hit. */
  rayDistance(origin, dir, maxDist, groupsMask = this.staticGroups) {
    this._ray.origin = origin;
    this._ray.dir = dir;
    const hit = this.world.castRay(this._ray, maxDist, true, undefined, groupsMask);
    return hit ? hit.timeOfImpact : maxDist;
  }

  /** True if a small sphere at (x, y, z) overlaps static geometry or cars. */
  blocked(x, y, z, r = 0.3) {
    this._ball.radius = r;
    const c = this.world.intersectionWithShape({ x, y, z }, { x: 0, y: 0, z: 0, w: 1 }, this._ball, undefined, groups(GROUP.ALL, GROUP.STATIC | GROUP.VEHICLE));
    return !!c;
  }
}
