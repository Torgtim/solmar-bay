// Solmar Bay — boot sequence and main loop.
import * as THREE from 'three';
import { detectDevice, Settings } from './config.js';
import { SHARED } from './shared.js';
import { GameRenderer } from './core/renderer.js';
import { Physics } from './core/physics.js';
import { Input } from './core/input.js';
import { AudioEngine } from './core/audio.js';
import { MaterialLibrary } from './materials.js';
import { buildLayout } from './world/layout.js';
import { buildCity, definePropTypes } from './world/city.js';
import { buildWater } from './world/water.js';
import { buildBridge } from './world/bridge.js';
import { TimeOfDay } from './world/sky.js';
import { PropSystem } from './world/props.js';
import { TrafficSignals } from './world/signals.js';
import { buildSignAtlas } from './world/signs.js';
import { HumanFactory } from './entities/human.js';
import { Player } from './entities/player.js';
import { VehicleManager } from './entities/traffic.js';
import { CameraRig } from './camera.js';
import { HUD } from './ui/hud.js';
import { Menu } from './ui/menu.js';
import { TouchControls } from './ui/touch.js';
import { Effects } from './combat/effects.js';
import { PedManager } from './entities/peds.js';
import { PoliceManager } from './police/police.js';
import { Shops } from './world/shops.js';
import { Pickups } from './world/pickups.js';
import { clamp, smoothstep, sleepFrame, formatMoney } from './utils.js';

class Emitter {
  constructor() {
    this.h = {};
  }
  on(n, f) {
    (this.h[n] ||= []).push(f);
  }
  emit(n, d) {
    for (const f of this.h[n] || []) f(d);
  }
}

class Game {
  async init() {
    this.menu = new Menu(this);
    const step = async (f, text) => {
      this.menu.progress(f, text);
      await sleepFrame();
    };
    this.device = detectDevice();
    document.body.classList.toggle('touch', this.device.touch);
    this.settings = new Settings(this.device);
    this.quality = this.settings.quality;
    this.events = new Emitter();
    const canvas = document.getElementById('game');

    await step(0.02, 'Starting renderer…');
    this.renderer = new GameRenderer(canvas, this.settings, this.quality);
    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(70, window.innerWidth / window.innerHeight, 0.15, 4500);

    await step(0.06, 'Starting physics…');
    this.physics = await Physics.create();
    // one character controller shared by every NPC
    this.npcController = this.physics.world.createCharacterController(0.03);
    this.npcController.enableAutostep(0.36, 0.12, false);
    this.npcController.enableSnapToGround(0.4);
    this.npcController.setMaxSlopeClimbAngle((52 * Math.PI) / 180);

    await step(0.1, 'Loading textures…');
    this.lib = new MaterialLibrary(this.renderer.r, this.quality);
    await this.lib.load((f) => this.menu.progress(0.1 + f * 0.45, 'Loading textures…'));

    await step(0.57, 'Loading people…');
    this.humans = await HumanFactory.load();

    await step(0.62, 'Building Solmar Bay…');
    this.layout = buildLayout();
    this.sky = new TimeOfDay({ scene: this.scene, renderer: this.renderer.r, quality: this.quality });
    this.signs = await buildSignAtlas(this.renderer.r);
    this.props = new PropSystem(this.scene, this.physics);
    definePropTypes(this.props, this.lib, this.quality);
    const ctx = { scene: this.scene, physics: this.physics, lib: this.lib, layout: this.layout, props: this.props, signs: this.signs, quality: this.quality };
    this.city = buildCity(ctx);
    await step(0.72, 'Filling the ocean…');
    this.water = buildWater(ctx);
    this.bridge = buildBridge(ctx);
    this.signals = new TrafficSignals(ctx);
    this.props.finalize();

    await step(0.8, 'Parking cars…');
    this.vehicles = new VehicleManager(this);
    this.effects = new Effects(this);
    this.player = new Player(this, this.layout.spawn);
    this.peds = new PedManager(this);
    this.police = new PoliceManager(this);
    this.pickups = new Pickups(this);
    this.shops = new Shops(this);
    this.cameraRig = new CameraRig(this.camera, this);
    this.cameraRig.snap(this.player);
    this.input = new Input(canvas, this.settings);
    this.input.onUnlock = () => {
      if (!this.overlay) this.pause();
    };
    this.input.onModeChange = (m) => {
      document.body.classList.toggle('touch', m === 'touch');
      if (this.touch) this.touch.show(m === 'touch' && this.running);
    };
    if (this.device.touch) {
      this.touch = new TouchControls(document.getElementById('touch'));
      this.input.touch = this.touch;
      this.input.setMode('touch');
      this.touch.onFirstTouch = () => this.input.setMode('touch');
    }
    this.audio = new AudioEngine(this.settings);
    this.hud = new HUD(this);
    this.menu.bindSettings();
    this.vehicles.spawnStarter();
    this.setupNightLights();
    this.wireEvents();

    await step(0.88, 'Lighting the sky…');
    this.sky.update(0, this.player.pos, this.camera);
    this.sky.refreshEnv();
    this.renderer.setup(this.scene, this.camera);
    this.cameraRig.update(0.016, this.input, this.player, this.settings);
    this.props.update(this.camera, 0, true);
    this.vehicles.update(1, this.player.pos);

    await step(0.92, 'Compiling shaders…');
    try {
      await this.renderer.r.compileAsync(this.scene, this.camera);
    } catch (e) {
      console.warn(e);
    }
    this.renderer.render(0.016);
    await step(1, 'Ready');

    this.running = false;
    this.paused = false;
    this.last = performance.now();
    this.menu.showStart(() => this.start());
    requestAnimationFrame((t) => this.frame(t));
    document.addEventListener('visibilitychange', () => {
      if (document.hidden && this.running) this.pause();
    });
    window.addEventListener('resize', () => this.menu.updateOrientation(this.device.touch));
    this.menu.updateOrientation(this.device.touch);
    window.__game = this;
  }

