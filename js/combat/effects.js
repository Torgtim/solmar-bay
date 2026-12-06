// Visual effects for combat: muzzle flashes, bullet tracers, impact particles,
// fire, smoke and explosions. Everything is pooled so firing never allocates.
import * as THREE from 'three';

const MAX_PARTICLES = 1400;
const MAX_TRACERS = 48;

function flashTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d');
  const grd = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  grd.addColorStop(0, 'rgba(255,255,240,1)');
  grd.addColorStop(0.25, 'rgba(255,210,120,0.9)');
  grd.addColorStop(1, 'rgba(255,120,20,0)');
  g.fillStyle = grd;
  g.fillRect(0, 0, 64, 64);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/** Points with per-particle size, colour and alpha (one system per blend mode). */
class ParticleSystem {
  constructor(scene, additive) {
    this.n = MAX_PARTICLES;
    this.pos = new Float32Array(this.n * 3);
    this.vel = new Float32Array(this.n * 3);
    this.col = new Float32Array(this.n * 3);
    this.alpha = new Float32Array(this.n);
    this.size = new Float32Array(this.n);
    this.life = new Float32Array(this.n);
    this.maxLife = new Float32Array(this.n);
    this.grow = new Float32Array(this.n);
    this.drag = new Float32Array(this.n);
    this.grav = new Float32Array(this.n);
    this.head = 0;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('color', new THREE.BufferAttribute(this.col, 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('alpha', new THREE.BufferAttribute(this.alpha, 1).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('size', new THREE.BufferAttribute(this.size, 1).setUsage(THREE.DynamicDrawUsage));
    g.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e6);
    const mat = new THREE.ShaderMaterial({
      uniforms: { uScale: { value: 400 } },
      vertexShader: `attribute float alpha; attribute float size; varying vec3 vC; varying float vA; uniform float uScale;
        void main() { vC = color; vA = alpha; vec4 mv = modelViewMatrix * vec4(position, 1.0);
        gl_PointSize = size * uScale / -mv.z; gl_Position = projectionMatrix * mv; if (alpha <= 0.0) gl_Position = vec4(2.0, 2.0, 2.0, 1.0); }`,
      fragmentShader: `varying vec3 vC; varying float vA;
        void main() { vec2 d = gl_PointCoord - 0.5; float r = dot(d, d) * 4.0; if (r > 1.0) discard;
        gl_FragColor = vec4(vC, vA * (1.0 - r) * (1.0 - r)); }`,
      vertexColors: true,
      transparent: true,
      depthWrite: false,
      blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
    });
    this.mat = mat;
    this.points = new THREE.Points(g, mat);
    this.points.frustumCulled = false;
    this.points.renderOrder = 2;
    scene.add(this.points);
  }

  emit(x, y, z, vx, vy, vz, r, gC, b, size, life, { grow = 0, drag = 0, grav = 0, alpha = 1 } = {}) {
    const i = this.head;
    this.head = (this.head + 1) % this.n;
    this.pos.set([x, y, z], i * 3);
    this.vel.set([vx, vy, vz], i * 3);
    this.col.set([r, gC, b], i * 3);
    this.size[i] = size;
    this.life[i] = life;
    this.maxLife[i] = life;
    this.grow[i] = grow;
    this.drag[i] = drag;
    this.grav[i] = grav;
    this.alpha[i] = alpha;
    this.baseAlpha = this.baseAlpha || new Float32Array(this.n);
    this.baseAlpha[i] = alpha;
  }

  update(dt, viewportH) {
    this.mat.uniforms.uScale.value = viewportH * 0.6;
    let any = false;
    for (let i = 0; i < this.n; i++) {
      if (this.life[i] <= 0) continue;
      any = true;
      this.life[i] -= dt;
      if (this.life[i] <= 0) {
        this.alpha[i] = 0;
        continue;
      }
      const k = Math.exp(-this.drag[i] * dt);
      const j = i * 3;
      this.vel[j] *= k;
      this.vel[j + 1] = this.vel[j + 1] * k - this.grav[i] * dt;
      this.vel[j + 2] *= k;
      this.pos[j] += this.vel[j] * dt;
      this.pos[j + 1] += this.vel[j + 1] * dt;
      this.pos[j + 2] += this.vel[j + 2] * dt;
      this.size[i] += this.grow[i] * dt;
      const t = this.life[i] / this.maxLife[i];
      this.alpha[i] = this.baseAlpha[i] * Math.min(1, t * 2.5);
    }
    if (any || this.dirty) {
      const g = this.points.geometry;
      g.attributes.position.needsUpdate = true;
      g.attributes.color.needsUpdate = true;
      g.attributes.alpha.needsUpdate = true;
      g.attributes.size.needsUpdate = true;
    }
    this.dirty = any;
  }
}

export class Effects {
  constructor(game) {
    this.game = game;
    const scene = game.scene;
    this.glow = new ParticleSystem(scene, true);
    this.smoke = new ParticleSystem(scene, false);

    // tracers: thin additive line segments
    this.trPos = new Float32Array(MAX_TRACERS * 6);
    this.trCol = new Float32Array(MAX_TRACERS * 6);
    this.trLife = new Float32Array(MAX_TRACERS);
    this.trHead = 0;
    const tg = new THREE.BufferGeometry();
    tg.setAttribute('position', new THREE.BufferAttribute(this.trPos, 3).setUsage(THREE.DynamicDrawUsage));
    tg.setAttribute('color', new THREE.BufferAttribute(this.trCol, 3).setUsage(THREE.DynamicDrawUsage));
    tg.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e6);
    this.tracers = new THREE.LineSegments(tg, new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false }));
    this.tracers.frustumCulled = false;
    scene.add(this.tracers);

