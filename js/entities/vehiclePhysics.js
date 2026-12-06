// Vehicle dynamics on top of Rapier's ray-cast vehicle controller:
// automatic gearbox with a torque curve, speed-sensitive steering, brakes,
// handbrake drifts, aerodynamic drag, downforce and anti-roll bars.
// Depends only on Rapier so it can be tuned headlessly in Node.

const G = 9.81;
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const lerp = (a, b, t) => a + (b - a) * t;
const smooth = (a, b, x) => {
  const t = clamp((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};
const moveToward = (v, t, d) => (Math.abs(t - v) <= d ? t : v + Math.sign(t - v) * d);

export function qrot(q, x, y, z, out = {}) {
  const ix = q.w * x + q.y * z - q.z * y;
  const iy = q.w * y + q.z * x - q.x * z;
  const iz = q.w * z + q.x * y - q.y * x;
  const iw = -q.x * x - q.y * y - q.z * z;
  out.x = ix * q.w + iw * -q.x + iy * -q.z - iz * -q.y;
  out.y = iy * q.w + iw * -q.y + iz * -q.x - ix * -q.z;
  out.z = iz * q.w + iw * -q.z + ix * -q.y - iy * -q.x;
  return out;
}

export class VehiclePhysics {
  /**
   * geo: output of getCarGeometry (spec, axles, collider dims)
   * groupsBody / groupsQuery: Rapier interaction groups
   */
  constructor(R, world, geo, pos, yaw, { groupsBody, groupsQuery } = {}) {
    this.R = R;
    this.world = world;
    this.geo = geo;
    const spec = (this.spec = geo.spec);
    const P = (this.P = spec.physics);
    this.groupsQuery = groupsQuery;
    const m = P.mass;
    const L = spec.length;
    const W = spec.width;
    const H = 1.35;
    const sag = G / (4 * P.stiffness);
    this.sag = sag;
    const q = { x: 0, y: Math.sin(yaw / 2), z: 0, w: Math.cos(yaw / 2) };
    const bd = R.RigidBodyDesc.dynamic()
      .setTranslation(pos.x, pos.y + 0.02, pos.z)
      .setRotation(q)
      .setCanSleep(true)
      .setCcdEnabled(true)
      .setLinearDamping(0.0)
      .setAngularDamping(0.35)
      .setAdditionalMassProperties(m, { x: 0, y: 0.5, z: 0.08 }, { x: (m / 12) * (H * H + L * L), y: (m / 12) * (W * W + L * L), z: (m / 12) * (W * W + H * H) * 1.15 }, { x: 0, y: 0, z: 0, w: 1 });
    this.body = world.createRigidBody(bd);
    const c = geo.collider;
    const mk = (desc) => {
      desc.setDensity(0).setFriction(0.35).setRestitution(0.05);
      if (groupsBody != null) desc.setCollisionGroups(groupsBody);
      desc.setActiveEvents(R.ActiveEvents.CONTACT_FORCE_EVENTS).setContactForceEventThreshold(m * 6);
      return world.createCollider(desc, this.body);
    };
    this.colliders = [
      mk(R.ColliderDesc.roundCuboid(c.lower.hx - 0.05, (c.lower.y1 - c.lower.y0) / 2 - 0.05, c.lower.hz - 0.05, 0.05).setTranslation(0, (c.lower.y0 + c.lower.y1) / 2, 0)),
      mk(R.ColliderDesc.roundCuboid(c.cabin.hx - 0.05, Math.max(0.05, (c.cabin.y1 - c.lower.y1) / 2 - 0.05), (c.cabin.z1 - c.cabin.z0) / 2 - 0.05, 0.05)
        .setTranslation(0, (c.lower.y1 + c.cabin.y1) / 2, (c.cabin.z0 + c.cabin.z1) / 2)),
    ];

    const ctrl = (this.ctrl = world.createVehicleController(this.body));
    ctrl.indexUpAxis = 1;
    ctrl.setIndexForwardAxis = 2;
    const r = spec.wheelR;
    const t = spec.track / 2;
    this.wheels = [
      { x: t, z: geo.axleF, front: true },
      { x: -t, z: geo.axleF, front: true },
      { x: t, z: geo.axleR, front: false },
      { x: -t, z: geo.axleR, front: false },
    ];
    this.wheels.forEach((w, i) => {
      w.connY = r + P.rest - sag;
      ctrl.addWheel({ x: w.x, y: w.connY, z: w.z }, { x: 0, y: -1, z: 0 }, { x: -1, y: 0, z: 0 }, P.rest, r);
      ctrl.setWheelSuspensionStiffness(i, P.stiffness);
      ctrl.setWheelSuspensionCompression(i, 0.9 * Math.sqrt(P.stiffness) * 0.55);
      ctrl.setWheelSuspensionRelaxation(i, 0.9 * Math.sqrt(P.stiffness) * 0.75);
      ctrl.setWheelMaxSuspensionTravel(i, P.travel);
      ctrl.setWheelMaxSuspensionForce(i, m * 60);
      ctrl.setWheelFrictionSlip(i, P.grip);
      ctrl.setWheelSideFrictionStiffness(i, 1.0);
      w.spin = 0;
      w.susp = P.rest;
      w.contact = false;
      w.slip = 0;
    });
    const share = P.drive === 'rwd' ? [0, 0, 0.5, 0.5] : P.drive === 'fwd' ? [0.5, 0.5, 0, 0] : [0.2, 0.2, 0.3, 0.3];
    this.driveShare = share;
    this.gear = 1;
    this.rpm = 900;
    this.shiftTimer = 0;
    this.steerAngle = 0;
    this.speed = 0;
    this.input = { throttle: 0, brake: 0, steer: 0, handbrake: false };
    this.engineOn = true;
    this.slip = 0;
    this.load = 0;
    this._v = {};
    this._f = {};
    this._u = {};
    this._r = {};
  }

  torqueCurve(rpm) {
    const x = rpm / this.P.redline;
    // rises to peak around 60-70 % of redline, gently falls toward the limiter
    return clamp(0.55 + 1.4 * x - 1.15 * x * x, 0.35, 1.0);
  }

  /** Call once per physics substep before world.step(). */
  step(h) {
    const P = this.P;
    const body = this.body;
    const ctrl = this.ctrl;
    const inp = this.input;
    const rot = body.rotation();
    const lv = body.linvel();
    const f = qrot(rot, 0, 0, 1, this._f);
    const up = qrot(rot, 0, 1, 0, this._u);
    const right = qrot(rot, -1, 0, 0, this._r);
    const vF = lv.x * f.x + lv.y * f.y + lv.z * f.z;
    const vR = lv.x * right.x + lv.y * right.y + lv.z * right.z;
    const vAbs = Math.hypot(lv.x, lv.y, lv.z);
    this.speed = vF;

    // steering: slower and narrower at speed, quick self-centring
    const limit = P.steer * lerp(1, 0.24, smooth(4, 45, Math.abs(vF)));
    const target = -inp.steer * limit;
    const rate = (inp.steer !== 0 ? 2.4 : 4.2) * (1 + 0.6 * smooth(20, 0, Math.abs(vF)));
    this.steerAngle = moveToward(this.steerAngle, target, rate * h);
    ctrl.setWheelSteering(0, this.steerAngle);
    ctrl.setWheelSteering(1, this.steerAngle);

    // gearbox
    const r = this.spec.wheelR;
    const nG = P.gears.length;
    if (this.gear !== -1) {
      if (inp.brake > 0.1 && inp.throttle < 0.1 && vF < 0.6) this.gear = -1;
    } else if (inp.throttle > 0.1 && vF > -0.6) this.gear = 1;
    const ratio = this.gear > 0 ? P.gears[this.gear - 1] : 3.3;
    const wheelRpm = (Math.abs(vF) / r) * (60 / (2 * Math.PI));
    const drive = this.gear > 0 ? inp.throttle : inp.brake;
    const engRpm = wheelRpm * ratio * P.final;
    const freeRev = 900 + drive * (P.redline - 900) * 0.85;
    const clutch = smooth(0.5, 4, Math.abs(vF));
    const rpmTarget = Math.max(900, lerp(freeRev, engRpm, clutch));
    this.rpm = lerp(this.rpm, rpmTarget, 1 - Math.exp(-14 * h));
    if (this.shiftTimer > 0) this.shiftTimer -= h;
    else if (this.gear > 0) {
      if (engRpm > P.redline * 0.93 && this.gear < nG && inp.throttle > 0.1) {
        this.gear++;
        this.shiftTimer = 0.28;
      } else if (engRpm < P.redline * (inp.throttle > 0.6 ? 0.55 : 0.36) && this.gear > 1) {
        this.gear--;
        this.shiftTimer = 0.18;
      }
    }
    let force = 0;
    if (this.engineOn && drive > 0.01) {
      force = (P.torque * this.torqueCurve(this.rpm) * drive * ratio * P.final * 0.86) / r;
      if (engRpm > P.redline) force *= 0.1;
      if (this.shiftTimer > 0) force *= 0.2;
      if (this.gear === -1) force = -Math.min(force, P.mass * 3.2);
    }
    this.load = drive;
    for (let i = 0; i < 4; i++) ctrl.setWheelEngineForce(i, force * this.driveShare[i]);

    // brakes (impulse per wheel per step), front-biased; handbrake locks the rear
    const brakeIn = this.gear > 0 ? inp.brake : inp.throttle * (vF < -0.3 ? 1 : 0);
    const base = brakeIn * P.brake * P.mass * 0.04 * (h * 60);
    const engineBrake = drive < 0.05 && this.gear > 0 ? P.mass * 0.0006 * (h * 60) * (this.rpm / P.redline) : 0;
    for (let i = 0; i < 4; i++) {
      const front = i < 2;
      let b = base * (front ? 1.18 : 0.82) + engineBrake * (this.driveShare[i] > 0 ? 1 : 0);
      if (!front && inp.handbrake) b = Math.max(b, P.mass * 0.02 * (h * 60));
      ctrl.setWheelBrake(i, b);
      ctrl.setWheelFrictionSlip(i, !front && inp.handbrake ? P.grip * 0.52 : P.grip);
    }

    // aerodynamics, rolling resistance and downforce
    body.resetForces(true);
    body.resetTorques(true);
    const drag = 0.5 * 1.2 * P.cdA * vAbs;
    const roll = vAbs > 0.2 ? (0.012 * P.mass * G) / vAbs : 0;
    body.addForce({ x: -lv.x * (drag + roll), y: -lv.y * (drag + roll), z: -lv.z * (drag + roll) }, true);
    const down = P.down * vF * vF;
    body.addForce({ x: -up.x * down, y: -up.y * down, z: -up.z * down }, true);

    // anti-roll bars
    for (const [a, b] of [[0, 1], [2, 3]]) {
      if (!ctrl.wheelIsInContact(a) || !ctrl.wheelIsInContact(b)) continue;
      const ca = P.rest - (ctrl.wheelSuspensionLength(a) ?? P.rest);
      const cb = P.rest - (ctrl.wheelSuspensionLength(b) ?? P.rest);
      const F = (ca - cb) * P.stiffness * P.mass * 0.55;
      const pa = ctrl.wheelHardPoint(a);
      const pb = ctrl.wheelHardPoint(b);
      body.addForceAtPoint({ x: up.x * F, y: up.y * F, z: up.z * F }, pa, true);
      body.addForceAtPoint({ x: -up.x * F, y: -up.y * F, z: -up.z * F }, pb, true);
    }

    // mild yaw stability so keyboard players can catch slides (off with handbrake)
    if (!inp.handbrake && Math.abs(vF) > 3) {
      const av = body.angvel();
      const yawRate = av.x * up.x + av.y * up.y + av.z * up.z;
      const slideAngle = Math.atan2(vR, Math.abs(vF));
      const k = P.mass * 0.9 * smooth(0.06, 0.5, Math.abs(slideAngle));
      body.addTorque({ x: -up.x * yawRate * k, y: -up.y * yawRate * k, z: -up.z * yawRate * k }, true);
    }

    ctrl.updateVehicle(h, undefined, this.groupsQuery);
  }

  /** Read back wheel state after world.step (for visuals, sound, skids). */
  readWheels(h) {
    const ctrl = this.ctrl;
    const body = this.body;
    const lv = body.linvel();
    const av = body.angvel();
    const pos = body.translation();
    const rot = body.rotation();
    const right = qrot(rot, -1, 0, 0, this._r);
    let slipMax = 0;
    this.wheels.forEach((w, i) => {
      w.contact = ctrl.wheelIsInContact(i);
      w.susp = ctrl.wheelSuspensionLength(i) ?? this.P.rest;
      w.steer = ctrl.wheelSteering(i) ?? 0;
      const rotSpeed = this.speed / this.spec.wheelR;
      const braking = this.input.handbrake && !w.front && Math.abs(this.speed) > 1;
      w.spin += (braking ? 0 : rotSpeed) * h;
      w.slip = 0;
      if (w.contact) {
        const cp = ctrl.wheelContactPoint(i);
        const rx = cp.x - pos.x;
        const ry = cp.y - pos.y;
        const rz = cp.z - pos.z;
        const vx = lv.x + av.y * rz - av.z * ry;
        const vy = lv.y + av.z * rx - av.x * rz;
        const vz = lv.z + av.x * ry - av.y * rx;
        let lat = vx * right.x + vy * right.y + vz * right.z;
        if (w.front) lat -= Math.sin(w.steer) * this.speed;
        const lock = braking || (this.input.brake > 0.8 && Math.abs(this.speed) > 8 && this.gear > 0) ? Math.abs(this.speed) * 0.5 : 0;
        const spinUp = this.load > 0.85 && this.gear === 1 && Math.abs(this.speed) < 9 && this.driveShare[i] > 0 ? 6 : 0;
        w.slip = clamp((Math.abs(lat) - 1.4) / 6 + lock / 12 + spinUp / 10, 0, 1);
        w.contactPoint = cp;
      }
      slipMax = Math.max(slipMax, w.slip);
    });
    this.slip = slipMax;
  }

  get upright() {
    const up = qrot(this.body.rotation(), 0, 1, 0, this._u);
    return up.y;
  }

  reset(yaw) {
    const p = this.body.translation();
    this.body.setTranslation({ x: p.x, y: p.y + 1.2, z: p.z }, true);
    this.body.setRotation({ x: 0, y: Math.sin(yaw / 2), z: 0, w: Math.cos(yaw / 2) }, true);
    this.body.setLinvel({ x: 0, y: 0, z: 0 }, true);
    this.body.setAngvel({ x: 0, y: 0, z: 0 }, true);
  }

  dispose() {
    this.world.removeVehicleController(this.ctrl);
    this.world.removeRigidBody(this.body);
  }
}