  wireEvents() {
    this.events.on('crash', ({ vehicle, severity }) => {
      if (vehicle !== this.player.vehicle) {
        if (severity > 0.3) this.audio.crash(severity * 0.6);
        return;
      }
      this.audio.crash(severity);
      this.cameraRig.addShake(severity * 0.9);
      this.hud.flashDamage(severity * 0.8);
      if (navigator.vibrate) navigator.vibrate(Math.min(200, 40 + severity * 160));
      if (severity > 0.6) this.player.health = Math.max(5, this.player.health - severity * 6);
    });
    this.events.on('enterVehicle', (v) => {
      this.hud.note(v.isPolice ? 'Police cruiser' : `${v.spec.name}`, 2200);
      // taking a car that is not yours in front of witnesses is a crime
      if (v.isPolice) this.police.wanted.crime(30, 2, v.position);
    });
    this.wireCombat();
  }

  /** Crimes, witnesses, hit markers and loot. */
  wireCombat() {
    const W = this.police.wanted;
    const isPlayer = (x) => x === this.player;
    this.events.on('shot', ({ shooter, position }) => {
      this.peds.scare(position, 55, position);
      if (isPlayer(shooter)) W.crime(4, 1, position);
    });
    this.events.on('npcHurt', ({ npc, shooter }) => {
      if (!isPlayer(shooter)) return;
      this.hud.hitMarker();
      this.audio.hit();
      W.crime(npc.cop ? 30 : 14, npc.cop ? 2 : 1, npc.pos);
    });
    this.events.on('npcKilled', ({ npc, killer }) => {
      this.peds.scare(npc.pos, 30, npc.pos);
      if (npc.cash && !npc.cop) this.pickups.spawn('cash', npc.pos, npc.cash);
      if (npc.cop && npc.weapon) this.pickups.spawn('ammo', npc.pos, 15, { weapon: 'pistol' });
      const byPlayer = isPlayer(killer) || (killer && killer.driver === this.player);
      if (byPlayer) W.crime(npc.cop ? 80 : 35, npc.cop ? 3 : 2, npc.pos);
    });
    this.events.on('pedHitByCar', ({ npc, vehicle }) => {
      if (vehicle.driver === this.player) W.crime(npc.cop ? 80 : 35, npc.cop ? 3 : 2, npc.pos);
    });
    this.events.on('vehicleShot', ({ vehicle, shooter }) => {
      if (!isPlayer(shooter)) return;
      this.hud.hitMarker();
      if (vehicle.isPolice) W.crime(20, 2, vehicle.position);
    });
    this.events.on('wantedUp', (lvl) => {
      if (lvl >= 1 && navigator.vibrate) navigator.vibrate(60);
    });
    this.events.on('wantedLost', () => this.hud.note('You lost the police.', 3000));
  }

