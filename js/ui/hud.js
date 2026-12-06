// Heads-up display: rotating radar minimap, health/armour, clock, money,
// speedometer with rev arc, district/street names, prompts and notices.
import { clamp, formatMoney, lerp, damp } from '../utils.js';
import { WEAPONS } from '../combat/weapons.js';

export class HUD {
  constructor(game) {
    this.game = game;
    this.el = document.getElementById('hud');
    this.radar = document.getElementById('radar');
    this.ctx = this.radar.getContext('2d');
    this.clock = document.getElementById('clock');
    this.money = document.getElementById('money');
    this.speedo = document.getElementById('speedo');
    this.speedNum = document.getElementById('speed-num');
    this.speedUnit = document.getElementById('speed-unit');
    this.gearEl = document.getElementById('gear');
    this.rpmArc = document.getElementById('rpm-arc');
    this.area = document.getElementById('area');
    this.areaName = document.getElementById('area-name');
    this.streetName = document.getElementById('street-name');
    this.prompt = document.getElementById('prompt');
    this.notes = document.getElementById('notes');
    this.fps = document.getElementById('fps');
    this.vignette = document.getElementById('vignette');
    this.hp = document.getElementById('hp-bar');
    this.ar = document.getElementById('ar-bar');
    this.wantedEl = document.getElementById('wanted');
    this.weaponEl = document.getElementById('weapon');
    this.wName = document.getElementById('w-name');
    this.wAmmo = document.getElementById('w-ammo');
    this.cross = document.getElementById('crosshair');
    this.statusEl = document.getElementById('status');
    this.statusBig = document.getElementById('status-big');
    this.statusSmall = document.getElementById('status-small');
    this.wantedEl.innerHTML = '<i class="star"></i>'.repeat(5);
    this.stars = [...this.wantedEl.children];
    this.lastWanted = -1;
    this.hitTimer = 0;
    this.lastDistrict = '';
    this.lastStreet = '';
    this.areaTimer = 0;
    this.zoom = 1.6;
    this.frames = 0;
    this.fpsTime = 0;
    this.radarTimer = 0;
    this.buildBaseMap();
  }

  buildBaseMap() {
    const L = this.game.layout;
    const b = L.bounds;
    const s = 0.6; // pixels per metre
    this.mapScale = s;
    const c = document.createElement('canvas');
    c.width = Math.ceil((b.x1 - b.x0) * s);
    c.height = Math.ceil((b.z1 - b.z0) * s);
    const g = c.getContext('2d');
    const X = (x) => (x - b.x0) * s;
    const Z = (z) => (z - b.z0) * s;
    const rect = (x0, z0, x1, z1, col) => {
      g.fillStyle = col;
      g.fillRect(X(x0), Z(z0), (x1 - x0) * s, (z1 - z0) * s);
    };
    g.fillStyle = '#1b4152';
    g.fillRect(0, 0, c.width, c.height);
    const I = L.island;
    rect(I.x0, I.z0, I.x1, I.z1, '#6b6f73');
    rect(L.promenade.x1 - 2.5, I.z0, 295, I.z1, '#a89a72');
    rect(L.mainland.x0 - 400, -760, L.mainland.x1, 760, '#5c6064');
    for (const bl of L.blocks) {
      const col = bl.kind === 'park' ? '#4f6e45' : bl.kind === 'waterfront' ? '#577048' : '#3f4448';
      rect(bl.x0, bl.z0, bl.x1, bl.z1, col);
    }
    rect(L.promenade.x0, L.promenade.z0, L.promenade.x1 - 2.5, L.promenade.z1, '#8d8576');
    g.fillStyle = '#2f3438';
    for (const bd of this.game.city.buildings) {
      const [x0, x1, z0, z1] = bd.podium ? bd.podium.footprint : bd.footprint;
      g.fillRect(X(x0), Z(z0), (x1 - x0) * s, (z1 - z0) * s);
    }
    // bridge
    const br = L.bridge;
    rect(br.x1, -8, br.x0, 8, '#8b9095');
    g.fillStyle = 'rgba(255,255,255,0.08)';
    g.fillRect(X(br.x1), Z(-0.4), (br.x0 - br.x1) * s, 0.8 * s);
    this.base = c;
  }

