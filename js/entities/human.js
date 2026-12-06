// Skinned human built from the generated body mesh, with a fully procedural
// animation system: a gait generator (walk / run / sprint with foot roll),
// two-bone IK for legs and arms, air and swim poses, and a seated driving pose
// with hands on the wheel.
import * as THREE from 'three';
import { clamp, lerp, smoothstep, damp } from '../utils.js';

const _v1 = new THREE.Vector3();
const _v2 = new THREE.Vector3();
const _v3 = new THREE.Vector3();
const _q1 = new THREE.Quaternion();
const _q2 = new THREE.Quaternion();
const _m = new THREE.Matrix4();
const _e = new THREE.Euler();
const X = new THREE.Vector3(1, 0, 0);

export const PALETTES = {
  hero: { skin: 0xc58c66, shirt: 0xe9e4d8, pants: 0x30425e, shoes: 0x2a2a2e, sole: 0xf2f2f0, hair: 0x2b1d14, belt: 0x3b2a1e, lips: 0xa0645a },
};

export class HumanFactory {
  static async load(base = 'assets/models/') {
    const meta = await (await fetch(base + 'human.json')).json();
    const f = new HumanFactory(meta);
    for (const [name, lod] of Object.entries(meta.lods)) {
      const buf = await (await fetch(base + lod.file)).arrayBuffer();
      f.geometries[name] = f.buildGeometry(buf, lod);
    }
    return f;
  }

  constructor(meta) {
    this.meta = meta;
    this.geometries = {};
  }

  buildGeometry(buf, lod) {
    const o = lod.offsets;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(buf, o.position[0], o.position[1] / 4), 3));
    g.setAttribute('part', new THREE.BufferAttribute(new Uint8Array(buf, o.part[0], o.part[1]), 1));
    g.setAttribute('skinIndex', new THREE.BufferAttribute(new Uint8Array(buf, o.skinIndex[0], o.skinIndex[1]), 4));
    g.setAttribute('skinWeight', new THREE.BufferAttribute(new Uint8Array(buf, o.skinWeight[0], o.skinWeight[1]), 4, true));
    const idx = lod.indexType === 'uint16' ? new Uint16Array(buf, o.index[0], o.index[1] / 2) : new Uint32Array(buf, o.index[0], o.index[1] / 4);
    g.setIndex(new THREE.BufferAttribute(idx, 1));
    g.computeVertexNormals();
    g.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 0.9, 0), 1.6);
    return g;
  }

  makeMaterial(palette) {
    const names = this.meta.parts;
    const pal = names.map((n) => new THREE.Color(palette[n] ?? 0xffffff));
    const rough = names.map((n) => ({ skin: 0.55, shirt: 0.85, pants: 0.8, shoes: 0.45, sole: 0.7, hair: 0.6, belt: 0.4, lips: 0.45 }[n] ?? 0.7));
    const mat = new THREE.MeshStandardMaterial({ roughness: 0.7, metalness: 0 });
    mat.onBeforeCompile = (sh) => {
      sh.uniforms.uPal = { value: pal };
      sh.uniforms.uRgh = { value: rough };
      sh.vertexShader = sh.vertexShader
        .replace('void main() {', `attribute float part; uniform vec3 uPal[${pal.length}]; uniform float uRgh[${pal.length}]; varying vec3 vPal; varying float vRgh;\nvoid main() {`)
        .replace('#include <begin_vertex>', '#include <begin_vertex>\nint pi = int(part + 0.5); vPal = uPal[pi]; vRgh = uRgh[pi];');
      sh.fragmentShader = sh.fragmentShader
        .replace('void main() {', 'varying vec3 vPal; varying float vRgh;\nvoid main() {')
        .replace('#include <color_fragment>', '#include <color_fragment>\ndiffuseColor.rgb *= vPal;')
        .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = vRgh;');
    };
    mat.customProgramCacheKey = () => 'sb-human';
    mat.userData.palette = pal;
    return mat;
  }

  create(palette = PALETTES.hero, lod = 'human_lod0') {
    return new Human(this, palette, lod);
  }
}