  /** Closest living NPC within a cone around `dir` (touch auto-aim). */
  findAimTarget(origin, dir, maxDist, cone) {
    let best = null;
    let bestScore = Infinity;
    const to = new THREE.Vector3();
    const cands = [...this.peds.list, ...this.police.officers];
    for (const n of cands) {
      if (n.dead) continue;
      to.copy(n.aimPoint()).sub(origin);
      const d = to.length();
      if (d > maxDist + this.cameraRig.dist) continue;
      const ang = Math.acos(clamp(to.dot(dir) / d, -1, 1));
      if (ang > cone) continue;
      // police first, then whoever is closest to the crosshair
      const score = ang * 30 + d * 0.15 - (n.cop && this.police.level > 0 ? 8 : 0);
      if (score >= bestScore) continue;
      to.normalize();
      const seen = this.physics.rayDistance(origin, to, d) >= d - 0.6;
      if (!seen) continue;
      best = n;
      bestScore = score;
    }
    return best;
  }

  /** Car explosion: blast damage, knockback and a big flash. */
  explode(pos, source) {
    this.effects.explosion(pos);
    this.audio.explosion(pos);
    const dCam = this.camera.position.distanceTo(pos);
    this.cameraRig.addShake(clamp(1.2 - dCam / 40, 0, 1));
    const blame = source && source.lastAttacker === this.player;
    for (const n of [...this.peds.list, ...this.police.officers]) {
      const d = n.pos.distanceTo(pos);
      if (n.dead || d > 9) continue;
      const dir = n.pos.clone().sub(pos).setY(0).normalize();
      n.die(dir, blame ? this.player : null, 9 * (1 - d / 9) + 3);
    }
    const p = this.player;
    const pp = p.state === 'driving' ? p.vehicle.position : p.pos;
    const dp = pp.distanceTo(pos);
    if (dp < 9 && source !== p.vehicle) p.damage(90 * (1 - dp / 9) + 10);
    else if (source === p.vehicle) p.damage(200);
    for (const v of this.vehicles.list) {
      if (v === source) continue;
      const d = v.position.distanceTo(pos);
      if (d > 10) continue;
      const k = 1 - d / 10;
      const dir = v.position.clone().sub(pos).normalize();
      v.phys.body.applyImpulse({ x: dir.x * v.phys.P.mass * 6 * k, y: v.phys.P.mass * 3 * k, z: dir.z * v.phys.P.mass * 6 * k }, true);
      v.health -= 700 * k;
      if (v.health <= 0 && v.fireTime < 0 && !v.wrecked) v.ignite(source && source.lastAttacker);
    }
    if (blame) this.police.wanted.crime(40, 2, pos);
  }

  /** Death ("dead") or arrest ("busted"): show the screen, then respawn. */
  playerDown(kind) {
    const p = this.player;
    if (p.state === 'dead' || p.state === 'busted') return;
    if (p.vehicle) p.forceOutOfVehicle();
    if (this.shops.isOpen) this.shops.close();
    p.state = kind;
    p.downTime = 0;
    p.weapons.model.set(null);
    if (kind === 'dead') this.hud.status('KNOCKED OUT', 'Waking up at Solmar General…', 'red');
    else this.hud.status('ARRESTED', 'Booked at the Bay Police station…', 'blue');
    this.audio.thump(50, 0.8, 0.5);
    clearTimeout(this.downTimer);
    this.downTimer = setTimeout(() => this.respawnAfterDown(kind), 4200);
  }