  setVisible(on) {
    this.el.classList.toggle('hidden', !on);
  }

  note(text, ms = 3500) {
    const d = document.createElement('div');
    d.className = 'note';
    d.textContent = text;
    this.notes.appendChild(d);
    setTimeout(() => d.remove(), ms);
  }

  /** Big centred status text ("KNOCKED OUT", "ARRESTED"); empty hides it. */
  status(big, small = '', cls = '') {
    this.statusEl.classList.toggle('hidden', !big);
    this.statusBig.textContent = big;
    this.statusBig.className = 'status-big ' + cls;
    this.statusSmall.textContent = small;
  }

  /** Brief hit marker on the crosshair. */
  hitMarker() {
    this.hitTimer = 0.15;
  }

  flashDamage(amount) {
    this.vignette.style.opacity = String(Math.min(0.9, amount));
    clearTimeout(this.vt);
    this.vt = setTimeout(() => (this.vignette.style.opacity = '0'), 160);
  }

  update(dt) {
    const g = this.game;
    const p = g.player;
    const settings = g.settings;
    this.frames++;
    this.fpsTime += dt;
    if (this.fpsTime > 0.5) {
      this.fps.textContent = `${Math.round(this.frames / this.fpsTime)} FPS · ${g.renderer.scaleLabel}`;
      this.frames = 0;
      this.fpsTime = 0;
    }
    this.fps.classList.toggle('hidden', !settings.get('showFps'));
    this.clock.textContent = g.sky.clockText;
    this.money.textContent = formatMoney(p.money);
    this.hp.style.width = clamp(p.health, 0, 100) + '%';
    this.ar.style.width = clamp(p.armor, 0, 100) + '%';
    this.updateCombat(dt, p);

    // speedometer
    const v = p.state === 'driving' ? p.vehicle : null;
    this.speedo.classList.toggle('hidden', !v);
    if (v) {
      const mph = settings.get('units') === 'mph';
      const sp = Math.abs(v.speed) * (mph ? 2.23694 : 3.6);
      this.speedNum.textContent = Math.round(sp);
      this.speedUnit.textContent = mph ? 'MPH' : 'KM/H';
      const gear = v.phys.gear;
      this.gearEl.textContent = gear === -1 ? 'R' : Math.abs(v.speed) < 0.3 && v.phys.input.throttle < 0.05 ? 'N' : String(gear);
      const f = clamp((v.phys.rpm - 800) / (v.phys.P.redline - 800), 0, 1);
      this.rpmArc.style.strokeDasharray = `${(f * 245).toFixed(1)} 327`;
      this.rpmArc.style.stroke = f > 0.9 ? '#ff5a4a' : '#ffc15e';
    }

    // area names
    const pos = v ? v.position : p.pos;
    const district = g.layout.districtAt(pos.x, pos.z);
    const street = g.layout.streetAt(pos.x, pos.z);
    if (district !== this.lastDistrict || (street && street !== this.lastStreet && v)) {
      if (district !== this.lastDistrict || this.areaTimer <= 0) {
        this.areaName.textContent = district;
        this.streetName.textContent = street;
        this.area.classList.add('show');
        this.areaTimer = 4;
      }
      this.lastDistrict = district;
      this.lastStreet = street;
    }
    this.areaTimer -= dt;
    if (this.areaTimer <= 0) this.area.classList.remove('show');

    // prompt
    let text = '';
    const mode = g.input.mode;
    if (p.state === 'foot' && p.nearShop) {
      const sh = p.nearShop;
      const closed = sh.closed && sh.closed();
      text = closed ? closed : mode === 'touch' ? `Tap the button to enter ${sh.name}.` : `Press <kbd>${mode === 'gamepad' ? 'Y' : 'F'}</kbd> to enter ${sh.name}.`;
    } else if (p.state === 'foot' && p.nearCar) {
      text = mode === 'gamepad' ? 'Press <kbd>Y</kbd> to enter the vehicle.' : mode === 'touch' ? '' : 'Press <kbd>F</kbd> to enter the vehicle.';
    } else if (p.state === 'swim') {
      text = mode === 'touch' ? 'Swim to the beach, or tap jump next to a wall to climb out.' : `Swim to the beach, or press <kbd>${mode === 'gamepad' ? 'A' : 'Space'}</kbd> next to a wall to climb out.`;
    } else if (v && v.flippedTime > 0.8) {
      text = mode === 'touch' ? 'Flipped! Hang on…' : `Flipped! Press <kbd>${mode === 'gamepad' ? 'D-pad up' : 'R'}</kbd> to reset.`;
    }
    if (text !== this.lastPrompt) {
      this.prompt.innerHTML = text;
      this.prompt.classList.toggle('hidden', !text);
      this.lastPrompt = text;
    }
    if (g.touch) {
      g.touch.setCanEnter(p.state === 'foot' && (!!p.nearCar || !!p.nearShop));
      g.touch.setWeapons(p.state === 'foot' && !!p.weapons.def, p.weapons.inv.list.length > 0);
      g.touch.setDriving(p.state === 'driving' || p.state === 'entering');
    }

    // radar at ~30 Hz
    this.radarTimer -= dt;
    if (this.radarTimer <= 0) {
      this.radarTimer = 1 / 30;
      const speed = v ? Math.abs(v.speed) : 0;
      this.zoom = damp(this.zoom, v ? lerp(1.3, 0.62, clamp(speed / 45, 0, 1)) : 1.7, 2, 1 / 30);
      this.drawRadar(pos, p, v);
    }
  }

