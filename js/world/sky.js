// Time of day: physically based sky with clouds, sun/moon light with a shadow
// map that follows the player, stars, fog matched to the horizon colour and an
// environment map regenerated from the sky for realistic reflections.
import * as THREE from 'three';
import { Sky } from 'three/addons/objects/Sky.js';
import { SHARED } from '../shared.js';
import { clamp, lerp, smoothstep, RNG } from '../utils.js';

const SUNRISE = 6.6;
const SUNSET = 19.9;

// --- JS port of the Preetham sky (same maths as Sky.js) to colour the fog
const TOTAL_RAYLEIGH = [5.804542996261093e-6, 1.3562911419845635e-5, 3.0265902468824876e-5];
const MIE_CONST = [1.8399918514433978e14, 2.7798023919660528e14, 4.0790479543861094e14];
function skyRadiance(dir, sun, p, out) {
  const sunE = 1000 * Math.max(0, 1 - Math.exp(-((1.6110731556870734 - Math.acos(clamp(sun.y, -1, 1))) / 1.5)));
  const c = 0.2 * p.turbidity * 10e-18;
  const zenith = Math.acos(Math.max(0, dir.y));
  const inv = 1 / (Math.cos(zenith) + 0.15 * Math.pow(93.885 - (zenith * 180) / Math.PI, -1.253));
  const cosT = dir.x * sun.x + dir.y * sun.y + dir.z * sun.z;
  const rPhase = (3 / (16 * Math.PI)) * (1 + Math.pow(cosT * 0.5 + 0.5, 2));
  const g = p.mieDirectionalG;
  const mPhase = (1 / (4 * Math.PI)) * ((1 - g * g) / Math.pow(1 - 2 * g * cosT + g * g, 1.5));
  const extra = [0, 0.0003, 0.00075];
  for (let i = 0; i < 3; i++) {
    const bR = TOTAL_RAYLEIGH[i] * p.rayleigh;
    const bM = 0.434 * c * MIE_CONST[i] * p.mieCoefficient;
    const fex = Math.exp(-(bR * 8.4e3 * inv + bM * 1.25e3 * inv));
    const ratio = (bR * rPhase + bM * mPhase) / (bR + bM);
    let lin = Math.pow(sunE * ratio * (1 - fex), 1.5);
    lin *= lerp(1, Math.pow(sunE * ratio * fex, 0.5), clamp(Math.pow(1 - sun.y, 5), 0, 1));
    out[i] = (lin + 0.1 * fex) * 0.04 + extra[i];
  }
  return out;
}

