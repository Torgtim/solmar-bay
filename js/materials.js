// Texture loading and the shared material library, including the small shader
// patches that make the city feel alive (lit windows, wet sand, swaying palms).
import * as THREE from 'three';
import { SHARED } from './shared.js';

const TEX = 'assets/textures/';

function loadImage(url) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.decoding = 'async';
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Could not load ' + url));
    img.src = url;
  });
}

// ---------------------------------------------------------------- shader patches
const HASH = /* glsl */ `
float sbHash(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
`;

function injectUniforms(shader, decl) {
  shader.fragmentShader = shader.fragmentShader.replace('void main() {', decl + '\nvoid main() {');
}

/** Breaks up texture tiling with a low-frequency noise sampled at a larger scale. */
export function patchMacro(mat, scale = 0.06, strength = 0.14) {
  mat.onBeforeCompile = (sh) => {
    sh.uniforms.uMacro = SHARED.macro;
    sh.uniforms.uMacroScale = { value: scale };
    sh.uniforms.uMacroStrength = { value: strength };
    injectUniforms(sh, 'uniform sampler2D uMacro; uniform float uMacroScale; uniform float uMacroStrength;');
    sh.fragmentShader = sh.fragmentShader.replace(
      '#include <map_fragment>',
      `#include <map_fragment>
      vec3 macroN = texture2D(uMacro, vMapUv * uMacroScale).rgb;
      diffuseColor.rgb *= 1.0 + (macroN.r - 0.5) * 2.0 * uMacroStrength + (macroN.g - 0.5) * uMacroStrength;`
    );
  };
  mat.customProgramCacheKey = () => 'sb-macro';
  return mat;
}

/** Facade windows light up at night; each window decides on its own. */
export function patchFacade(mat, cellsX, cellsY) {
  mat.onBeforeCompile = (sh) => {
    sh.uniforms.uNight = SHARED.night;
    sh.uniforms.uLitFrac = SHARED.litFrac;
    sh.uniforms.uCells = { value: new THREE.Vector2(cellsX, cellsY) };
    injectUniforms(sh, 'uniform float uNight; uniform float uLitFrac; uniform vec2 uCells;' + HASH);
    sh.fragmentShader = sh.fragmentShader.replace(
      '#include <emissivemap_fragment>',
      `#include <emissivemap_fragment>
      {
        float glassMask = 1.0 - smoothstep(0.07, 0.15, texelRoughness.g);
        vec2 cell = floor(vMapUv * uCells);
        float h = sbHash(cell + 0.5);
        float on = step(1.0 - uLitFrac, h);
        vec3 wc = mix(vec3(1.0, 0.72, 0.42), vec3(1.0, 0.9, 0.75), step(0.55, fract(h * 5.31)));
        wc = mix(wc, vec3(0.7, 0.82, 1.0), step(0.86, fract(h * 13.7)));
        float flick = 0.55 + 0.45 * fract(h * 31.1);
        totalEmissiveRadiance += glassMask * on * wc * flick * uNight * 0.85;
      }`
    );
  };
  mat.customProgramCacheKey = () => 'sb-facade';
  return mat;
}

/** Emissive maps (shop signs, neon) that glow mostly at night. */
export function patchNightEmissive(mat, dayLevel = 0.08, nightLevel = 1.0) {
  mat.onBeforeCompile = (sh) => {
    sh.uniforms.uNight = SHARED.night;
    sh.uniforms.uDayNight = { value: new THREE.Vector2(dayLevel, nightLevel) };
    injectUniforms(sh, 'uniform float uNight; uniform vec2 uDayNight;');
    sh.fragmentShader = sh.fragmentShader.replace(
      '#include <emissivemap_fragment>',
      `#include <emissivemap_fragment>
      totalEmissiveRadiance *= mix(uDayNight.x, uDayNight.y, uNight);`
    );
  };
  mat.customProgramCacheKey = () => 'sb-nightemit';
  return mat;
}