  updateCombat(dt, p) {
    const g = this.game;
    // wanted stars
    const lvl = g.police.level;
    if (lvl !== this.lastWanted) {
      this.stars.forEach((st, i) => st.classList.toggle('on', i < lvl));
      this.lastWanted = lvl;
    }
    this.wantedEl.classList.toggle('flash', lvl > 0 && !g.police.seen);
    // weapon and ammo
    const w = p.weapons;
    const def = w.def;
    const show = !!def && p.state !== 'driving';
    this.weaponEl.classList.toggle('hidden', !show);
    if (show) {
      const a = w.ammo;
      const name = def.name.toUpperCase();
      if (this.wName.textContent !== name) this.wName.textContent = name;
      const html = w.reloading > 0 ? 'RELOADING' : `${a.mag} <small>/ ${a.reserve}</small>`;
      if (html !== this.lastAmmo) {
        this.wAmmo.innerHTML = html;
        this.lastAmmo = html;
      }
      this.weaponEl.classList.toggle('reloading', w.reloading > 0);
    }
    // crosshair
    const touch = g.input.mode === 'touch';
    const cross = p.state === 'foot' && !!def && (w.aiming || touch);
    this.cross.classList.toggle('hidden', !cross);
    if (cross) {
      this.hitTimer -= dt;
      const gap = 3 + (def ? (w.aiming ? def.spread : def.hipSpread) * 180 : 0) + w.bloom * 8 + Math.min(1, p.speed / 4) * 6;
      this.cross.style.setProperty('--gap', gap.toFixed(1) + 'px');
      this.cross.classList.toggle('lock', !!w.lockTarget);
      this.cross.classList.toggle('hit', this.hitTimer > 0);
    }
  }

  drawBlip(ctx, pos, x, z, color, size, s, shape = 'dot') {
    const dx = (x - pos.x) * this.mapScale;
    const dz = (z - pos.z) * this.mapScale;
    // keep blips on the radar edge when they are out of range
    const max = 115 / s;
    const d = Math.hypot(dx, dz);
    const k = d > max ? max / d : 1;
    const r = size / s;
    ctx.beginPath();
    if (shape === 'square') ctx.rect(dx * k - r, dz * k - r, r * 2, r * 2);
    else ctx.arc(dx * k, dz * k, r, 0, Math.PI * 2);
    ctx.fillStyle = color;
    ctx.fill();
    ctx.lineWidth = 1.5 / s;
    ctx.strokeStyle = 'rgba(0,0,0,0.7)';
    ctx.stroke();
  }

