// Third-person camera: over-the-shoulder on foot, chase camera in cars (auto
// re-centres behind the car), hood camera, collision with buildings, speed FOV
// and camera shake on crashes.
import * as THREE from 'three';
import { clamp, damp, dampAngle, lerp, smoothstep } from './utils.js';
import { GROUP, groups } from './shared.js';

const _f = new THREE.Vector3();
const _p = new THREE.Vector3();
const _right = new THREE.Vector3();

export class CameraRig {
  constructor(camera, game) {
    this.cam = camera;
    this.game = game;
    this.yaw = Math.PI;
    this.pitch = 0.16;
    this.zoom = 1;
    this.mode = 0; // 0 chase, 1 far chase, 2 hood
    this.idle = 10;
    this.shake = 0;
    this.pivot = new THREE.Vector3();
    this.dist = 3.6;
    this.fov = 70;
    this.colGroups = groups(GROUP.ALL, GROUP.STATIC);
    this.lookBack = false;
    this.inCar = false;
    this.aimBlend = 0;
  }

  snap(player) {
    this.yaw = player.yaw;
    this.pivot.copy(player.pos).add(new THREE.Vector3(0, 1.55, 0));
  }

  update(dt, input, player, settings) {
    const look = input.consumeLook();
    const invert = settings.get('invertY') ? -1 : 1;
    if (Math.abs(look.x) + Math.abs(look.y) > 1e-5) this.idle = 0;
    else this.idle += dt;
    this.yaw -= look.x;
    this.pitch = clamp(this.pitch + look.y * invert, -0.75, 1.2);
    if (input.wheel) this.zoom = clamp(this.zoom + input.wheel * 0.12, 0.7, 1.8);
    if (input.pressed('camera')) this.mode = (this.mode + 1) % 3;
    this.lookBack = input.lookBack;

    const driving = player.state === 'driving' || player.state === 'entering' || player.state === 'exiting';
    const v = player.vehicle;
    let targetPivot;
    let dist;
    let fovBoost = 0;
    let shoulder = 0;
    if (driving && v) {
      const spec = v.spec;
      const speed = v.speed;
      const heading = v.yaw;
      if (!this.inCar) {
        this.inCar = true;
        this.idle = 10;
      }
      if (this.idle > 1.3 && Math.abs(speed) > 1.5) {
        this.yaw = dampAngle(this.yaw, heading, 2.2 + Math.abs(speed) * 0.06, dt);
        this.pitch = damp(this.pitch, 0.17, 1.6, dt);
      }
      const lead = new THREE.Vector3(Math.sin(heading), 0, Math.cos(heading)).multiplyScalar(clamp(speed * 0.05, -0.5, 1.5));
      targetPivot = _p.copy(v.position).add(lead);
      targetPivot.y += spec.name === 'Atlas' ? 1.55 : 1.3;
      dist = (this.mode === 1 ? spec.length * 1.55 + 4.2 : spec.length * 1.12 + 2.6) * this.zoom;
      fovBoost = smoothstep(12, 60, Math.abs(speed)) * 13;
      if (this.mode === 2) {
        // hood camera
        const local = new THREE.Vector3(0, spec.name === 'Atlas' ? 1.35 : 1.12, 0.55);
        const pos = v.toWorld(local);
        const yaw = heading + (this.lookBack ? Math.PI : 0) + (this.idle < 1.3 ? this.yaw - heading : 0);
        this.cam.position.copy(pos);
        _f.set(Math.sin(yaw) * Math.cos(this.pitch * 0.3), -Math.sin(this.pitch * 0.3), Math.cos(yaw) * Math.cos(this.pitch * 0.3));
        this.cam.lookAt(pos.clone().add(_f));
        this.applyFov(dt, settings, fovBoost);
        if (this.idle > 1.3) this.yaw = heading;
        return;
      }
    } else {
      if (this.inCar) {
        this.inCar = false;
        this.idle = 0;
      }
      targetPivot = _p.copy(player.pos);
      const swim = player.state === 'swim';
      targetPivot.y += swim ? 1.1 : 1.55;
      // over-the-shoulder aim view
      const aiming = player.weapons && player.weapons.aiming;
      this.aimBlend = damp(this.aimBlend, aiming ? 1 : 0, 12, dt);
      dist = lerp((3.25 + (player.speed > 6 ? 0.5 : 0)) * this.zoom, 1.75, this.aimBlend);
      shoulder = lerp(0.38, 0.62, this.aimBlend);
      targetPivot.y -= 0.08 * this.aimBlend;
      fovBoost = -9 * this.aimBlend;
      if (player.state === 'dead') {
        dist = 5.5;
        this.yaw += dt * 0.25;
        this.pitch = damp(this.pitch, 0.6, 1.5, dt);
      }
      if (!aiming && this.idle > 2.5 && player.speed > 2) this.yaw = dampAngle(this.yaw, player.yaw, 0.8, dt);
    }

    // smooth pivot (faster vertical catch-up keeps stairs/curbs calm)
    const k = driving ? 14 : 18;
    this.pivot.x = damp(this.pivot.x, targetPivot.x, k, dt);
    this.pivot.z = damp(this.pivot.z, targetPivot.z, k, dt);
    this.pivot.y = damp(this.pivot.y, targetPivot.y, driving ? 9 : 12, dt);
    if (this.pivot.distanceTo(targetPivot) > 12) this.pivot.copy(targetPivot);

    const yaw = this.yaw + (this.lookBack ? Math.PI : 0);
    const cp = Math.cos(this.pitch);
    _f.set(Math.sin(yaw) * cp, -Math.sin(this.pitch), Math.cos(yaw) * cp);
    _right.set(-Math.cos(yaw), 0, Math.sin(yaw));
    const origin = this.pivot.clone().addScaledVector(_right, shoulder);
    // collision: pull in when something is between the pivot and the camera
    const back = _f.clone().negate();
    const hit = this.game.physics.rayDistance(origin, back, dist + 0.3, this.colGroups);
    const allowed = Math.max(0.6, hit - 0.3);
    this.dist = allowed < this.dist ? allowed : damp(this.dist, Math.min(dist, allowed), 3, dt);
    const pos = origin.clone().addScaledVector(back, this.dist);
    // stay above the water surface and the ground
    const water = this.game.water;
    pos.y = Math.max(pos.y, water.level + 0.4, this.pivot.y - 1.3);
    if (this.shake > 0) {
      const s = this.shake;
      pos.x += (Math.random() - 0.5) * s * 0.3;
      pos.y += (Math.random() - 0.5) * s * 0.3;
      pos.z += (Math.random() - 0.5) * s * 0.3;
      this.shake = Math.max(0, this.shake - dt * 2.5);
    }
    this.cam.position.copy(pos);
    this.cam.lookAt(origin.x + _f.x * 10, origin.y + _f.y * 10, origin.z + _f.z * 10);
    this.applyFov(dt, settings, fovBoost);
  }

  applyFov(dt, settings, boost) {
    const target = settings.get('fov') + boost;
    this.fov = damp(this.fov, target, 3, dt);
    if (Math.abs(this.cam.fov - this.fov) > 0.01) {
      this.cam.fov = this.fov;
      this.cam.updateProjectionMatrix();
    }
  }

  addShake(amount) {
    this.shake = Math.min(1.2, this.shake + amount);
  }
}
