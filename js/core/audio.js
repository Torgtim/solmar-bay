// Procedural sound with the Web Audio API: engine (follows RPM and throttle),
// tyre squeal, wind, ocean surf, city hum, footsteps, doors, crashes and horn.
// No audio files are needed.

export class AudioEngine {
  constructor(settings) {
    this.settings = settings;
    this.ctx = null;
    this.ready = false;
  }

  init() {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') this.ctx.resume();
      return;
    }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    const ctx = (this.ctx = new AC());
    this.master = ctx.createGain();
    this.master.gain.value = this.settings.get('volume');
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -14;
    comp.ratio.value = 4;
    this.master.connect(comp).connect(ctx.destination);

    this.white = this.noiseBuffer('white');
    this.pink = this.noiseBuffer('pink');
    this.brown = this.noiseBuffer('brown');

    // engine
    const e = (this.eng = {});
    e.out = ctx.createGain();
    e.out.gain.value = 0;
    e.filter = ctx.createBiquadFilter();
    e.filter.type = 'lowpass';
    e.filter.Q.value = 0.8;
    const shaper = ctx.createWaveShaper();
    shaper.curve = this.softClip(2.2);
    e.pre = ctx.createGain();
    e.pre.gain.value = 0.6;
    e.pre.connect(shaper).connect(e.filter).connect(e.out).connect(this.master);
    e.o1 = this.osc('sawtooth', 60, 0.5, e.pre);
    e.o2 = this.osc('sawtooth', 30, 0.55, e.pre);
    e.o3 = this.osc('triangle', 120, 0.25, e.pre);
    e.pulse = ctx.createGain();
    e.pulse.gain.value = 0.25;
    const lfo = this.osc('sine', 30, 0.18, e.pulse.gain);
    e.lfo = lfo;
    e.intake = this.noise(this.pink, 'bandpass', 900, 1.2, 0, this.master);

    // tyres, wind, surf, city
    this.tyre = this.noise(this.white, 'bandpass', 1150, 6, 0, this.master);
    this.wind = this.noise(this.pink, 'lowpass', 700, 0.7, 0, this.master);
    this.surf = this.noise(this.brown, 'lowpass', 520, 0.6, 0, this.master);
    this.surfHiss = this.noise(this.pink, 'highpass', 2500, 0.5, 0, this.master);
    this.city = this.noise(this.brown, 'lowpass', 180, 0.5, 0.05, this.master);

    // horn
    this.hornGain = ctx.createGain();
    this.hornGain.gain.value = 0;
    const hf = ctx.createBiquadFilter();
    hf.type = 'lowpass';
    hf.frequency.value = 2400;
    this.hornGain.connect(hf).connect(this.master);
    this.osc('square', 415, 0.25, this.hornGain);
    this.osc('square', 520, 0.2, this.hornGain);

    // police siren (wail), level set every frame from the nearest patrol car
    this.sirenGain = ctx.createGain();
    this.sirenGain.gain.value = 0;
    const sf = ctx.createBiquadFilter();
    sf.type = 'lowpass';
    sf.frequency.value = 3000;
    this.sirenGain.connect(sf).connect(this.master);
    this.siren = this.osc('square', 700, 0.2, this.sirenGain);
    this.siren2 = this.osc('sawtooth', 703, 0.12, this.sirenGain);