    // muzzle flashes (pooled sprites) + one shared flash light
    const tex = flashTexture();
    this.flashes = [];
    for (let i = 0; i < 8; i++) {
      const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, color: 0xffffff }));
      s.visible = false;
      s.life = 0;
      scene.add(s);
      this.flashes.push(s);
    }
    this.flashLight = new THREE.PointLight(0xffb060, 0, 9, 2);
    scene.add(this.flashLight);
    this.boomLight = new THREE.PointLight(0xff8a3a, 0, 40, 2);
    scene.add(this.boomLight);
    this.flashHead = 0;
    this.burning = new Set();
  }

  muzzle(pos, dir, big = false) {
    const s = this.flashes[this.flashHead];
    this.flashHead = (this.flashHead + 1) % this.flashes.length;
    s.position.copy(pos).addScaledVector(dir, 0.08);
    s.scale.setScalar(big ? 0.7 : 0.45);
    s.material.rotation = Math.random() * 6;
    s.visible = true;
    s.life = 0.05;
    this.flashLight.position.copy(pos);
    this.flashLight.intensity = big ? 22 : 14;
    this.flashLight.life = 0.06;
    for (let i = 0; i < 3; i++) {
      this.smoke.emit(pos.x, pos.y, pos.z, dir.x * 1.5 + rnd(0.3), dir.y * 1.5 + 0.3, dir.z * 1.5 + rnd(0.3), 0.75, 0.75, 0.75, 0.12, 0.7, { grow: 0.5, drag: 3, alpha: 0.25 });
    }
  }

  tracer(a, b) {
    const i = this.trHead;
    this.trHead = (this.trHead + 1) % MAX_TRACERS;
    // only draw the far part so the line does not start inside the gun
    const d = b.clone().sub(a);
    const len = d.length();
    const start = a.clone().addScaledVector(d, Math.min(0.9, 1.5 / Math.max(len, 0.01)));
    this.trPos.set([start.x, start.y, start.z, b.x, b.y, b.z], i * 6);
    this.trLife[i] = 0.07;
    this.trCol.set([1, 0.85, 0.55, 0.4, 0.3, 0.15], i * 6);
  }

  /** kind: 'concrete' | 'metal' | 'flesh' | 'water' | 'sand' */
  impact(p, normal, kind) {
    const n = normal || { x: 0, y: 1, z: 0 };
    if (kind === 'flesh') {
      for (let i = 0; i < 9; i++) this.smoke.emit(p.x, p.y, p.z, n.x * 1.5 + rnd(1.6), n.y * 1.5 + rnd(1.6) + 0.6, n.z * 1.5 + rnd(1.6), 0.45, 0.02, 0.02, 0.07, 0.45, { grav: 6, drag: 2, alpha: 0.9 });
      return;
    }
    if (kind === 'water') {
      for (let i = 0; i < 12; i++) this.smoke.emit(p.x, p.y, p.z, rnd(0.8), 2 + Math.random() * 3, rnd(0.8), 0.9, 0.95, 1, 0.1, 0.7, { grav: 9, alpha: 0.8 });
      return;
    }
    const dust = kind === 'sand' ? [0.8, 0.72, 0.55] : [0.62, 0.6, 0.57];
    for (let i = 0; i < 5; i++) this.smoke.emit(p.x, p.y, p.z, n.x * 1.2 + rnd(0.6), n.y * 1.2 + rnd(0.6), n.z * 1.2 + rnd(0.6), dust[0], dust[1], dust[2], 0.12, 0.6, { grow: 0.6, drag: 3, alpha: 0.5 });
    const sparks = kind === 'metal' ? 10 : 4;
    for (let i = 0; i < sparks; i++) this.glow.emit(p.x, p.y, p.z, n.x * 4 + rnd(4), n.y * 4 + rnd(3) + 1, n.z * 4 + rnd(4), 1, 0.7, 0.3, 0.035, 0.18 + Math.random() * 0.2, { grav: 9 });
  }

  explosion(p) {
    for (let i = 0; i < 70; i++) {
      const v = 3 + Math.random() * 9;
      const a = Math.random() * Math.PI * 2;
      const u = Math.random();
      this.glow.emit(p.x, p.y + 0.5, p.z, Math.cos(a) * v * (1 - u * 0.5), u * v + 1, Math.sin(a) * v * (1 - u * 0.5), 1, 0.55 + Math.random() * 0.3, 0.15, 0.6 + Math.random() * 0.7, 0.5 + Math.random() * 0.5, { grow: 1.5, drag: 3.5, grav: -1 });
    }
    for (let i = 0; i < 40; i++) {
      const a = Math.random() * Math.PI * 2;
      this.smoke.emit(p.x + rnd(1.5), p.y + 0.5 + Math.random() * 2, p.z + rnd(1.5), Math.cos(a) * 3, 2 + Math.random() * 4, Math.sin(a) * 3, 0.12, 0.11, 0.1, 1.0, 3 + Math.random() * 2, { grow: 2.2, drag: 1.3, grav: -0.4, alpha: 0.8 });
    }
    for (let i = 0; i < 30; i++) this.glow.emit(p.x, p.y + 0.5, p.z, rnd(18), Math.random() * 14, rnd(18), 1, 0.8, 0.4, 0.05, 1.2, { grav: 12, drag: 0.5 });
    this.boomLight.position.set(p.x, p.y + 2, p.z);
    this.boomLight.intensity = 400;
    this.boomLight.life = 0.5;
  }

  /** Keep a vehicle smoking / burning while it is wrecked. */
  burn(vehicle) {
    this.burning.add(vehicle);
  }

  update(dt) {
    const h = this.game.renderer.r.domElement.height;
    for (const s of this.flashes) {
      if (!s.visible) continue;
      s.life -= dt;
      if (s.life <= 0) s.visible = false;
    }
    for (const l of [this.flashLight, this.boomLight]) {
      if (l.intensity <= 0) continue;
      l.life -= dt;
      l.intensity = l.life > 0 ? l.intensity * Math.exp(-dt * (l === this.boomLight ? 5 : 30)) : 0;
    }
    let tracersLive = false;
    for (let i = 0; i < MAX_TRACERS; i++) {
      if (this.trLife[i] <= 0) continue;
      this.trLife[i] -= dt;
      tracersLive = true;
      if (this.trLife[i] <= 0) this.trPos.fill(0, i * 6, i * 6 + 6);
    }
    if (tracersLive || this.trDirty) {
      this.tracers.geometry.attributes.position.needsUpdate = true;
      this.tracers.geometry.attributes.color.needsUpdate = true;
    }
    this.trDirty = tracersLive;
    // wrecked cars: smoke and flames from the engine bay
    for (const v of this.burning) {
      if (!v.root.parent) {
        this.burning.delete(v);
        continue;
      }
      v.burnEmit = (v.burnEmit || 0) - dt;
      if (v.burnEmit > 0) continue;
      v.burnEmit = 0.06;
      const p = v.toWorld(new THREE.Vector3(rnd(0.4), 0.9, v.spec.length * 0.3));
      this.smoke.emit(p.x, p.y, p.z, rnd(0.4), 1.6, rnd(0.4), 0.1, 0.1, 0.1, 0.6, 2.5, { grow: 1.2, drag: 0.6, alpha: 0.55 });
      if (v.health <= 0) this.glow.emit(p.x, p.y, p.z, rnd(0.3), 1.5, rnd(0.3), 1, 0.5, 0.12, 0.45, 0.5, { grow: 0.4, drag: 1 });
    }
    this.glow.update(dt, h);
    this.smoke.update(dt, h);
  }
}

function rnd(a) {
  return (Math.random() - 0.5) * 2 * a;
}