  respawnAfterDown(kind) {
    const p = this.player;
    this.police.reset();
    const fee = Math.min(p.money, kind === 'dead' ? 500 : 750);
    p.money -= fee;
    p.health = 100;
    if (kind === 'busted') {
      p.armor = 0;
      p.weapons.inv.clear();
    }
    const at = kind === 'dead' ? this.shops.hospital : this.shops.station;
    p.state = 'foot';
    p.collider.setEnabled(true);
    p.teleport(at.x, at.y, at.z, Math.PI / 2);
    this.cameraRig.snap(p);
    this.hud.status('');
    this.hud.note(kind === 'dead' ? `Hospital bill: ${formatMoney(fee)}` : `Bail and fines: ${formatMoney(fee)}. Your weapons were confiscated.`, 4500);
  }

  /** A menu over the game (shops): stops play but not the world. */
  openOverlay() {
    this.overlay = true;
    this.input.enabled = false;
    if (document.pointerLockElement) document.exitPointerLock();
    if (this.touch) this.touch.show(false);
  }

  closeOverlay() {
    this.overlay = false;
    this.input.enabled = true;
    if (this.touch) this.touch.show(this.input.mode === 'touch');
    else if (this.input.mode !== 'touch') this.input.requestLock();
    this.last = performance.now();
  }

  setupNightLights() {
    const n = this.quality.label === 'Ultra' ? 6 : this.quality.label === 'High' ? 4 : 0;
    this.nightLights = [];
    for (let i = 0; i < n; i++) {
      const l = new THREE.PointLight(0xffb878, 0, 26, 2);
      l.position.set(0, -100, 0);
      this.scene.add(l);
      this.nightLights.push(l);
    }
    this.lampPositions = [];
    for (const name of ['lamp', 'postLamp']) {
      const t = this.props.types.get(name);
      const p = t.pos;
      const m = t.matrices;
      for (let i = 0; i < p.length / 3; i++) {
        // light sits under the lamp head: offset along the arm for street lamps
        const off = name === 'lamp' ? 2.25 : 0;
        const ox = m[i * 16 + 8] * off;
        const oz = m[i * 16 + 10] * off;
        this.lampPositions.push([p[i * 3] + ox, p[i * 3 + 1] + (name === 'lamp' ? 8.2 : 3.9), p[i * 3 + 2] + oz]);
      }
    }
    this.nightTimer = 0;
    if (this.quality.label !== 'Low') {
      this.headlight = new THREE.SpotLight(0xfff1dc, 0, 60, 0.55, 0.6, 1.8);
      this.headlight.target.position.set(0, 0, 10);
      this.scene.add(this.headlight, this.headlight.target);
    }
  }

  updateNightLights(dt) {
    const night = SHARED.night.value;
    this.nightTimer -= dt;
    if (this.nightLights.length && this.nightTimer <= 0) {
      this.nightTimer = 0.4;
      const c = this.camera.position;
      const near = this.lampPositions
        .map((p) => [p, (p[0] - c.x) ** 2 + (p[2] - c.z) ** 2])
        .filter((x) => x[1] < 90 * 90)
        .sort((a, b) => a[1] - b[1])
        .slice(0, this.nightLights.length);
      this.nightLights.forEach((l, i) => {
        if (near[i]) l.position.set(near[i][0][0], near[i][0][1], near[i][0][2]);
        else l.position.set(0, -100, 0);
      });
    }
    for (const l of this.nightLights) l.intensity = night * 36;
    if (this.headlight) {
      const v = this.player.state === 'driving' ? this.player.vehicle : null;
      if (v && night > 0.25) {
        v.toWorld(new THREE.Vector3(0, 0.75, v.spec.length / 2 + 0.1), this.headlight.position);
        v.toWorld(new THREE.Vector3(0, 0.1, v.spec.length / 2 + 18), this.headlight.target.position);
        this.headlight.intensity = 45 * night;
      } else this.headlight.intensity = 0;
    }
  }

  start() {
    this.audio.init();
    this.running = true;
    this.input.enabled = true;
    this.hud.setVisible(true);
    if (this.touch) this.touch.show(this.input.mode === 'touch');
    if (this.device.touch) this.enterFullscreen();
    else this.input.requestLock();
    this.hud.note(this.device.touch ? 'Left thumb to move, right side to look around.' : 'Your car is parked right behind you. Have fun!', 5000);
    this.last = performance.now();
  }