/** Beach sand darkens and gets glossy close to the water line. */
export function patchWetSand(mat) {
  mat.onBeforeCompile = (sh) => {
    sh.uniforms.uMacro = SHARED.macro;
    sh.vertexShader = sh.vertexShader
      .replace('void main() {', 'varying vec3 vWPos;\nvoid main() {')
      .replace('#include <project_vertex>', '#include <project_vertex>\nvWPos = (modelMatrix * vec4(transformed, 1.0)).xyz;');
    injectUniforms(sh, 'varying vec3 vWPos; uniform sampler2D uMacro;');
    sh.fragmentShader = sh.fragmentShader
      .replace(
        '#include <map_fragment>',
        `#include <map_fragment>
        float macroS = texture2D(uMacro, vWPos.xz * 0.008).r;
        diffuseColor.rgb *= 0.92 + macroS * 0.16;
        float wet = smoothstep(-0.55, -1.05, vWPos.y + (macroS - 0.5) * 0.25);
        diffuseColor.rgb *= mix(1.0, 0.58, wet);`
      )
      .replace(
        '#include <roughnessmap_fragment>',
        `#include <roughnessmap_fragment>
        roughnessFactor = mix(roughnessFactor, 0.22, wet);`
      );
  };
  mat.customProgramCacheKey = () => 'sb-wetsand';
  return mat;
}