export class TimeOfDay {
  constructor({ scene, renderer, quality }) {
    this.scene = scene;
    this.renderer = renderer;
    this.quality = quality;
    this.hours = 17.5;
    this.scale = 1; // 1 = 48 minute day
    this.elapsed = 0;
    this.sunDir = new THREE.Vector3();
    this.moonDir = new THREE.Vector3();
    this.lightDir = new THREE.Vector3();
    this.night = 0;

    this.params = { turbidity: 4.5, rayleigh: 1.5, mieCoefficient: 0.0045, mieDirectionalG: 0.8 };
    this.sky = new Sky();
    this.sky.scale.setScalar(3000);
    // the Preetham sky is very bright in absolute terms; scale it so the sun
    // (a real directional light) dominates like it does outdoors
    this.skyScale = 0.22;
    this.sky.material.uniforms.uSkyScale = { value: this.skyScale };
    this.sky.material.fragmentShader = this.sky.material.fragmentShader
      .replace('uniform float time;', 'uniform float time;\nuniform float uSkyScale;')
      .replace('gl_FragColor = vec4( texColor, 1.0 );', 'gl_FragColor = vec4( texColor * uSkyScale + uNightSky * (0.35 + 0.65 * max(direction.y, 0.0)) * vec3(0.18, 0.3, 0.75) + uNightSky * (1.0 - smoothstep(0.0, 0.25, direction.y)) * vec3(0.35, 0.3, 0.32), 1.0 );');
    this.sky.material.fragmentShader = this.sky.material.fragmentShader.replace('uniform float uSkyScale;', 'uniform float uSkyScale;\nuniform float uNightSky;');
    this.sky.material.uniforms.uNightSky = { value: 0 };
    this.sky.frustumCulled = false;
    const u = this.sky.material.uniforms;
    u.cloudCoverage.value = 0.34;
    u.cloudDensity.value = 0.55;
    u.cloudElevation.value = 0.55;
    u.cloudScale.value = 0.00024;
    u.cloudSpeed.value = 0.00004;
    scene.add(this.sky);

    this.sun = new THREE.DirectionalLight(0xffffff, 3);
    this.sun.castShadow = quality.shadows;
    if (quality.shadows) {
      const s = this.sun.shadow;
      s.mapSize.set(quality.shadowSize, quality.shadowSize);
      s.bias = -0.00006;
      s.normalBias = 0.02 * (quality.shadowRange / 70);
      s.radius = 1.6;
      const c = s.camera;
      c.left = c.bottom = -quality.shadowRange;
      c.right = c.top = quality.shadowRange;
      c.near = 150;
      c.far = 560;
      c.updateProjectionMatrix();
    }
    scene.add(this.sun, this.sun.target);
    this.hemi = new THREE.HemisphereLight(0x9bbbe0, 0x4a4136, 0.3);
    scene.add(this.hemi);

    this.fogColor = new THREE.Color();
    scene.fog = new THREE.FogExp2(0xa0b0c0, 0.0006);

    this.buildStars();
    this.buildMoon();

    // environment map from the sky + a fake city ring so cars reflect buildings
    this.pmrem = new THREE.PMREMGenerator(renderer);
    this.envScene = new THREE.Scene();
    this.envGround = new THREE.MeshBasicMaterial({ color: 0x333333 });
    const g = new THREE.Mesh(new THREE.CircleGeometry(1500, 32).rotateX(-Math.PI / 2), this.envGround);
    g.position.y = -1.5;
    this.envScene.add(g);
    this.envCity = new THREE.MeshBasicMaterial({ color: 0x555555 });
    this.envWindows = new THREE.MeshBasicMaterial({ color: 0x000000 });
    const rng = new RNG(9);
    for (let i = 0; i < 46; i++) {
      const a = (i / 46) * Math.PI * 2 + rng.range(-0.05, 0.05);
      const r = rng.range(260, 420);
      const h = rng.range(15, 110);
      const w = rng.range(20, 55);
      const b = new THREE.Mesh(new THREE.BoxGeometry(w, h, w), this.envCity);
      b.position.set(Math.cos(a) * r, h / 2 - 1.5, Math.sin(a) * r);
      b.rotation.y = -a;
      this.envScene.add(b);
      const win = new THREE.Mesh(new THREE.PlaneGeometry(w * 0.8, h * 0.8), this.envWindows);
      win.position.set(Math.cos(a) * (r - w / 2 - 0.5), h / 2 - 1.5, Math.sin(a) * (r - w / 2 - 0.5));
      win.lookAt(0, h / 2, 0);
      this.envScene.add(win);
    }
    this.envTarget = null;
    this.lastEnvSun = new THREE.Vector3(9, 9, 9);
    this.envTimer = 0;
    this._rad = [0, 0, 0];
    this._acc = [0, 0, 0];
    this._d = new THREE.Vector3();
  }

  buildStars() {
    const rng = new RNG(3);
    const n = 2600;
    const pos = new Float32Array(n * 3);
    const colr = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) {
      const y = rng.range(-0.05, 1);
      const a = rng.range(0, Math.PI * 2);
      const r = Math.sqrt(1 - y * y);
      pos.set([Math.cos(a) * r * 2700, y * 2700, Math.sin(a) * r * 2700], i * 3);
      const b = Math.pow(rng.next(), 3) * 0.9 + 0.1;
      const tint = rng.next();
      colr.set([b * (tint > 0.8 ? 1 : 0.85), b * 0.9, b * (tint < 0.2 ? 0.7 : 1)], i * 3);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('color', new THREE.BufferAttribute(colr, 3));
    this.starMat = new THREE.PointsMaterial({ size: 1.6, sizeAttenuation: false, vertexColors: true, transparent: true, opacity: 0, depthWrite: false, fog: false });
    this.stars = new THREE.Points(g, this.starMat);
    this.stars.frustumCulled = false;
    this.stars.renderOrder = -2;
    this.scene.add(this.stars);
  }