  pause() {
    if (!this.running || this.paused) return;
    this.paused = true;
    this.input.enabled = false;
    this.menu.openPause();
    this.audio.update(0, { paused: true });
    if (document.pointerLockElement) document.exitPointerLock();
  }

  resume() {
    this.paused = false;
    this.input.enabled = true;
    this.menu.closePause();
    if (this.input.mode !== 'touch') this.input.requestLock();
    this.last = performance.now();
  }

  respawn() {
    const p = this.player;
    if (p.state === 'dead' || p.state === 'busted') return;
    if (p.vehicle) {
      p.vehicle.driver = null;
      this.scene.add(p.human.root);
      p.vehicle = null;
      p.collider.setEnabled(true);
    }
    p.state = 'foot';
    const s = this.layout.spawn;
    p.teleport(s.x, 0.15, s.z, s.yaw);
    this.cameraRig.snap(p);
  }

  enterFullscreen() {
    const el = document.documentElement;
    const req = el.requestFullscreen || el.webkitRequestFullscreen;
    if (req && !document.fullscreenElement) {
      Promise.resolve(req.call(el, { navigationUI: 'hide' }))
        .then(() => screen.orientation && screen.orientation.lock && screen.orientation.lock('landscape').catch(() => {}))
        .catch(() => {});
    }
  }

  toggleFullscreen() {
    if (document.fullscreenElement) document.exitFullscreen();
    else this.enterFullscreen();
  }

  frame(now) {
    requestAnimationFrame((t) => this.frame(t));
    const dt = clamp((now - this.last) / 1000, 0, 0.1);
    this.last = now;
    const input = this.input;
    input.update(dt);
    if (this.overlay && input.pressed('pause')) this.shops.close();
    else if (this.running && input.pressed('pause')) {
      if (this.paused) this.resume();
      else this.pause();
    }
    const live = this.running && !this.paused && !this.overlay;
    const p = this.player;
    if (live) {
      SHARED.time.value += dt;
      p.update(dt, input, this.cameraRig);
      this.physics.step(dt, (h) => this.vehicles.prePhysics(h), (h) => this.vehicles.postPhysics(h));
      const focus = p.state === 'driving' ? p.vehicle.position : p.pos;
      this.vehicles.update(dt, focus);
      for (const v of this.vehicles.list) v.tickDamage(dt);
      this.signals.update(dt);
      this.peds.update(dt, focus);
      this.police.update(dt);
      this.shops.update(dt);
      this.pickups.update(dt);
      this.effects.update(dt);
    }
    // the world keeps animating behind the start screen
    this.sky.update(live ? dt : this.running ? 0 : dt * 0.3, p.state === 'driving' ? p.vehicle.position : p.pos, this.camera);
    this.vehicles.updateVisuals(this.physics.alpha, this.sky.night);
    if (live || !this.running) this.cameraRig.update(dt, input, p, this.settings);
    if (!this.running) this.cameraRig.yaw += dt * 0.05;
    this.props.update(this.camera, dt);
    this.lib.update(this.sky.night);
    this.signs.update(this.sky.night);
    this.updateNightLights(dt);
    if (this.running) {
      const v = p.state === 'driving' ? p.vehicle : null;
      const pos = v ? v.position : p.pos;
      const surf = smoothstep(120, 240, pos.x) * (1 - smoothstep(420, 700, pos.x)) * smoothstep(-470, -400, pos.z) * smoothstep(470, 400, pos.z);
      this.audio.update(dt, {
        paused: this.paused,
        driving: !!v,
        rpm: v ? v.phys.rpm : 0,
        redline: v ? v.phys.P.redline : 7000,
        throttle: v ? v.phys.load : 0,
        speed: v ? v.speed : p.speed,
        slip: v ? v.phys.slip : 0,
        horn: v ? v.hornOn : false,
        surf,
        siren: this.police.sirenLevel,
      });
      this.audio.listener = this.camera.position;
      if (!this.paused && !this.overlay) this.hud.update(dt);
    }
    this.renderer.adapt(dt);
    this.renderer.render(dt, this.sky.night);
    input.endFrame();
  }
}

const game = new Game();
game.init().catch((e) => {
  console.error(e);
  game.menu && game.menu.error('Something went wrong: ' + (e && e.message ? e.message : e));
});