// ---------------------------------------------------------------- helpers
function basisQuat(dir, ref, out) {
  const y = _v1.copy(dir).normalize();
  const z = _v2.copy(ref).addScaledVector(y, -ref.dot(y));
  if (z.lengthSq() < 1e-8) z.set(0, 0, 1).addScaledVector(y, -y.z);
  z.normalize();
  const x = _v3.crossVectors(y, z);
  _m.makeBasis(x, y, z);
  return out.setFromRotationMatrix(_m);
}

/** Two-bone IK: returns the middle joint position. */
function solveTwoBone(root, target, pole, lenA, lenB, outMid, outEnd) {
  const d = _v1.subVectors(target, root);
  let dist = d.length();
  const maxReach = lenA + lenB - 1e-4;
  const dir = d.multiplyScalar(1 / Math.max(dist, 1e-6));
  dist = clamp(dist, Math.abs(lenA - lenB) + 1e-3, maxReach);
  const cosA = clamp((lenA * lenA + dist * dist - lenB * lenB) / (2 * lenA * dist), -1, 1);
  const sinA = Math.sqrt(1 - cosA * cosA);
  const p = _v2.copy(pole).addScaledVector(dir, -pole.dot(dir));
  if (p.lengthSq() < 1e-8) p.set(0, 0, 1);
  p.normalize();
  outMid.copy(root).addScaledVector(dir, cosA * lenA).addScaledVector(p, sinA * lenA);
  outEnd.copy(root).addScaledVector(dir, dist);
}

