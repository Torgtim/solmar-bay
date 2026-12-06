// Traffic signals on mast arms at every four-way intersection, with a real
// signal cycle. The state per approach is exposed for future AI traffic.
import * as THREE from 'three';
import { bake } from './propModels.js';
import { GROUP, groups } from '../shared.js';

const CYCLE = 30;
// [start, end) of each phase within the cycle for each axis
const PHASES = { ns: { green: [0, 12], yellow: [12, 15] }, ew: { green: [16, 27], yellow: [27, 29.5] } };
const COLORS = {
  red: [new THREE.Color(5, 0.25, 0.12), new THREE.Color(0.18, 0.02, 0.02)],
  yellow: [new THREE.Color(5, 2.6, 0.2), new THREE.Color(0.18, 0.1, 0.01)],
  green: [new THREE.Color(0.2, 4.5, 1.6), new THREE.Color(0.01, 0.12, 0.05)],
};

export class TrafficSignals {
  constructor({ scene, layout, lib, physics }) {
    this.items = [];
    const poleParts = [];
    const lamps = []; // {pos, normal, it, axis, color}
    const M = (x, y, z, ry = 0) => new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), ry), new THREE.Vector3(1, 1, 1));
    const grey = [0.16, 0.17, 0.18];
    const housing = [0.02, 0.02, 0.02];
    const yellowHousing = [0.55, 0.42, 0.05];
    const R = physics.R;
    let idx = 0;
    for (const it of layout.intersections) {
      if (!it.signal) continue;
      const entry = { x: it.x, z: it.z, offset: (idx++ * 7.3) % CYCLE, lampStart: lamps.length };
      const wn = it.ns.w;
      const we = it.ew.w;
      // each approach: pole on the far right corner, arm reaches over the lanes it controls
      const approaches = [
        { axis: 'ns', px: it.x + wn / 2 + 1.2, pz: it.z - we / 2 - 1.2, armDir: [-1, 0], face: 0, laneSpan: wn / 2 }, // northbound traffic faces +z heads
        { axis: 'ns', px: it.x - wn / 2 - 1.2, pz: it.z + we / 2 + 1.2, armDir: [1, 0], face: Math.PI, laneSpan: wn / 2 }, // southbound
        { axis: 'ew', px: it.x + wn / 2 + 1.2, pz: it.z + we / 2 + 1.2, armDir: [0, -1], face: -Math.PI / 2, laneSpan: we / 2 }, // eastbound
        { axis: 'ew', px: it.x - wn / 2 - 1.2, pz: it.z - we / 2 - 1.2, armDir: [0, 1], face: Math.PI / 2, laneSpan: we / 2 }, // westbound
      ];
      for (const a of approaches) {
        const armLen = a.laneSpan + 1.2;
        poleParts.push([new THREE.CylinderGeometry(0.13, 0.17, 6.6, 10), M(a.px, 3.45, a.pz), grey]);
        const ang = Math.atan2(a.armDir[0], a.armDir[1]);
        const arm = new THREE.CylinderGeometry(0.07, 0.1, armLen, 8).rotateX(Math.PI / 2).translate(0, 0, armLen / 2);
        poleParts.push([arm, M(a.px, 6.4, a.pz, ang), grey]);
        physics.world.createCollider(R.ColliderDesc.cylinder(3.3, 0.18).setTranslation(a.px, 3.45, a.pz).setCollisionGroups(groups(GROUP.STATIC, GROUP.ALL)));
        // one head per lane
        const nHeads = a.laneSpan > 5 ? 2 : 1;
        for (let h = 0; h < nHeads; h++) {
          const t = nHeads === 1 ? 0.55 : 0.32 + h * 0.42;
          const hx = a.px + a.armDir[0] * armLen * (0.25 + t * 0.7);
          const hz = a.pz + a.armDir[1] * armLen * (0.25 + t * 0.7);
          const head = new THREE.BoxGeometry(0.36, 1.05, 0.26);
          poleParts.push([head, M(hx, 5.75, hz, a.face), yellowHousing]);
          poleParts.push([new THREE.BoxGeometry(0.62, 1.3, 0.03), M(hx - Math.sin(a.face) * 0.15, 5.75, hz - Math.cos(a.face) * 0.15, a.face), housing]);
          const fx = Math.sin(a.face);
          const fz = Math.cos(a.face);
          [['red', 0.32], ['yellow', 0], ['green', -0.32]].forEach(([color, dy]) => {
            lamps.push({ pos: new THREE.Vector3(hx + fx * 0.135, 5.75 + dy, hz + fz * 0.135), face: a.face, axis: a.axis, color });
          });
        }
      }
      entry.lampEnd = lamps.length;
      entry.state = { ns: '', ew: '' };
      this.items.push(entry);
    }
    const poles = new THREE.Mesh(bake(poleParts), lib.m.paintedMetal);
    poles.castShadow = true;
    poles.receiveShadow = true;
    scene.add(poles);

    const disc = new THREE.CircleGeometry(0.12, 14);
    this.lampMesh = new THREE.InstancedMesh(disc, lib.m.signalLamp, lamps.length);
    const m = new THREE.Matrix4();
    lamps.forEach((l, i) => {
      m.compose(l.pos, new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), l.face), new THREE.Vector3(1, 1, 1));
      this.lampMesh.setMatrixAt(i, m);
      this.lampMesh.setColorAt(i, COLORS[l.color][1]);
    });
    this.lamps = lamps;
    scene.add(this.lampMesh);
    this.time = 0;
  }

  stateOf(item, axis, t = this.time) {
    const c = (t + item.offset) % CYCLE;
    const ph = PHASES[axis];
    if (c >= ph.green[0] && c < ph.green[1]) return 'green';
    if (c >= ph.yellow[0] && c < ph.yellow[1]) return 'yellow';
    return 'red';
  }

  update(dt) {
    this.time += dt;
    let dirty = false;
    for (const it of this.items) {
      for (const axis of ['ns', 'ew']) {
        const s = this.stateOf(it, axis);
        if (s === it.state[axis]) continue;
        it.state[axis] = s;
        dirty = true;
        for (let i = it.lampStart; i < it.lampEnd; i++) {
          const l = this.lamps[i];
          if (l.axis !== axis) continue;
          this.lampMesh.setColorAt(i, COLORS[l.color][l.color === s ? 0 : 1]);
        }
      }
    }
    if (dirty) this.lampMesh.instanceColor.needsUpdate = true;
  }
}