/** Palm fronds sway in the wind (per instance phase so palms don't move in sync). */
export function patchWind(mat, amount = 1) {
  mat.onBeforeCompile = (sh) => {
    sh.uniforms.uTime = SHARED.time;
    sh.uniforms.uWind = SHARED.wind;
    sh.uniforms.uAmount = { value: amount };
    sh.vertexShader = sh.vertexShader
      .replace('void main() {', 'uniform float uTime; uniform float uWind; uniform float uAmount;\nvoid main() {')
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        {
          vec3 ip = vec3(0.0);
          #ifdef USE_INSTANCING
            ip = instanceMatrix[3].xyz;
          #endif
          float ph = ip.x * 0.37 + ip.z * 0.73;
          float tipW = uv.y * uv.y * uAmount * uWind;
          float sway = sin(uTime * 1.3 + ph) * 0.14 + sin(uTime * 2.7 + ph * 1.7 + position.x) * 0.06;
          transformed.x += sway * tipW;
          transformed.z += cos(uTime * 1.07 + ph) * 0.1 * tipW;
          transformed.y += sin(uTime * 3.9 + ph + position.z * 2.0) * 0.07 * tipW;
        }`
      );
  };
  mat.customProgramCacheKey = () => 'sb-wind';
  return mat;
}

// ---------------------------------------------------------------- library
export class MaterialLibrary {
  constructor(renderer, quality) {
    this.renderer = renderer;
    this.q = quality;
    this.tex = {};
    this.m = {};
    this.maxAniso = Math.min(renderer.capabilities.getMaxAnisotropy(), quality.anisotropy);
  }

  async loadTexture(name, { srgb = false, ext = 'webp', downscale = true } = {}) {
    const img = await loadImage(TEX + name + '.' + ext);
    let src = img;
    const s = this.q.textureScale;
    if (downscale && s < 1 && img.width >= 512) {
      const c = document.createElement('canvas');
      c.width = Math.round(img.width * s);
      c.height = Math.round(img.height * s);
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
      src = c;
    }
    const t = new THREE.Texture(src);
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    t.anisotropy = this.maxAniso;
    t.needsUpdate = true;
    this.tex[name] = t;
    return t;
  }

  async load(onProgress) {
    const jobs = [];
    const add = (name, opts) => jobs.push([name, opts]);
    for (const n of ['asphalt', 'sidewalk', 'pavers']) {
      add(n + '_albedo', { srgb: true });
      add(n + '_normal');
      add(n + '_orm');
    }
    for (const n of ['sand', 'grass', 'roof', 'hedge', 'palm_bark']) {
      add(n + '_albedo', { srgb: true });
      add(n + '_normal');
    }
    for (const n of ['deco', 'glass', 'apartment', 'office', 'med']) {
      add(`facade_${n}_albedo`, { srgb: true });
      add(`facade_${n}_normal`);
      add(`facade_${n}_orm`);
    }
    add('storefront_albedo', { srgb: true });
    add('storefront_normal');
    add('storefront_orm');
    add('storefront_emit', { srgb: true });
    add('palm_frond', { srgb: true, ext: 'png', downscale: false });
    add('water_normal', { downscale: false });
    add('macro_noise', { downscale: false });

    let done = 0;
    // a few parallel requests keep mobile radios busy without flooding them
    const queue = jobs.slice();
    const worker = async () => {
      while (queue.length) {
        const [name, opts] = queue.shift();
        await this.loadTexture(name, opts);
        done++;
        onProgress && onProgress(done / jobs.length);
      }
    };
    await Promise.all([worker(), worker(), worker(), worker()]);
    SHARED.macro.value = this.tex.macro_noise;
    this.build();
  }

  std(prefix, extra = {}) {
    const t = this.tex;
    const o = {
      map: t[prefix + '_albedo'],
      normalMap: t[prefix + '_normal'],
      roughness: 1,
      metalness: 0,
      ...extra,
    };
    if (t[prefix + '_orm']) {
      o.roughnessMap = t[prefix + '_orm'];
      o.aoMap = t[prefix + '_orm'];
    }
    return new THREE.MeshStandardMaterial(o);
  }

  build() {
    const t = this.tex;
    const m = this.m;
    m.asphalt = patchMacro(this.std('asphalt', { normalScale: new THREE.Vector2(0.7, 0.7) }), 0.05, 0.16);
    m.sidewalk = patchMacro(this.std('sidewalk', { normalScale: new THREE.Vector2(0.8, 0.8) }), 0.07, 0.12);
    m.concrete = this.std('sidewalk', { normalScale: new THREE.Vector2(0.5, 0.5), color: new THREE.Color(0.86, 0.85, 0.82) });
    m.pavers = patchMacro(this.std('pavers'), 0.05, 0.12);
    m.grass = patchMacro(this.std('grass', { roughness: 0.92 }), 0.04, 0.22);
    m.sand = patchWetSand(this.std('sand', { roughness: 0.95, normalScale: new THREE.Vector2(0.9, 0.9), color: new THREE.Color(0.8, 0.8, 0.8) }));
    m.roof = patchMacro(this.std('roof', { roughness: 0.9 }), 0.05, 0.2);
    m.hedge = this.std('hedge', { roughness: 0.85, normalScale: new THREE.Vector2(1.2, 1.2) });

    const facade = (name, cx, cy, extra = {}) =>
      patchFacade(
        new THREE.MeshStandardMaterial({
          map: t[`facade_${name}_albedo`],
          normalMap: t[`facade_${name}_normal`],
          roughnessMap: t[`facade_${name}_orm`],
          metalnessMap: t[`facade_${name}_orm`],
          aoMap: t[`facade_${name}_orm`],
          roughness: 1,
          metalness: 1,
          vertexColors: true,
          ...extra,
        }),
        cx,
        cy
      );
    m.facade = {
      deco: facade('deco', 4, 4),
      glass: facade('glass', 8, 3, { envMapIntensity: 1.25 }),
      apartment: facade('apartment', 4, 4),
      office: facade('office', 8, 4, { envMapIntensity: 1.1 }),
      med: facade('med', 4, 4),
    };
    m.storefront = patchNightEmissive(
      new THREE.MeshStandardMaterial({
        map: t.storefront_albedo,
        normalMap: t.storefront_normal,
        roughnessMap: t.storefront_orm,
        metalnessMap: t.storefront_orm,
        roughness: 1,
        metalness: 1,
        emissiveMap: t.storefront_emit,
        emissive: new THREE.Color(1, 0.8, 0.58),
        emissiveIntensity: 0.55,
      }),
      0.03,
      1.0
    );

    m.bark = new THREE.MeshStandardMaterial({ map: t.palm_bark_albedo, normalMap: t.palm_bark_normal, roughness: 0.9 });
    m.frond = patchWind(
      new THREE.MeshStandardMaterial({ map: t.palm_frond, alphaTest: 0.45, alphaToCoverage: true, side: THREE.DoubleSide, roughness: 0.75, color: 0xe6f0d8 })
    );
    m.frondDepth = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking, map: t.palm_frond, alphaTest: 0.45, side: THREE.DoubleSide });

    m.metal = new THREE.MeshStandardMaterial({ color: 0x41474d, roughness: 0.42, metalness: 0.75 });
    m.paintedMetal = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.5, metalness: 0.35 });
    m.plastic = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.62, metalness: 0 });
    m.markings = new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.7,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    });
    m.markings.onBeforeCompile = (sh) => {
      // worn paint: fade lines with noise and let the asphalt show through
      sh.uniforms.uMacro = SHARED.macro;
      sh.vertexShader = sh.vertexShader
        .replace('void main() {', 'varying vec2 vWXZ;\nvoid main() {')
        .replace('#include <project_vertex>', '#include <project_vertex>\nvWXZ = (modelMatrix * vec4(transformed, 1.0)).xz;');
      injectUniforms(sh, 'varying vec2 vWXZ; uniform sampler2D uMacro;');
      sh.fragmentShader = sh.fragmentShader.replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        float wear = texture2D(uMacro, vWXZ * 0.21).b * 0.6 + texture2D(uMacro, vWXZ * 0.9).r * 0.4;
        diffuseColor.rgb = mix(vec3(0.21, 0.21, 0.22), diffuseColor.rgb, smoothstep(0.32, 0.52, wear));`
      );
    };
    m.markings.customProgramCacheKey = () => 'sb-markings';

    // lights: plain colours whose brightness is driven from the time of day
    m.lampGlass = new THREE.MeshBasicMaterial({ color: 0xffffff });
    m.neonOff = new THREE.Color(0.2, 0.2, 0.2);
    m.lightPool = new THREE.MeshBasicMaterial({
      map: makeRadialTexture(),
      color: new THREE.Color(1.0, 0.72, 0.42),
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -4,
      polygonOffsetUnits: -4,
    });
    m.signalLamp = new THREE.MeshBasicMaterial({ color: 0xffffff });
    m.beacon = new THREE.MeshBasicMaterial({ color: 0xff2a1a });
    m.glassPanel = new THREE.MeshStandardMaterial({ color: 0x9fb8c4, roughness: 0.05, metalness: 0.1, transparent: true, opacity: 0.35 });
  }

  /** Called every frame with the current night factor. */
  update(night) {
    const k = night;
    this.m.lampGlass.color.setRGB(0.55 + k * 3.2, 0.5 + k * 2.5, 0.42 + k * 1.5);
    this.m.lightPool.opacity = k * 0.34;
    const blink = 0.35 + 0.65 * (Math.sin(performance.now() * 0.004) > 0.2 ? 1 : 0);
    this.m.beacon.color.setRGB((0.4 + k * 4) * blink, 0.05 * blink, 0.03 * blink);
  }
}

function makeRadialTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const g = c.getContext('2d');
  const grd = g.createRadialGradient(64, 64, 0, 64, 64, 64);
  grd.addColorStop(0, 'rgba(255,255,255,1)');
  grd.addColorStop(0.35, 'rgba(255,255,255,0.55)');
  grd.addColorStop(0.7, 'rgba(255,255,255,0.15)');
  grd.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = grd;
  g.fillRect(0, 0, 128, 128);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
