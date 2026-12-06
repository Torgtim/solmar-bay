// WebGL renderer with a quality-dependent post-processing chain (MSAA, bloom,
// ambient occlusion, filmic tone mapping, colour grade) and dynamic resolution
// that keeps the frame rate steady on phones.
import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { GTAOPass } from 'three/addons/postprocessing/GTAOPass.js';

const GradeShader = {
  uniforms: {
    tDiffuse: { value: null },
    uVignette: { value: 0.32 },
    uSat: { value: 1.1 },
    uContrast: { value: 1.05 },
    uTime: { value: 0 },
    uGrain: { value: 0.018 },
  },
  vertexShader: /* glsl */ `varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse; uniform float uVignette; uniform float uSat; uniform float uContrast; uniform float uTime; uniform float uGrain;
    varying vec2 vUv;
    float rnd(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233)) + uTime) * 43758.5453); }
    void main() {
      vec3 c = texture2D(tDiffuse, vUv).rgb;
      float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
      c = mix(vec3(l), c, uSat);
      c = (c - 0.5) * uContrast + 0.5;
      // gentle warm highlights / cool shadows
      c += vec3(0.012, 0.004, -0.01) * smoothstep(0.4, 1.0, l) + vec3(-0.006, 0.0, 0.012) * (1.0 - smoothstep(0.0, 0.35, l));
      vec2 d = vUv - 0.5;
      c *= 1.0 - uVignette * dot(d, d) * 1.6;
      c += (rnd(vUv * 731.0) - 0.5) * uGrain;
      gl_FragColor = vec4(clamp(c, 0.0, 1.0), 1.0);
    }`,
};

export class GameRenderer {
  constructor(canvas, settings, quality) {
    this.settings = settings;
    this.q = quality;
    this.r = new THREE.WebGLRenderer({ canvas, antialias: !quality.post, powerPreference: 'high-performance', stencil: false, alpha: false });
    this.r.outputColorSpace = THREE.SRGBColorSpace;
    this.r.toneMapping = THREE.ACESFilmicToneMapping;
    this.r.toneMappingExposure = 0.9;
    this.r.info.autoReset = false;
    this.r.shadowMap.enabled = quality.shadows;
    this.r.shadowMap.type = THREE.PCFShadowMap;
    this.dyn = 1;
    this.ema = 1 / 60;
    this.slowTime = 0;
    this.fastTime = 0;
    this.composer = null;
    this.scaleLabel = '';
    this.resize = this.resize.bind(this);
    window.addEventListener('resize', this.resize);
    window.addEventListener('orientationchange', () => setTimeout(this.resize, 250));
  }

  setup(scene, camera) {
    this.scene = scene;
    this.camera = camera;
    const q = this.q;
    if (q.post) {
      const rt = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, samples: q.msaa || 0 });
      this.composer = new EffectComposer(this.r, rt);
      this.composer.addPass(new RenderPass(scene, camera));
      if (q.ao) {
        this.gtao = new GTAOPass(scene, camera, 1, 1);
        this.gtao.blendIntensity = 0.85;
        this.gtao.updateGtaoMaterial({ radius: 0.5, distanceExponent: 1.5, thickness: 1.2, scale: 1.0 });
        this.composer.addPass(this.gtao);
      }
      if (q.bloom) {
        this.bloom = new UnrealBloomPass(new THREE.Vector2(256, 256), 0.22, 0.45, 1.0);
        this.composer.addPass(this.bloom);
      }
      this.composer.addPass(new OutputPass());
      this.grade = new ShaderPass(GradeShader);
      this.composer.addPass(this.grade);
    }
    this.resize();
  }

  get pixelRatio() {
    return Math.min(window.devicePixelRatio || 1, this.q.maxDpr) * this.settings.get('renderScale') * this.dyn;
  }

  resize() {
    const w = window.innerWidth;
    const h = window.innerHeight;
    const pr = this.pixelRatio;
    this.r.setPixelRatio(pr);
    this.r.setSize(w, h, false);
    if (this.camera) {
      this.camera.aspect = w / h;
      this.camera.updateProjectionMatrix();
    }
    if (this.composer) {
      this.composer.setPixelRatio(pr);
      this.composer.setSize(w, h);
      if (this.bloom) this.bloom.resolution.set(Math.round((w * pr) / 2), Math.round((h * pr) / 2));
    }
    this.scaleLabel = `${Math.round(w * pr)}×${Math.round(h * pr)}`;
  }

  /** Adjusts resolution to hold ~60 fps (or ~30 on very slow devices). */
  adapt(dt) {
    if (!this.settings.get('dynamicRes')) {
      if (this.dyn !== 1) {
        this.dyn = 1;
        this.resize();
      }
      return;
    }
    this.ema += (dt - this.ema) * 0.05;
    const target = 1 / 55;
    if (this.ema > target * 1.12) {
      this.slowTime += dt;
      this.fastTime = 0;
    } else if (this.ema < target * 0.8) {
      this.fastTime += dt;
      this.slowTime = 0;
    } else {
      this.slowTime = 0;
      this.fastTime = 0;
    }
    if (this.slowTime > 1.2 && this.dyn > 0.55) {
      this.dyn = Math.max(0.55, this.dyn - 0.1);
      this.slowTime = 0;
      this.resize();
    } else if (this.fastTime > 4 && this.dyn < 1) {
      this.dyn = Math.min(1, this.dyn + 0.05);
      this.fastTime = 0;
      this.resize();
    }
  }

  render(dt, night = 0) {
    this.r.info.reset();
    if (this.bloom) {
      this.bloom.strength = 0.14 + night * 0.22;
      this.bloom.threshold = 2.6 - night * 1.4;
    }
    if (this.grade) this.grade.uniforms.uTime.value = (this.grade.uniforms.uTime.value + dt) % 100;
    if (this.composer) this.composer.render(dt);
    else this.r.render(this.scene, this.camera);
  }
}