// ---------------------------------------------------------------- human
export class Human {
  constructor(factory, palette, lod) {
    this.factory = factory;
    const meta = factory.meta;
    this.material = factory.makeMaterial(palette);
    this.bones = {};
    const list = [];
    const heads = {};
    for (const b of meta.bones) {
      const bone = new THREE.Bone();
      bone.name = b.name;
      this.bones[b.name] = bone;
      heads[b.name] = new THREE.Vector3().fromArray(b.head);
      list.push(bone);
    }
    this.rest = {};
    for (const b of meta.bones) {
      const bone = this.bones[b.name];
      const head = heads[b.name];
      const tail = new THREE.Vector3().fromArray(b.tail);
      const dir = tail.clone().sub(head).normalize();
      const ref = Math.abs(dir.z) > 0.7 ? new THREE.Vector3(0, 1, 0) : new THREE.Vector3(0, 0, 1);
      this.rest[b.name] = { head, tail, dir, ref, len: tail.distanceTo(head), restQ: new THREE.Quaternion() };
      basisQuat(dir, ref, this.rest[b.name].restQ);
      this.rest[b.name].restQinv = this.rest[b.name].restQ.clone().invert();
      if (b.parent) {
        bone.position.copy(head).sub(heads[b.parent]);
        this.bones[b.parent].add(bone);
      } else bone.position.copy(head);
    }
    this.mesh = new THREE.SkinnedMesh(factory.geometries[lod], this.material);
    this.mesh.add(this.bones.hips);
    this.mesh.castShadow = true;
    this.mesh.receiveShadow = true;
    this.mesh.updateMatrixWorld(true);
    this.mesh.bind(new THREE.Skeleton(list));
    this.mesh.frustumCulled = false;

    // eyes: small glossy spheres with a dark iris
    const eyeGeo = new THREE.SphereGeometry(0.0115, 12, 8);
    const ec = new Float32Array(eyeGeo.attributes.position.count * 3);
    const n = eyeGeo.attributes.normal;
    for (let i = 0; i < n.count; i++) {
      const z = n.getZ(i);
      ec.set(z > 0.93 ? [0.01, 0.008, 0.006] : z > 0.8 ? [0.12, 0.07, 0.035] : [0.62, 0.58, 0.54], i * 3);
    }
    eyeGeo.setAttribute('color', new THREE.BufferAttribute(ec, 3));
    const eyeMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.15 });
    for (const e of meta.eyes) {
      const eye = new THREE.Mesh(eyeGeo, eyeMat);
      eye.position.set(e[0], e[1], e[2] - 0.004).sub(heads.head);
      this.bones.head.add(eye);
    }

    this.root = new THREE.Group();
    this.root.add(this.mesh);

    // derived measures
    const r = this.rest;
    this.thighLen = r.L_thigh.len;
    this.shinLen = r.L_shin.len;
    this.upperLen = r.L_upperarm.len;
    this.foreLen = r.L_forearm.len;
    this.ankleY = r.L_foot.head.y;
    this.ballOff = r.L_foot.tail.clone().sub(r.L_foot.head);
    this.heelOff = new THREE.Vector3(0, -0.07, -0.065);

    this.phase = 0;
    this.w = { loco: 0, air: 0, drive: 0, swim: 0, aim: 0, carry: 0 };
    this.aimPitch = 0;
    this.hold = null; // null | 'pistol' | 'rifle'
    this.deadT = 0;
    this.dead = false;
    this.speedS = 0;
    this.lean = 0;
    this.bank = 0;
    this.lookYaw = 0;
    this.breath = 0;
    this.steer = 0;
    this.knock = 0;
    this._pose = this.blankPose();
    this._tmp = [this.blankPose(), this.blankPose(), this.blankPose(), this.blankPose()];
    this.wheel = { center: new THREE.Vector3(0, 0.36, 0.44), radius: 0.19, tilt: 0.42 };
    this.footstep = null; // callback(side, speed)
    this._lastContact = [true, true];
  }

  blankPose() {
    return {
      pelvis: new THREE.Vector3(), pRot: new THREE.Vector3(), spine: new THREE.Vector3(), chest: new THREE.Vector3(),
      neck: new THREE.Vector3(), head: new THREE.Vector3(),
      footL: new THREE.Vector4(), footR: new THREE.Vector4(), poleL: new THREE.Vector3(), poleR: new THREE.Vector3(),
      armL: new THREE.Vector3(), armR: new THREE.Vector3(), // abduction, swing, elbow bend
      handIK: 0,
    };
  }

  setPalette(palette) {
    const pal = this.material.userData.palette;
    this.factory.meta.parts.forEach((p, i) => pal[i].set(palette[p] ?? 0xffffff));
  }

  /**
   * p: { mode: 'foot'|'drive'|'swim', speed, grounded, vy, turn, accel, look, steer }
   */
  update(dt, p) {
    dt = Math.min(dt, 0.05);
    // death: fall over backwards and stay down
    this.dead = !!p.dead;
    this.deadT = this.dead ? Math.min(1, this.deadT + dt / 0.55) : 0;
    const fall = this.deadT * this.deadT;
    this.mesh.rotation.x = -Math.PI / 2 * fall;
    this.mesh.position.y = 0.13 * fall;
    if (this.dead && this.deadT >= 1 && this._settled) return;
    this._settled = this.dead && this.deadT >= 1;
    this.hold = p.hold || null;
    const aiming = p.aim && this.hold && !this.dead ? 1 : 0;
    const carry = !aiming && this.hold === 'rifle' && p.mode === 'foot' && !this.dead ? 1 : 0;
    this.w.aim = damp(this.w.aim, aiming, 16, dt);
    this.w.carry = damp(this.w.carry, carry, 10, dt);
    this.aimPitch = damp(this.aimPitch, aiming ? clamp(p.aimPitch || 0, -1.1, 1.1) : -0.75, 18, dt);
    const air = p.mode === 'foot' && !p.grounded ? 1 : 0;
    this.w.drive = damp(this.w.drive, p.mode === 'drive' ? 1 : 0, 14, dt);
    this.w.swim = damp(this.w.swim, p.mode === 'swim' ? 1 : 0, 6, dt);
    this.w.air = damp(this.w.air, air, air ? 9 : 14, dt);
    this.speedS = damp(this.speedS, p.speed || 0, 10, dt);
    this.lookYaw = damp(this.lookYaw, clamp(p.look || 0, -1.1, 1.1), 5, dt);
    this.steer = damp(this.steer, p.steer || 0, 12, dt);
    this.breath += dt;
    const v = this.speedS;
    const runT = smoothstep(2.2, 4.4, v);
    const sprintT = smoothstep(5.4, 7.2, v);
    const cadence = lerp(lerp(1.05 + 0.5 * v, 2.55 + 0.08 * v, runT), 2.95 + 0.06 * v, sprintT);
    const hz = cadence / 2;
    const moving = v > 0.08;
    if (moving || this.w.swim > 0.5) this.phase = (this.phase + hz * dt) % 1;
    const moveW = smoothstep(0.05, 0.7, v);
    this.lean = damp(this.lean, clamp((p.accel || 0) * 0.025, -0.12, 0.15), 6, dt);
    this.bank = damp(this.bank, p.mode === 'foot' ? clamp((p.turn || 0) * v * 0.035, -0.22, 0.22) : 0, 6, dt);

    const out = this._pose;
    const [loco, airP, drive, swim] = this._tmp;
    this.locomotionPose(loco, v, runT, sprintT, hz, moveW);
    this.airPose(airP, p.vy || 0);
    this.drivePose(drive);
    this.swimPose(swim);
    // blend: locomotion -> air -> swim -> drive
    this.copyPose(out, loco);
    this.lerpPose(out, airP, this.w.air);
    this.lerpPose(out, swim, this.w.swim);
    this.lerpPose(out, drive, this.w.drive);
    if (this.dead) this.deadPose(out);
    out.handIK = this.w.drive > 0.5 ? 1 : 0;
    this.solve(out);
    this.mesh.rotation.z = -this.bank;

    // footstep events (contact transitions) for audio
    if (this.footstep && p.mode === 'foot' && p.grounded && moving) {
      const stance = lerp(0.62, 0.36, runT);
      [0, 0.5].forEach((off, i) => {
        const ph = (this.phase + off) % 1;
        const contact = ph < stance;
        if (contact && !this._lastContact[i]) this.footstep(i, v);
        this._lastContact[i] = contact;
      });
    }
  }

  locomotionPose(o, v, runT, sprintT, hz, moveW) {
    const ph = this.phase;
    const stance = lerp(0.62, 0.36, runT) - 0.03 * sprintT;
    const half = (v * stance) / Math.max(hz, 0.1) / 2;
    const lift = lerp(0.11, 0.26, runT) + 0.08 * sprintT;
    const width = lerp(0.1, 0.075, runT);
    const idleSway = Math.sin(this.breath * 0.7) * 0.012;
    for (const side of [0, 1]) {
      const f = side === 0 ? o.footL : o.footR;
      const s = side === 0 ? 1 : -1;
      const q = (ph + side * 0.5) % 1;
      let z, y, pitch;
      if (q < stance) {
        const t = q / stance;
        z = half - 2 * half * t;
        y = 0;
        pitch = (t < 0.15 ? -0.28 * (1 - t / 0.15) * (1 - runT) : 0) + (t > 0.62 ? ((t - 0.62) / 0.38) * lerp(0.55, 0.85, runT) : 0);
      } else {
        const t = (q - stance) / (1 - stance);
        const sm = t * t * (3 - 2 * t);
        z = -half + 2 * half * sm + Math.sin(t * Math.PI) * half * 0.12 * runT;
        y = lift * Math.pow(Math.sin(Math.PI * t), 1.3) + 0.16 * runT * Math.pow(Math.sin(Math.PI * Math.min(1, t * 1.6)), 2) * (1 - t);
        pitch = Math.pow(1 - t, 2) * lerp(0.6, 0.9, runT) - smoothstep(0.65, 1, t) * 0.22 * (1 - runT);
      }
      const idleX = s * 0.105 + idleSway * 0.3;
      const idleZ = s * 0.015;
      f.set(lerp(idleX, s * width, moveW), y * moveW, lerp(idleZ, z, moveW), pitch * moveW);
      (side === 0 ? o.poleL : o.poleR).set(s * 0.12, 0, 1);
    }
    const bobWalk = -0.02 * Math.cos(4 * Math.PI * ph);
    const bobRun = -0.035 * Math.cos(4 * Math.PI * (ph - stance / 2));
    const bob = lerp(bobWalk, bobRun, runT) * moveW;
    const crouch = (lerp(0.012, 0.055, runT) + 0.02 * sprintT) * moveW;
    const breathe = Math.sin(this.breath * 1.6) * 0.004 * (1 - moveW);
    o.pelvis.set(Math.sin(2 * Math.PI * ph) * 0.022 * (1 - runT) * moveW + idleSway * (1 - moveW), 0.98 - crouch + bob + breathe, 0);
    const yawA = lerp(0.11, 0.2, runT) * moveW;
    const leanF = (lerp(0.03, 0.16, runT) + 0.08 * sprintT) * moveW + this.lean;
    o.pRot.set(leanF * 0.5, -yawA * Math.cos(2 * Math.PI * ph), 0.045 * Math.sin(2 * Math.PI * ph) * (1 - runT) * moveW);
    o.spine.set(leanF * 0.3, yawA * 0.6 * Math.cos(2 * Math.PI * ph), 0);
    o.chest.set(leanF * 0.2 + Math.sin(this.breath * 1.6) * 0.012 * (1 - moveW), yawA * 0.75 * Math.cos(2 * Math.PI * ph) + this.lookYaw * 0.2, 0);
    o.neck.set(-leanF * 0.35, this.lookYaw * 0.3, 0);
    o.head.set(-leanF * 0.3, this.lookYaw * 0.5, 0);
    const armA = lerp(0.32, 0.8, runT) + 0.2 * sprintT;
    const swingL = -armA * Math.cos(2 * Math.PI * ph) * moveW;
    const swingR = armA * Math.cos(2 * Math.PI * ph) * moveW;
    const bend = lerp(0.22, 1.45, runT) * moveW + 0.12 + (1 - moveW) * 0.05;
    const abd = lerp(0.1, 0.16, runT) + 0.02;
    o.armL.set(abd, swingL + 0.04, bend + Math.max(0, swingL) * 0.35);
    o.armR.set(abd, swingR + 0.04, bend + Math.max(0, swingR) * 0.35);
  }

  airPose(o, vy) {
    const fall = smoothstep(-3, -9, vy);
    o.pelvis.set(0, 0.98, 0);
    o.pRot.set(0.08, 0, 0);
    o.spine.set(0.04, 0, 0);
    o.chest.set(0.02, 0, 0);
    o.neck.set(-0.05, 0, 0);
    o.head.set(-0.05, 0, 0);
    o.footL.set(0.11, 0.34 - fall * 0.2, 0.2, 0.3);
    o.footR.set(-0.11, 0.16, -0.22, 0.5);
    o.poleL.set(0.1, 0, 1);
    o.poleR.set(-0.1, 0, 1);
    const flail = Math.sin(this.breath * 9) * 0.25 * fall;
    o.armL.set(0.55 + fall * 0.6 + flail, 0.25, 0.5);
    o.armR.set(0.55 + fall * 0.6 - flail, -0.15, 0.5);
  }

  swimPose(o) {
    const t = this.breath;
    o.pelvis.set(0, 0.98, 0);
    o.pRot.set(0.15, 0, 0);
    o.spine.set(0.05, 0, 0);
    o.chest.set(0.0, 0, 0);
    o.neck.set(-0.12, 0, 0);
    o.head.set(-0.1, 0, 0);
    const k = Math.sin(t * 4);
    o.footL.set(0.13, 0.25 + k * 0.08, -0.05 + k * 0.08, 0.6);
    o.footR.set(-0.13, 0.25 - k * 0.08, -0.05 - k * 0.08, 0.6);
    o.poleL.set(0.2, 0, 1);
    o.poleR.set(-0.2, 0, 1);
    const sc = Math.sin(t * 2.2);
    o.armL.set(1.0 + sc * 0.35, 0.5 + sc * 0.3, 0.6);
    o.armR.set(1.0 - sc * 0.35, 0.5 - sc * 0.3, 0.6);
  }

  drivePose(o) {
    o.pelvis.set(0, 0, 0);
    o.pRot.set(-0.22, 0, 0);
    o.spine.set(0.05, 0, 0);
    o.chest.set(0.04, 0, 0);
    o.neck.set(0.1, this.lookYaw * 0.3 + this.steer * 0.15, 0);
    o.head.set(0.04, this.lookYaw * 0.4, 0);
    o.footL.set(0.15, -0.4, 0.66, -0.55);
    o.footR.set(-0.13, -0.4, 0.68, -0.55);
    o.poleL.set(0.25, 1, 0.6);
    o.poleR.set(-0.25, 1, 0.6);
    o.armL.set(0.3, 0.8, 1.0);
    o.armR.set(0.3, 0.8, 1.0);
  }

  deadPose(o) {
    o.pelvis.set(0, 0.98, 0);
    o.pRot.set(0, 0, 0);
    o.spine.set(-0.05, 0, 0);
    o.chest.set(-0.05, 0, 0);
    o.neck.set(-0.2, 0.4, 0);
    o.head.set(-0.1, 0.3, 0);
    o.footL.set(0.2, 0.05, 0.1, -0.4);
    o.footR.set(-0.16, 0.1, -0.05, 0.3);
    o.poleL.set(0.4, 0, 1);
    o.poleR.set(-0.3, 0, 1);
    o.armL.set(1.25, 0.3, 0.4);
    o.armR.set(0.9, -0.4, 0.7);
  }

  copyPose(a, b) {
    for (const k of Object.keys(a)) {
      if (typeof a[k] === 'number') a[k] = b[k];
      else a[k].copy(b[k]);
    }
  }

  lerpPose(a, b, t) {
    if (t <= 0.001) return;
    for (const k of Object.keys(a)) {
      if (typeof a[k] === 'number') a[k] = lerp(a[k], b[k], t);
      else a[k].lerp(b[k], t);
    }
  }

  // ------------------------------------------------------------ solver
  solve(o) {
    const B = this.bones;
    const R = this.rest;
    // pelvis
    B.hips.position.copy(o.pelvis);
    const qPelvis = new THREE.Quaternion().setFromEuler(_e.set(o.pRot.x, o.pRot.y, o.pRot.z, 'YXZ'));
    B.hips.quaternion.copy(qPelvis);
    const qSpineL = new THREE.Quaternion().setFromEuler(_e.set(o.spine.x, o.spine.y, o.spine.z, 'YXZ'));
    const qChestL = new THREE.Quaternion().setFromEuler(_e.set(o.chest.x, o.chest.y, o.chest.z, 'YXZ'));
    B.spine.quaternion.copy(qSpineL);
    B.chest.quaternion.copy(qChestL);
    B.neck.quaternion.setFromEuler(_e.set(o.neck.x, o.neck.y, o.neck.z, 'YXZ'));
    B.head.quaternion.setFromEuler(_e.set(o.head.x, o.head.y, o.head.z, 'YXZ'));
    const qSpineW = qPelvis.clone().multiply(qSpineL);
    const qChestW = qSpineW.clone().multiply(qChestL);
    const spinePos = R.spine.head.clone().sub(R.hips.head).applyQuaternion(qPelvis).add(o.pelvis);
    const chestPos = R.chest.head.clone().sub(R.spine.head).applyQuaternion(qSpineW).add(spinePos);

    // legs
    this.solveLeg('L', o.footL, o.poleL, qPelvis, o.pelvis);
    this.solveLeg('R', o.footR, o.poleR, qPelvis, o.pelvis);

    // arms
    for (const side of ['L', 'R']) {
      const s = side === 'L' ? 1 : -1;
      const clav = B[side + '_clav'];
      clav.quaternion.identity();
      const shoulder = R[side + '_upperarm'].head.clone().sub(R.chest.head).applyQuaternion(qChestW).add(chestPos);
      const fwd = new THREE.Vector3(0, 0, 1).applyQuaternion(qChestW);
      let upperDir;
      let foreDir;
      let ref = fwd;
      if (o.handIK) {
        const target = this.handTarget(side, o.pelvis, qPelvis);
        const pole = new THREE.Vector3(s * 0.6, -1, -0.25).applyQuaternion(qChestW);
        const mid = new THREE.Vector3();
        const end = new THREE.Vector3();
        solveTwoBone(shoulder, target, pole, this.upperLen, this.foreLen, mid, end);
        upperDir = mid.clone().sub(shoulder);
        foreDir = end.clone().sub(mid);
        ref = pole.clone().negate();
      } else {
        const arm = side === 'L' ? o.armL : o.armR;
        const abd = arm.x;
        const swing = arm.y;
        const bend = arm.z;
        const dl = new THREE.Vector3(s * Math.sin(abd), -Math.cos(abd), 0).applyAxisAngle(X, -swing);
        upperDir = dl.clone().applyQuaternion(qChestW);
        const axis = new THREE.Vector3().crossVectors(dl, new THREE.Vector3(0, 0, 1)).normalize();
        const fl = dl.clone().applyAxisAngle(axis, bend);
        foreDir = fl.applyQuaternion(qChestW);
      }
      // weapon handling: blend the arm toward an IK pose that holds the gun
      const wAim = Math.max(this.w.aim, this.w.carry * 0.85);
      if (wAim > 0.01 && !o.handIK && this.hold && (side === 'R' || this.hold === 'rifle' || this.w.aim > 0.5)) {
        const target = this.weaponHandTarget(side, chestPos);
        const pole = new THREE.Vector3(s * 0.6, -1, -0.3);
        const mid = new THREE.Vector3();
        const end = new THREE.Vector3();
        solveTwoBone(shoulder, target, pole, this.upperLen, this.foreLen, mid, end);
        const k = side === 'R' ? wAim : (this.hold === 'rifle' ? wAim : this.w.aim);
        upperDir = upperDir.clone().normalize().lerp(mid.clone().sub(shoulder).normalize(), k);
        foreDir = foreDir.clone().normalize().lerp(end.clone().sub(mid).normalize(), k);
        ref = ref.clone().lerp(pole.clone().negate(), k);
      }
      const qClavW = qChestW; // clavicle stays at rest relative to chest
      const qUpperW = this.aim(side + '_upperarm', upperDir, ref, qClavW);
      this.aim(side + '_forearm', foreDir, ref, qUpperW);
      B[side + '_hand'].quaternion.identity();
    }
  }

  /** Points a bone along dir (model space) and returns its world quaternion. */
  aim(name, dir, ref, parentW) {
    const r = this.rest[name];
    const qw = basisQuat(dir, ref, new THREE.Quaternion()).multiply(r.restQinv);
    this.bones[name].quaternion.copy(parentW).invert().multiply(qw);
    return qw;
  }

  solveLeg(side, foot, pole, qPelvis, pelvis) {
    const R = this.rest;
    const hip = R[side + '_thigh'].head.clone().sub(R.hips.head).applyQuaternion(qPelvis).add(pelvis);
    const pitch = foot.w;
    const base = new THREE.Vector3(foot.x, this.ankleY + foot.y, foot.z);
    const rot = new THREE.Quaternion().setFromAxisAngle(X, pitch);
    let ankle;
    if (pitch >= 0) {
      const ball = base.clone().add(this.ballOff);
      ankle = ball.sub(this.ballOff.clone().applyQuaternion(rot));
    } else {
      const heel = base.clone().add(this.heelOff);
      ankle = heel.sub(this.heelOff.clone().applyQuaternion(rot));
    }
    const knee = new THREE.Vector3();
    const end = new THREE.Vector3();
    const poleW = pole.clone();
    solveTwoBone(hip, ankle, poleW, this.thighLen, this.shinLen, knee, end);
    const qThigh = this.aim(side + '_thigh', knee.clone().sub(hip), poleW, qPelvis);
    const qShin = this.aim(side + '_shin', end.clone().sub(knee), poleW, qThigh);
    // foot: rest orientation rotated by pitch (+ slight toe out)
    const toeOut = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), side === 'L' ? 0.08 : -0.08);
    const qFootW = toeOut.multiply(rot);
    this.bones[side + '_foot'].quaternion.copy(qShin).invert().multiply(qFootW);
    this.bones[side + '_toe'].quaternion.setFromAxisAngle(X, -Math.max(0, pitch) * 0.85);
  }

  /** Model-space hand position for holding a weapon along the aim direction. */
  weaponHandTarget(side, chestPos) {
    const p = this.aimPitch;
    const dir = new THREE.Vector3(0, Math.sin(p), Math.cos(p));
    const base = chestPos.clone().add(new THREE.Vector3(-0.03, 0.2, 0.02));
    const rifle = this.hold === 'rifle';
    if (side === 'R') return base.addScaledVector(dir, rifle ? 0.3 : 0.5).add(new THREE.Vector3(rifle ? -0.06 : -0.02, 0, 0));
    return base.addScaledVector(dir, rifle ? 0.6 : 0.47).add(new THREE.Vector3(rifle ? 0.0 : 0.035, -0.03, 0));
  }

  /** World direction the held weapon points in (valid while aiming / carrying). */
  weaponDir(out = new THREE.Vector3()) {
    const p = this.aimPitch;
    out.set(0, Math.sin(p), Math.cos(p)).applyQuaternion(this.root.getWorldQuaternion(_q2));
    return out;
  }

  handTarget(side, pelvis, qPelvis) {
    const w = this.wheel;
    const s = side === 'L' ? 1 : -1;
    const a = s * 1.05 - this.steer * 1.6; // radians around the rim, 0 = top
    const local = new THREE.Vector3(Math.sin(a) * w.radius, Math.cos(a) * w.radius, 0);
    local.applyAxisAngle(X, -w.tilt);
    return local.add(w.center).add(pelvis);
  }
}
