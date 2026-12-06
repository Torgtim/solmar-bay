// Instanced props with distance + frustum culling and two levels of detail.
// Every prop type is drawn with one InstancedMesh per part, so thousands of
// palms, lamps and benches cost only a handful of draw calls.
import * as THREE from 'three';
import { GROUP, groups } from '../shared.js';

const _m = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _s = new THREE.Vector3();
const _p = new THREE.Vector3();
const _sphere = new THREE.Sphere();
const _frustum = new THREE.Frustum();
const _pv = new THREE.Matrix4();
const UP = new THREE.Vector3(0, 1, 0);

export class PropSystem {
  constructor(scene, physics) {
    this.scene = scene;
    this.physics = physics;
    this.types = new Map();
    this.last = new THREE.Vector3(1e9, 0, 0);
    this.lastDir = new THREE.Vector3();
    this.timer = 0;
    this.distScale = 1;
  }

  /**
   * lods: [{ maxDist, parts: [{ geometry, material, castShadow, depthMaterial }] }]
   * collider: { type: 'cyl', r, h } | { type: 'box', hx, hy, hz, oy }
   */
  define(name, { lods, radius = 2, collider = null }) {
    this.types.set(name, { name, lods, radius, collider, matrices: [], pos: [], scales: [], meshes: null });
  }

  add(name, x, y, z, rotY = 0, scale = 1) {
    const t = this.types.get(name);
    if (!t) throw new Error('Unknown prop ' + name);
    _q.setFromAxisAngle(UP, rotY);
    _s.set(scale, scale, scale);
    _p.set(x, y, z);
    _m.compose(_p, _q, _s);
    t.matrices.push(..._m.elements);
    t.pos.push(x, y, z);
    t.scales.push(scale);
    if (t.collider && this.physics) {
      const c = t.collider;
      const R = this.physics.R;
      let desc;
      if (c.type === 'cyl') desc = R.ColliderDesc.cylinder((c.h / 2) * scale, c.r * scale).setTranslation(x, y + (c.h / 2) * scale, z);
      else {
        desc = R.ColliderDesc.cuboid(c.hx * scale, c.hy * scale, c.hz * scale)
          .setTranslation(x + (c.ox || 0), y + (c.oy ?? c.hy) * scale, z)
          .setRotation({ x: 0, y: Math.sin(rotY / 2), z: 0, w: Math.cos(rotY / 2) });
      }
      desc.setCollisionGroups(groups(GROUP.STATIC, GROUP.ALL)).setFriction(0.8);
      this.physics.world.createCollider(desc);
    }
  }

  finalize() {
    for (const t of this.types.values()) {
      const n = t.pos.length / 3;
      t.meshes = t.lods.map((lod) =>
        lod.parts.map((p) => {
          const mesh = new THREE.InstancedMesh(p.geometry, p.material, Math.max(1, n));
          mesh.count = 0;
          mesh.frustumCulled = false;
          mesh.castShadow = !!p.castShadow;
          mesh.receiveShadow = p.receiveShadow !== false;
          if (p.depthMaterial) mesh.customDepthMaterial = p.depthMaterial;
          mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
          mesh.name = t.name;
          this.scene.add(mesh);
          return mesh;
        })
      );
      t.matrices = new Float32Array(t.matrices);
    }
  }

  update(camera, dt, force = false) {
    this.timer -= dt;
    camera.getWorldDirection(_p);
    const moved = camera.position.distanceToSquared(this.last) > 4 || _p.dot(this.lastDir) < 0.985;
    if (!force && !(moved && this.timer <= 0) && this.timer > -0.6) return;
    this.timer = 0.12;
    this.last.copy(camera.position);
    this.lastDir.copy(_p);
    _pv.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    _frustum.setFromProjectionMatrix(_pv);
    const cx = camera.position.x;
    const cy = camera.position.y;
    const cz = camera.position.z;
    for (const t of this.types.values()) {
      const counts = t.lods.map(() => 0);
      const n = t.pos.length / 3;
      const maxD = t.lods[t.lods.length - 1].maxDist * this.distScale;
      const maxD2 = maxD * maxD;
      for (let i = 0; i < n; i++) {
        const x = t.pos[i * 3];
        const y = t.pos[i * 3 + 1];
        const z = t.pos[i * 3 + 2];
        const d2 = (x - cx) * (x - cx) + (z - cz) * (z - cz) + (y - cy) * (y - cy) * 0.25;
        if (d2 > maxD2) continue;
        const r = t.radius * t.scales[i];
        _sphere.center.set(x, y + r * 0.5, z);
        _sphere.radius = r;
        if (!_frustum.intersectsSphere(_sphere)) continue;
        let li = 0;
        while (li < t.lods.length - 1 && d2 > (t.lods[li].maxDist * this.distScale) ** 2) li++;
        const k = counts[li]++;
        for (const mesh of t.meshes[li]) mesh.instanceMatrix.array.set(t.matrices.subarray(i * 16, i * 16 + 16), k * 16);
      }
      t.meshes.forEach((parts, li) => {
        for (const mesh of parts) {
          mesh.count = counts[li];
          mesh.visible = counts[li] > 0;
          mesh.instanceMatrix.clearUpdateRanges();
          mesh.instanceMatrix.addUpdateRange(0, counts[li] * 16);
          mesh.instanceMatrix.needsUpdate = true;
        }
      });
    }
  }

  setShadows(typeName, on) {
    const t = this.types.get(typeName);
    if (t && t.meshes) t.meshes.forEach((parts) => parts.forEach((m) => (m.castShadow = on && m.userData.cast !== false)));
  }
}