    this.t = 0;
    this.ready = true;
  }

  noiseBuffer(kind) {
    const len = this.ctx.sampleRate * 2;
    const buf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
    const d = buf.getChannelData(0);
    let b0 = 0, b1 = 0, b2 = 0, last = 0;
    for (let i = 0; i < len; i++) {
      const w = Math.random() * 2 - 1;
      if (kind === 'white') d[i] = w;
      else if (kind === 'pink') {
        b0 = 0.99765 * b0 + w * 0.099046;
        b1 = 0.963 * b1 + w * 0.2965164;
        b2 = 0.57 * b2 + w * 1.0526913;
        d[i] = (b0 + b1 + b2 + w * 0.1848) * 0.2;
      } else {
        last = (last + 0.02 * w) / 1.02;
        d[i] = last * 3.5;
      }
    }
    return buf;
  }

  softClip(k) {
    const n = 1024;
    const c = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const x = (i / (n - 1)) * 2 - 1;
      c[i] = Math.tanh(k * x) / Math.tanh(k);
    }
    return c;
  }

  osc(type, freq, gain, dest) {
    const o = this.ctx.createOscillator();
    o.type = type;
    o.frequency.value = freq;
    const g = this.ctx.createGain();
    g.gain.value = gain;
    o.connect(g).connect(dest);
    o.start();
    o.g = g;
    return o;
  }

  noise(buf, type, freq, q, gain, dest) {
    const src = this.ctx.createBufferSource();
    src.buffer = buf;
    src.loop = true;
    const f = this.ctx.createBiquadFilter();
    f.type = type;
    f.frequency.value = freq;
    f.Q.value = q;
    const g = this.ctx.createGain();
    g.gain.value = gain;
    src.connect(f).connect(g).connect(dest);
    src.start(0, Math.random() * 1.5);
    return { src, f, g };
  }

  setVolume(v) {
    if (this.master) this.master.gain.setTargetAtTime(v, this.ctx.currentTime, 0.05);
  }

  /** s: { driving, rpm, redline, throttle, speed, slip, surf (0..1), horn, paused } */
  update(dt, s) {
    if (!this.ready) return;
    const now = this.ctx.currentTime;
    const T = (p, v, tc = 0.06) => p.setTargetAtTime(v, now, tc);
    this.t += dt;
    const e = this.eng;
    const on = s.driving && !s.paused ? 1 : 0;
    const rpm = s.rpm || 900;
    const fire = (rpm / 60) * 4; // V8 firing frequency
    T(e.o1.frequency, fire, 0.03);
    T(e.o2.frequency, fire * 0.5, 0.03);
    T(e.o3.frequency, fire * 2.01, 0.03);
    T(e.lfo.frequency, fire * 0.5, 0.03);
    const load = s.throttle || 0;
    T(e.filter.frequency, 260 + rpm * 0.22 + load * 1600, 0.05);
    T(e.out.gain, on * (0.09 + load * 0.13 + (rpm / (s.redline || 7000)) * 0.08), 0.05);
    T(e.intake.g.gain, on * load * 0.05 * (rpm / 7000), 0.05);
    T(e.intake.f.frequency, 600 + rpm * 0.35, 0.05);
    const sp = Math.abs(s.speed || 0);
    T(this.tyre.g.gain, s.paused ? 0 : (s.slip || 0) * Math.min(1, sp / 6) * 0.22, 0.04);
    T(this.tyre.f.frequency, 950 + Math.sin(this.t * 13) * 120 + (s.slip || 0) * 400, 0.05);
    T(this.wind.g.gain, s.paused ? 0 : Math.min(0.32, (sp / 45) ** 2 * 0.3), 0.2);
    T(this.wind.f.frequency, 400 + sp * 22, 0.2);
    const swell = 0.55 + 0.45 * Math.sin(this.t * 0.55) * Math.sin(this.t * 0.21 + 1);
    T(this.surf.g.gain, s.paused ? 0 : (s.surf || 0) * 0.28 * swell, 0.3);
    T(this.surfHiss.g.gain, s.paused ? 0 : (s.surf || 0) * 0.05 * swell * swell, 0.3);
    T(this.city.g.gain, s.paused ? 0 : 0.05 + (1 - (s.surf || 0)) * 0.05, 0.5);
    T(this.hornGain.gain, s.horn && !s.paused ? 0.32 : 0, 0.015);
    // wail between ~650 and ~1450 Hz
    const wail = 1050 + Math.sin(this.t * 2 * Math.PI * 0.32) * 400;
    T(this.siren.frequency, wail, 0.03);
    T(this.siren2.frequency, wail * 1.005, 0.03);
    T(this.sirenGain.gain, s.paused ? 0 : (s.siren || 0) ** 2 * 0.14, 0.2);
  }

  /** 0..1 loudness for a sound at a world position (needs this.listener). */
  falloff(pos, ref = 25) {
    if (!pos || !this.listener) return 1;
    const d = this.listener.distanceTo(pos);
    return Math.min(1, ref / Math.max(ref, d)) ** 1.2;
  }

  gunshot(def, pos) {
    if (!this.ready) return;
    const v = this.falloff(pos, 18);
    if (v < 0.02) return;
    const sd = def.sound;
    const far = 1 - v;
    this.thump(sd.thump, 0.18 + far * 0.2, sd.gain * 0.9 * v);
    this.burst({ freq: sd.freq * (1 - far * 0.6), type: 'lowpass', q: 0.7, dur: 0.22 + far * 0.35, gain: sd.gain * 0.85 * v, sweep: 0.25 });
    this.burst({ freq: 3800, q: 0.8, dur: 0.05, gain: sd.gain * 0.5 * v * v });
    // a little echo off the buildings
    setTimeout(() => this.burst({ freq: 900, type: 'lowpass', q: 0.5, dur: 0.4, gain: sd.gain * 0.12 * v, buf: 'pink', sweep: 0.5 }), 120);
  }
  ricochet(pos) {
    const v = this.falloff(pos, 12);
    if (v < 0.05) return;
    this.burst({ freq: 4200, q: 12, dur: 0.18, gain: 0.05 * v, sweep: 0.55 });
  }
  reload(vol = 1) {
    this.burst({ freq: 3200, q: 4, dur: 0.04, gain: 0.1 * vol });
    setTimeout(() => this.burst({ freq: 2200, q: 5, dur: 0.05, gain: 0.12 * vol }), 180);
  }
  dryFire() {
    this.burst({ freq: 4500, q: 6, dur: 0.025, gain: 0.1 });
  }
  explosion(pos) {
    const v = this.falloff(pos, 40);
    this.thump(38, 1.2, 0.9 * v);
    this.burst({ freq: 900, type: 'lowpass', q: 0.4, dur: 1.6, gain: 0.8 * v, buf: 'brown', sweep: 0.2 });
    this.burst({ freq: 2200, type: 'lowpass', q: 0.5, dur: 0.5, gain: 0.35 * v, sweep: 0.3 });
  }
  cash() {
    this.burst({ freq: 5200, q: 14, dur: 0.12, gain: 0.07 });
    setTimeout(() => this.burst({ freq: 6600, q: 14, dur: 0.18, gain: 0.07 }), 80);
  }
  hit() {
    this.thump(140, 0.08, 0.2);
  }
  ui() {
    this.burst({ freq: 2600, q: 3, dur: 0.04, gain: 0.06 });
  }

  burst({ freq = 1500, type = 'bandpass', q = 1, dur = 0.08, gain = 0.2, buf = 'white', sweep = 0 }) {
    if (!this.ready) return;
    const ctx = this.ctx;
    const src = ctx.createBufferSource();
    src.buffer = this[buf];
    const f = ctx.createBiquadFilter();
    f.type = type;
    f.frequency.value = freq;
    f.Q.value = q;
    const g = ctx.createGain();
    const now = ctx.currentTime;
    g.gain.setValueAtTime(gain, now);
    g.gain.exponentialRampToValueAtTime(0.0008, now + dur);
    if (sweep) f.frequency.exponentialRampToValueAtTime(Math.max(40, freq * sweep), now + dur);
    src.connect(f).connect(g).connect(this.master);
    src.start(now, Math.random());
    src.stop(now + dur + 0.05);
  }

  thump(freq = 70, dur = 0.25, gain = 0.4) {
    if (!this.ready) return;
    const ctx = this.ctx;
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    const now = ctx.currentTime;
    o.frequency.setValueAtTime(freq * 1.6, now);
    o.frequency.exponentialRampToValueAtTime(freq * 0.6, now + dur);
    g.gain.setValueAtTime(gain, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + dur);
    o.connect(g).connect(this.master);
    o.start(now);
    o.stop(now + dur + 0.05);
  }

  footstep(surface, speed) {
    const v = Math.min(1, 0.35 + speed / 8);
    if (surface === 'sand') this.burst({ freq: 700, type: 'lowpass', q: 0.7, dur: 0.12, gain: 0.07 * v, buf: 'pink' });
    else if (surface === 'water') this.burst({ freq: 900, type: 'lowpass', q: 0.5, dur: 0.25, gain: 0.08 * v, buf: 'pink', sweep: 0.4 });
    else {
      this.burst({ freq: 2400 + Math.random() * 600, q: 1.3, dur: 0.05, gain: 0.09 * v });
      this.thump(110, 0.05, 0.05 * v);
    }
  }
  jump() {
    this.burst({ freq: 1800, q: 1, dur: 0.06, gain: 0.05 });
  }
  splash() {
    this.burst({ freq: 1600, type: 'lowpass', q: 0.4, dur: 0.6, gain: 0.25, buf: 'pink', sweep: 0.2 });
  }
  door() {
    this.burst({ freq: 3000, q: 2, dur: 0.03, gain: 0.12 });
    setTimeout(() => this.thump(90, 0.12, 0.25), 90);
  }
  crash(severity) {
    const s = Math.min(1, severity);
    this.thump(55, 0.35, 0.6 * s + 0.1);
    this.burst({ freq: 1200, type: 'lowpass', q: 0.6, dur: 0.45, gain: 0.45 * s + 0.05, sweep: 0.3 });
    this.burst({ freq: 2600, q: 9, dur: 0.6, gain: 0.12 * s });
    if (s > 0.4) setTimeout(() => this.burst({ freq: 5200, q: 3, dur: 0.25, gain: 0.08 }), 60);
  }
}
