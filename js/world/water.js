// Ocean and bay water (one shader) plus the sloping sand beach with its collider.
import * as THREE from 'three';
import { SHARED, GROUP, groups } from '../shared.js';
import { beachY } from './city.js';

const BEACH_GLSL = /* glsl */ `
float beachH(vec2 p) {
  float x = p.x; float z = p.y; float y;
  if (x < 232.0) y = 0.05;
  else if (x < 282.0) y = 0.05 - (x - 232.0) * 0.0125;
  else if (x < 305.0) y = -0.575 - (x - 282.0) * 0.045;
  else if (x < 420.0) y = -1.61 - (x - 305.0) * 0.038;
  else y = -5.98 - (x - 420.0) * 0.02;
  float tz = abs(z) - 405.0;
  if (tz > 0.0) y -= tz * 0.09;
  return y;
}`;

export function buildWater({ scene, physics, lib, layout, quality }) {
  const waterLevel = layout.waterLevel;
  const uniforms = {
    uTime: SHARED.time,
    uWaterNormal: { value: lib.tex.water_normal },
    uMacro: SHARED.macro,
    uDeep: { value: new THREE.Color(0x0b3c55) },
    uShallow: { value: new THREE.Color(0x2fa7a6) },
    uBay: { value: new THREE.Color(0x0f4950) },
    uFoam: { value: new THREE.Color(0xf4f7f6) },
    uLevel: { value: waterLevel },
    uNight: SHARED.night,
  };
  const mat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.06, metalness: 0.0 });
  mat.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, uniforms);
    sh.vertexShader = sh.vertexShader
      .replace('void main() {', 'varying vec3 vWPos;\nvoid main() {')
      .replace('#include <project_vertex>', '#include <project_vertex>\nvWPos = (modelMatrix * vec4(transformed, 1.0)).xyz;');
    sh.fragmentShader = sh.fragmentShader
      .replace(
        'void main() {',
        `varying vec3 vWPos;
        uniform float uTime; uniform sampler2D uWaterNormal; uniform sampler2D uMacro;
        uniform vec3 uDeep; uniform vec3 uShallow; uniform vec3 uBay; uniform vec3 uFoam; uniform float uLevel; uniform float uNight;
        ${BEACH_GLSL}
        void main() {`
      )
      .replace(
        '#include <map_fragment>',
        `#include <map_fragment>
        bool ocean = vWPos.x > 228.0;
        float groundY = ocean ? beachH(vWPos.xz) : -5.0;
        float depth = uLevel - groundY;
        float n = texture2D(uMacro, vWPos.xz * 0.03 + vec2(uTime * 0.004, 0.0)).r;
        vec3 deepC = ocean ? uDeep : uBay;
        vec3 wcol = mix(uShallow, deepC, smoothstep(0.4, ocean ? 7.0 : 2.0, depth));
        wcol = mix(vec3(0.58, 0.5, 0.36), wcol, smoothstep(0.02, 0.75, depth));
        float shore = smoothstep(0.38, 0.0, depth + (n - 0.5) * 0.35);
        float n2 = texture2D(uMacro, vWPos.xz * vec2(0.012, 0.006) + vec2(0.0, uTime * 0.002)).g;
        float wave = sin((vWPos.x - uTime * 2.1) * 0.3 + n * 6.0 + n2 * 9.0 + sin(vWPos.z * 0.031) * 2.6);
        float crest = smoothstep(0.86, 0.985, wave) * smoothstep(0.35, 0.75, n2 + n * 0.3);
        float band = crest * smoothstep(3.6, 0.9, depth) * smoothstep(0.08, 0.45, depth);
        float lace = smoothstep(0.55, 0.75, texture2D(uMacro, vWPos.xz * 0.35 + uTime * 0.02).b) * smoothstep(1.2, 0.2, depth);
        float foam = ocean ? clamp(shore * (0.7 + lace) + band * (0.4 + n * 0.8), 0.0, 1.0) : 0.0;
        diffuseColor.rgb = mix(wcol, uFoam, foam);`
      )
      .replace(
        '#include <roughnessmap_fragment>',
        `#include <roughnessmap_fragment>
        roughnessFactor = mix(roughnessFactor, 0.75, foam);`
      )
      .replace(
        '#include <normal_fragment_maps>',
        `{
          float dist = length(vWPos - cameraPosition);
          vec2 uvA = vWPos.xz * 0.042 + vec2(uTime * 0.017, uTime * 0.01);
          vec2 uvB = vWPos.xz * 0.115 + vec2(-uTime * 0.012, uTime * 0.02);
          vec2 uvC = vWPos.xz * 0.011 + vec2(uTime * 0.004, -uTime * 0.003);
          vec3 nA = texture2D(uWaterNormal, uvA).xyz * 2.0 - 1.0;
          vec3 nB = texture2D(uWaterNormal, uvB).xyz * 2.0 - 1.0;
          vec3 nC = texture2D(uWaterNormal, uvC).xyz * 2.0 - 1.0;
          float fade = mix(1.0, 0.25, smoothstep(60.0, 700.0, dist));
          vec2 slope = (nA.xy * 0.5 + nB.xy * 0.35 + nC.xy * 0.6) * 0.55 * fade * (1.0 - foam * 0.6);
          vec3 wn = normalize(vec3(slope.x, 1.0, -slope.y));
          normal = normalize((viewMatrix * vec4(wn, 0.0)).xyz);
        }`
      );
  };
  mat.customProgramCacheKey = () => 'sb-water';
  const water = new THREE.Mesh(new THREE.PlaneGeometry(5200, 4200).rotateX(-Math.PI / 2), mat);
  water.position.set(-500, waterLevel, 0);
  water.receiveShadow = true;
  water.renderOrder = -1;
  scene.add(water);

  // ---------------------------------------------------------- beach
  const xs = [];
  for (let x = layout.promenade.x1 - 2.5; x < 320; x += 1.5) xs.push(x);
  for (let x = 320; x < 440; x += 6) xs.push(x);
  for (let x = 440; x <= 760; x += 20) xs.push(x);
  const zs = [];
  for (let z = -470; z <= 470; z += 5) zs.push(z);
  const nx = xs.length;
  const nz = zs.length;
  const pos = new Float32Array(nx * nz * 3);
  const uv = new Float32Array(nx * nz * 2);
  for (let j = 0; j < nz; j++) {
    for (let i = 0; i < nx; i++) {
      const k = j * nx + i;
      const x = xs[i];
      const z = zs[j];
      pos[k * 3] = x;
      pos[k * 3 + 1] = beachY(x, z);
      pos[k * 3 + 2] = z;
      uv[k * 2] = x / 4;
      uv[k * 2 + 1] = -z / 4;
    }
  }
  const idx = [];
  for (let j = 0; j < nz - 1; j++) {
    for (let i = 0; i < nx - 1; i++) {
      const a = j * nx + i;
      const b = a + 1;
      const c = a + nx;
      const d = c + 1;
      idx.push(a, c, b, b, c, d);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  const beach = new THREE.Mesh(g, lib.m.sand);
  beach.receiveShadow = true;
  scene.add(beach);

  const R = physics.R;
  const tri = R.ColliderDesc.trimesh(pos, new Uint32Array(idx)).setFriction(0.9).setCollisionGroups(groups(GROUP.STATIC, GROUP.ALL));
  physics.world.createCollider(tri);
  // bay floor so anything that falls in still lands somewhere
  physics.world.createCollider(
    R.ColliderDesc.cuboid(3000, 1, 3000).setTranslation(-500, -6.5, 0).setCollisionGroups(groups(GROUP.STATIC, GROUP.ALL))
  );

  return {
    water,
    beach,
    level: waterLevel,
    /** Ground height under water at x,z (used for swimming / sinking cars). */
    floorAt(x, z) {
      if (x > layout.promenade.x1 - 3) return beachY(x, z);
      const I = layout.island;
      if (x > I.x0 && x < I.x1 && z > I.z0 && z < I.z1) return 0;
      return -5.5;
    },
  };
}