  drawRadar(pos, p, v) {
    const ctx = this.ctx;
    const W = this.radar.width;
    const L = this.game.layout;
    const camYaw = this.game.cameraRig.yaw + (this.game.cameraRig.lookBack ? Math.PI : 0);
    ctx.save();
    ctx.clearRect(0, 0, W, W);
    ctx.beginPath();
    const r = 18;
    ctx.moveTo(r, 0);
    ctx.arcTo(W, 0, W, W, r);
    ctx.arcTo(W, W, 0, W, r);
    ctx.arcTo(0, W, 0, 0, r);
    ctx.arcTo(0, 0, W, 0, r);
    ctx.closePath();
    ctx.clip();
    ctx.fillStyle = '#1b4152';
    ctx.fillRect(0, 0, W, W);
    ctx.translate(W / 2, W * 0.58);
    const phi = Math.atan2(Math.cos(camYaw), Math.sin(camYaw));
    const rot = -Math.PI / 2 - phi;
    ctx.rotate(rot);
    const z = this.zoom;
    const s = z / this.mapScale;
    ctx.scale(s, s);
    const bx = (pos.x - L.bounds.x0) * this.mapScale;
    const bz = (pos.z - L.bounds.z0) * this.mapScale;
    ctx.imageSmoothingEnabled = true;
    ctx.drawImage(this.base, -bx, -bz);
    // vehicles
    ctx.fillStyle = '#d8dde2';
    for (const car of this.game.vehicles.list) {
      if (car === v) continue;
      const dx = (car.position.x - pos.x) * this.mapScale;
      const dz = (car.position.z - pos.z) * this.mapScale;
      if (dx * dx + dz * dz > 260 * 260) continue;
      ctx.save();
      ctx.translate(dx, dz);
      ctx.rotate(-car.yaw);
      ctx.fillRect(-1.1, -2.4, 2.2, 4.8);
      ctx.restore();
    }
    // shops
    if (this.game.shops) for (const sh of this.game.shops.list) this.drawBlip(ctx, pos, sh.x, sh.z, sh.color, 6, s, 'square');
    // police
    const flash = Math.floor(performance.now() / 250) % 2 ? '#ff4b4b' : '#4b7bff';
    for (const c of this.game.police.cars) this.drawBlip(ctx, pos, c.vehicle.position.x, c.vehicle.position.z, flash, 5, s);
    for (const o of this.game.police.officers) if (!o.dead) this.drawBlip(ctx, pos, o.pos.x, o.pos.z, flash, 3.5, s);
    ctx.restore();
    if (this.game.police.level > 0) {
      ctx.strokeStyle = flash;
      ctx.globalAlpha = 0.55;
      ctx.lineWidth = 10;
      ctx.strokeRect(0, 0, W, W);
      ctx.globalAlpha = 1;
    }
    // player arrow (points along facing relative to the camera)
    const facing = v ? v.yaw : p.yaw;
    const rel = camYaw - facing;
    ctx.save();
    ctx.translate(W / 2, W * 0.58);
    ctx.rotate(rel);
    ctx.beginPath();
    ctx.moveTo(0, -11);
    ctx.lineTo(8, 9);
    ctx.lineTo(0, 4);
    ctx.lineTo(-8, 9);
    ctx.closePath();
    ctx.fillStyle = '#ffffff';
    ctx.strokeStyle = 'rgba(0,0,0,0.6)';
    ctx.lineWidth = 2;
    ctx.fill();
    ctx.stroke();
    ctx.restore();
    // north marker on the rim
    const nAng = rot - Math.PI / 2;
    const nx = W / 2 + Math.cos(nAng) * (W * 0.44);
    const ny = W * 0.58 + Math.sin(nAng) * (W * 0.44);
    ctx.beginPath();
    ctx.arc(clamp(nx, 14, W - 14), clamp(ny, 14, W - 14), 11, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(0,0,0,0.65)';
    ctx.fill();
    ctx.fillStyle = '#fff';
    ctx.font = '600 13px Inter, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('N', clamp(nx, 14, W - 14), clamp(ny, 14, W - 14) + 1);
    // frame
    ctx.strokeStyle = 'rgba(0,0,0,0.5)';
    ctx.lineWidth = 3;
    ctx.strokeRect(0, 0, W, W);
  }
}
