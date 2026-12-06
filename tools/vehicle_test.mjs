import RAPIER from '@dimforge/rapier3d-compat';
import { getCarGeometry } from '/home/claude/solmar/js/entities/carModels.js';
import { VehiclePhysics, qrot } from '/home/claude/solmar/js/entities/vehiclePhysics.js';
await RAPIER.init();
const H = 1/60;
function makeWorld() {
  const world = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
  world.timestep = H;
  world.createCollider(RAPIER.ColliderDesc.cuboid(5000, 1, 5000).setTranslation(0, -1, 0).setFriction(0.9));
  return world;
}
function run(id) {
  const world = makeWorld();
  const geo = getCarGeometry(id);
  const v = new VehiclePhysics(RAPIER, world, geo, { x: 0, y: 0, z: 0 }, 0);
  const step = (n, inp) => { for (let i = 0; i < n; i++) { Object.assign(v.input, inp); v.step(H); world.step(); v.readWheels(H); } };
  step(120, { throttle: 0, brake: 0, steer: 0, handbrake: false });
  const p0 = v.body.translation();
  const out = { id, settleY: p0.y.toFixed(3), susp: v.wheels.map(w => w.susp.toFixed(3)).join(','), sag: v.sag.toFixed(3) };
  // acceleration
  let t = 0, t100 = null, maxV = 0;
  while (t < 45) { step(1, { throttle: 1, brake: 0, steer: 0 }); t += H; if (t100 === null && v.speed > 27.78) t100 = t; maxV = Math.max(maxV, v.speed); if (Math.abs(t - 10) < H/2) out.v10 = (v.speed*3.6).toFixed(0); }
  out.t0_100 = t100 && t100.toFixed(2); out.top = (maxV*3.6).toFixed(0); out.gear = v.gear;
  const pz = v.body.translation().z; out.drift_x = v.body.translation().x.toFixed(2);
  // braking from current speed down to 100 km/h first
  while (v.speed > 27.78) step(1, { throttle: 0, brake: 1, steer: 0 });
  const zb = v.body.translation().z; let tb = 0;
  while (v.speed > 0.3 && tb < 20) { step(1, { throttle: 0, brake: 1, steer: 0 }); tb += H; }
  out.brake100 = (v.body.translation().z - zb).toFixed(1) + 'm';
  // steering sign + lateral g at 15 m/s
  v.gear = 1;
  while (v.speed < 15) step(1, { throttle: 0.6, brake: 0, steer: 0 });
  const r0 = v.body.rotation(); const f0 = qrot(r0, 0, 0, 1);
  step(60, { throttle: 0.35, brake: 0, steer: 1 });
  const f1 = qrot(v.body.rotation(), 0, 0, 1);
  out.steerRightGoesTo = f1.x < f0.x ? '-x (right)' : '+x (left)';
  // lateral accel: v^2/R from yaw rate
  const av = v.body.angvel(); out.latG = ((Math.abs(av.y) * Math.abs(v.speed)) / 9.81).toFixed(2); out.speedTurn = (v.speed*3.6).toFixed(0);
  out.upright = v.upright.toFixed(2);
  // high speed lane change stability
  while (v.speed < 33) step(1, { throttle: 1, brake: 0, steer: 0 });
  step(30, { throttle: 0.5, steer: 1 }); step(30, { throttle: 0.5, steer: -1 }); step(60, { throttle: 0.5, steer: 0 });
  out.afterSlalomUp = v.upright.toFixed(2); out.afterSlalomV = (v.speed*3.6).toFixed(0);
  // handbrake turn at 50 km/h
  while (v.speed < 14) step(1, { throttle: 1 });
  const yawA = Math.atan2(qrot(v.body.rotation(),0,0,1).x, qrot(v.body.rotation(),0,0,1).z);
  step(50, { throttle: 0, steer: 1, handbrake: true });
  const fq = qrot(v.body.rotation(),0,0,1); const yawB = Math.atan2(fq.x, fq.z);
  out.hbYaw = ((yawB - yawA) * 180 / Math.PI).toFixed(0) + 'deg'; out.hbUp = v.upright.toFixed(2);
  return out;
}
for (const id of ['coupe', 'sedan', 'suv', 'compact']) console.log(JSON.stringify(run(id)));