  buildMoon() {
    const c = document.createElement('canvas');
    c.width = c.height = 128;
    const g = c.getContext('2d');
    const grd = g.createRadialGradient(64, 64, 20, 64, 64, 64);
    grd.addColorStop(0, 'rgba(255,255,255,0.35)');
    grd.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = grd;
    g.fillRect(0, 0, 128, 128);
    g.beginPath();
    g.arc(64, 64, 22, 0, Math.PI * 2);
    g.fillStyle = '#f4f1e6';
    g.fill();
    const rng = new RNG(4);
    for (let i = 0; i < 14; i++) {
      g.beginPath();
      g.arc(64 + rng.range(-14, 14), 64 + rng.range(-14, 14), rng.range(2, 5), 0, Math.PI * 2);
      g.fillStyle = 'rgba(170,170,160,0.35)';
      g.fill();
    }
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    this.moon = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true, depthWrite: false, fog: false, opacity: 0 }));
    this.moon.scale.setScalar(150);
    this.moon.frustumCulled = false;
    this.scene.add(this.moon);
  }

  setTime(h) {
    this.hours = ((h % 24) + 24) % 24;
    this.envTimer = 0;
    this.lastEnvSun.set(9, 9, 9);
  }

  get clockText() {
    const h = Math.floor(this.hours);
    const m = Math.floor((this.hours - h) * 60);
    return String(h).padStart(2, '0') + ':' + String(m).padStart(2, '0');
  }

  computeSun() {
    let t = (this.hours - SUNRISE) / (SUNSET - SUNRISE);
    if (this.hours < SUNRISE) t = -(SUNRISE - this.hours) / (24 - (SUNSET - SUNRISE));
    else if (this.hours > SUNSET) t = 1 + (this.hours - SUNSET) / (24 - (SUNSET - SUNRISE));
    const ang = t * Math.PI;
    const tilt = THREE.MathUtils.degToRad(70);
    this.sunDir.set(Math.cos(ang), Math.sin(ang) * Math.sin(tilt), Math.sin(ang) * Math.cos(tilt)).normalize();
    this.moonDir.set(-this.sunDir.x * 0.7, Math.max(0.35, -this.sunDir.y), -0.45).normalize();
  }

  update(dt, focus, camera) {
    this.elapsed += dt;
    this.hours = (this.hours + (dt * this.scale * 24) / (48 * 60)) % 24;
    this.computeSun();
    const sy = this.sunDir.y;
    const day = smoothstep(-0.04, 0.12, sy);
    this.night = 1 - smoothstep(-0.1, 0.08, sy);
    SHARED.night.value = this.night;
    SHARED.sunDir.value.copy(this.sunDir);
    // fewer windows are lit late at night
    const late = this.hours > 1 && this.hours < 5.5 ? 0.25 : this.hours >= 5.5 && this.hours < 7 ? 0.35 : 0.5;
    SHARED.litFrac.value = late;

    const u = this.sky.material.uniforms;
    const p = this.params;
    p.rayleigh = lerp(2.6, 1.4, smoothstep(0.0, 0.35, sy));
    p.turbidity = lerp(6.5, 4.0, smoothstep(0.0, 0.4, sy));
    u.turbidity.value = p.turbidity;
    u.rayleigh.value = p.rayleigh;
    u.mieCoefficient.value = p.mieCoefficient;
    u.mieDirectionalG.value = p.mieDirectionalG;
    u.sunPosition.value.copy(this.sunDir);
    u.time.value = this.elapsed;
    u.uNightSky.value = 0.018 * this.night;

    // sun / moon light
    const moonish = sy < -0.03;
    this.lightDir.copy(moonish ? this.moonDir : this.sunDir);
    if (!moonish && sy < 0.06) this.lightDir.y = Math.max(this.lightDir.y, 0.06); // keep shadows sane at the horizon
    this.lightDir.normalize();
    const warm = smoothstep(0.0, 0.42, sy);
    if (moonish) {
      this.sun.color.setRGB(0.55, 0.65, 1.0);
      this.sun.intensity = 0.35 * smoothstep(-0.03, -0.16, sy);
    } else {
      this.sun.color.setRGB(1.0, lerp(0.5, 0.95, warm), lerp(0.26, 0.86, warm));
      this.sun.intensity = day * lerp(2.6, 5.4, smoothstep(0.04, 0.55, sy));
    }
    this.hemi.color.setRGB(lerp(0.12, 0.62, day), lerp(0.16, 0.74, day), lerp(0.32, 0.92, day));
    this.hemi.groundColor.setRGB(lerp(0.05, 0.32, day), lerp(0.05, 0.27, day), lerp(0.07, 0.22, day));
    this.hemi.intensity = lerp(0.75, 0.1, day);
    this.scene.environmentIntensity = lerp(0.6, 1.0, day);
    this.renderer.toneMappingExposure = lerp(1.12, 0.86, smoothstep(-0.05, 0.4, sy)) * (1 + 0.12 * (1 - warm) * day);

    // fog matches the horizon around the viewer
    const acc = this._acc;
    acc[0] = acc[1] = acc[2] = 0;
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2;
      this._d.set(Math.cos(a), 0.035, Math.sin(a)).normalize();
      skyRadiance(this._d, this.sunDir, p, this._rad);
      acc[0] += this._rad[0] / 8;
      acc[1] += this._rad[1] / 8;
      acc[2] += this._rad[2] / 8;
    }
    const nightFog = [0.012 / 0.22, 0.018 / 0.22, 0.035 / 0.22];
    for (let i = 0; i < 3; i++) acc[i] = Math.max(acc[i], nightFog[i] * this.night);
    const k = this.skyScale;
    this.fogColor.setRGB(acc[0] * 0.92 * k, acc[1] * 0.95 * k, acc[2] * k);
    this.scene.fog.color.copy(this.fogColor);
    this.scene.fog.density = lerp(0.00095, 0.00062, day);

    // stars + moon
    this.starMat.opacity = smoothstep(-0.02, -0.2, sy);
    this.stars.position.copy(camera.position);
    this.moon.material.opacity = smoothstep(0.05, -0.12, sy) * 0.95;
    this.moon.position.copy(camera.position).addScaledVector(this.moonDir, 2600);

    // shadow camera follows the focus point, snapped to texels to avoid shimmer
    if (focus) this.placeLight(focus);

    // environment map refresh
    this.envTimer -= dt;
    if (this.envTimer <= 0 && (this.lastEnvSun.distanceToSquared(this.sunDir) > 0.0004 || this.envTimer < -20)) {
      this.refreshEnv();
    }
  }

  placeLight(focus) {
    const d = this.lightDir;
    const q = this.quality;
    const range = q.shadowRange || 60;
    const texel = (range * 2) / (q.shadowSize || 1024);
    const up = Math.abs(d.y) > 0.99 ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(0, 1, 0);
    const right = new THREE.Vector3().crossVectors(up, d).normalize();
    const upv = new THREE.Vector3().crossVectors(d, right);
    const x = Math.round(focus.dot(right) / texel) * texel;
    const y = Math.round(focus.dot(upv) / texel) * texel;
    const z = focus.dot(d);
    const snapped = new THREE.Vector3().addScaledVector(right, x).addScaledVector(upv, y).addScaledVector(d, z);
    this.sun.target.position.copy(snapped);
    this.sun.position.copy(snapped).addScaledVector(d, 350);
    this.sun.target.updateMatrixWorld();
  }

  refreshEnv() {
    this.envTimer = this.quality.envSize <= 64 ? 6 : 3;
    this.lastEnvSun.copy(this.sunDir);
    const day = smoothstep(-0.04, 0.2, this.sunDir.y);
    const sunset = 1 - smoothstep(0.0, 0.3, this.sunDir.y);
    this.envGround.color.setRGB(lerp(0.004, 0.06, day), lerp(0.004, 0.058, day), lerp(0.006, 0.055, day));
    this.envCity.color.setRGB(lerp(0.01, 0.16 + sunset * 0.08, day), lerp(0.012, 0.15 + sunset * 0.03, day), lerp(0.02, 0.15, day));
    this.envWindows.color.setRGB(this.night * 0.9, this.night * 0.65, this.night * 0.35);
    const parent = this.sky.parent;
    this.envScene.add(this.sky);
    const target = this.pmrem.fromScene(this.envScene, 0, 1, 2500, { size: this.quality.envSize });
    parent.add(this.sky);
    if (this.envTarget) this.envTarget.dispose();
    this.envTarget = target;
    this.scene.environment = target.texture;
  }
}
