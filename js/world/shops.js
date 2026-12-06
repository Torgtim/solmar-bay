// Shops: a gun store, a clothing store and a body shop. Each has a glowing
// marker on the street, a sign, a radar blip and a simple buy menu.
import * as THREE from 'three';
import { WEAPONS, WEAPON_ORDER } from '../combat/weapons.js';
import { PALETTES } from '../entities/human.js';
import { formatMoney } from '../utils.js';

const OUTFITS = [
  { name: 'Linen Casual', price: 0, desc: 'The classic. Cream shirt, navy chinos.', pal: { shirt: 0xe9e4d8, pants: 0x30425e, shoes: 0x2a2a2e } },
  { name: 'Coral Resort', price: 180, desc: 'Coral shirt, stone shorts.', pal: { shirt: 0xe46a52, pants: 0xc9b48f, shoes: 0xf2f2f0 } },
  { name: 'Night Shift', price: 260, desc: 'All black, nothing to see here.', pal: { shirt: 0x1a1a1d, pants: 0x151518, shoes: 0x0f0f10 } },
  { name: 'Marina Blue', price: 220, desc: 'Ocean-blue polo, white trousers.', pal: { shirt: 0x2f6fb8, pants: 0xe8e4dc, shoes: 0x8a5a36 } },
  { name: 'Palm Print', price: 320, desc: 'Teal holiday shirt, sand chinos.', pal: { shirt: 0x2fa58f, pants: 0xb9a27a, shoes: 0xf2f2f0 } },
  { name: 'Sunset Track', price: 400, desc: 'Purple track top, grey joggers.', pal: { shirt: 0x7a4fb8, pants: 0x55595f, shoes: 0xf2f2f0 } },
];

const RESPRAYS = [
  { name: 'Pearl White', color: 0xf2f1ec },
  { name: 'Midnight Black', color: 0x0c0d10 },
  { name: 'Sunset Orange', color: 0xe2622a },
  { name: 'Lagoon Teal', color: 0x1d8a8c },
  { name: 'Cherry Red', color: 0xa3121c },
  { name: 'Silver', color: 0x9aa0a6 },
];

const ARMOR_PRICE = 250;
const REPAIR_PRICE = 350;

function signTexture(name, color) {
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 128;
  const g = c.getContext('2d');
  g.fillStyle = 'rgba(8,10,14,0.85)';
  g.fillRect(0, 0, 512, 128);
  g.fillStyle = color;
  g.fillRect(0, 118, 512, 10);
  g.font = '700 58px Inter, Arial, sans-serif';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillStyle = '#fff';
  g.fillText(name.toUpperCase(), 256, 60);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

export class Shops {
  constructor(game) {
    this.game = game;
    this.list = [];
    this.isOpen = null;
    const L = game.layout;
    const gas = game.city.features && game.city.features.gas;
    this.add({ id: 'guns', name: 'Bayline Arms', color: '#e2513f', x: 9, z: 60, radius: 1.9 });
    this.add({ id: 'clothes', name: 'Seabreeze Threads', color: '#3fb6c9', x: 109, z: -60, radius: 1.9 });
    if (gas) this.add({ id: 'garage', name: 'Coral Auto Body', color: '#f0b43c', x: gas.x, z: gas.z, radius: 4.5, vehicle: true });
    // respawn points
    this.hospital = this.groundPoint(-190, -60);
    this.station = this.groundPoint(-109, 40);
    this.el = document.getElementById('shop');
    this.title = document.getElementById('shop-title');
    this.sub = document.getElementById('shop-sub');
    this.items = document.getElementById('shop-items');
    this.moneyEl = document.getElementById('shop-money');
    document.getElementById('shop-close').addEventListener('click', () => this.close());
    this.wasNear = null;
    void L;
  }

  groundPoint(x, z) {
    const y = this.game.physics.castDown(x, 60, z);
    return new THREE.Vector3(x, (y ?? 0.15) + 0.02, z);
  }

  add(def) {
    const g = this.game;
    // nudge the marker out of any wall it landed in
    let { x, z } = def;
    for (let r = 0; r < 8 && g.physics.blocked(x, 1.2, z, 0.5); r++) x += r % 2 ? 1.5 : -1.5;
    const ground = this.groundPoint(x, z);
    const shop = { ...def, x, z, y: ground.y, t: Math.random() * 5 };
    const col = new THREE.Color(def.color);
    const group = new THREE.Group();
    group.position.copy(ground);
    // ground ring
    const ring = new THREE.Mesh(
      new THREE.RingGeometry(def.radius * 0.82, def.radius, 40).rotateX(-Math.PI / 2),
      new THREE.MeshBasicMaterial({ color: col, transparent: true, opacity: 0.7, depthWrite: false, blending: THREE.AdditiveBlending })
    );
    ring.position.y = 0.06;
    // soft light beam
    const beamMat = new THREE.ShaderMaterial({
      uniforms: { uColor: { value: col.clone().multiplyScalar(1.4) }, uFade: { value: 1 } },
      vertexShader: 'varying float vY; void main(){ vY = uv.y; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
      fragmentShader: 'uniform vec3 uColor; uniform float uFade; varying float vY; void main(){ gl_FragColor = vec4(uColor, (1.0 - vY) * 0.3 * uFade); }',
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
    });
    const beam = new THREE.Mesh(new THREE.CylinderGeometry(def.radius * 0.6, def.radius * 0.75, 3.2, 24, 1, true), beamMat);
    beam.position.y = 1.6;
    // sign floating above
    const sign = new THREE.Mesh(new THREE.PlaneGeometry(3.2, 0.8), new THREE.MeshBasicMaterial({ map: signTexture(def.name, def.color), transparent: true, side: THREE.DoubleSide }));
    sign.position.y = def.vehicle ? 5.2 : 3.6;
    group.add(ring, beam, sign);
    g.scene.add(group);
    shop.group = group;
    shop.sign = sign;
    shop.beam = beam;
    shop.ring = ring;
    shop.closed = () => this.closedReason(shop);
    this.list.push(shop);
  }

  closedReason(shop) {
    const lvl = this.game.police.level;
    if (shop.id === 'guns' && lvl > 0) return 'Bayline Arms won’t serve you while the police are after you.';
    if (shop.id === 'garage' && lvl > 0 && this.game.police.seen) return 'Lose the cops first — they can see you.';
    return '';
  }

  /** The walk-in shop at this position, if any. */
  near(pos) {
    for (const s of this.list) {
      if (s.vehicle) continue;
      if (Math.hypot(pos.x - s.x, pos.z - s.z) < s.radius && Math.abs(pos.y - s.y) < 2.5) return s;
    }
    return null;
  }

  update(dt) {
    const g = this.game;
    const cam = g.camera.position;
    for (const s of this.list) {
      s.t += dt;
      s.sign.lookAt(cam.x, s.sign.getWorldPosition(new THREE.Vector3()).y, cam.z);
      s.ring.material.opacity = 0.45 + Math.sin(s.t * 3) * 0.2;
      // fade the beam out when the camera gets close so it never fills the screen
      const dc = Math.hypot(cam.x - s.x, cam.z - s.z);
      s.beam.material.uniforms.uFade.value = Math.min(1, Math.max(0, (dc - s.radius - 1.5) / 6));
      s.beam.visible = s.beam.material.uniforms.uFade.value > 0.01;
    }
    // drive into the body shop to open it
    const p = g.player;
    const garage = this.list.find((s) => s.id === 'garage');
    if (garage && p.state === 'driving' && !this.isOpen) {
      const v = p.vehicle;
      const inside = Math.hypot(v.position.x - garage.x, v.position.z - garage.z) < garage.radius;
      if (inside && Math.abs(v.speed) < 2 && this.wasNear !== garage) {
        this.wasNear = garage;
        const why = this.closedReason(garage);
        if (why) g.hud.note(why, 3000);
        else this.open(garage);
      }
      if (!inside) this.wasNear = null;
    }
  }

  // ------------------------------------------------------------------ menu
  open(shop) {
    const why = this.closedReason(shop);
    if (why) {
      this.game.hud.note(why, 3000);
      return;
    }
    this.isOpen = shop;
    this.game.openOverlay();
    this.title.textContent = shop.name;
    this.title.style.color = shop.color;
    this.el.classList.remove('hidden');
    this.render();
    this.game.audio.ui();
  }

  close() {
    if (!this.isOpen) return;
    this.isOpen = null;
    this.el.classList.add('hidden');
    this.game.closeOverlay();
  }

  render() {
    const shop = this.isOpen;
    const p = this.game.player;
    this.moneyEl.textContent = formatMoney(p.money);
    this.items.innerHTML = '';
    const item = ({ name, desc, price, swatch, disabled, label, onBuy }) => {
      const b = document.createElement('button');
      b.className = 'shop-item';
      b.disabled = !!disabled || price > p.money;
      b.innerHTML = `${swatch ? `<i class="swatch" style="background:${swatch}"></i>` : ''}<div class="info"><b></b><span></span></div><div class="price">${label || (price ? formatMoney(price) : 'FREE')}</div>`;
      b.querySelector('b').textContent = name;
      b.querySelector('span').textContent = desc;
      b.addEventListener('click', () => {
        if (b.disabled) return;
        p.money -= price;
        onBuy();
        this.game.audio.cash();
        this.render();
      });
      this.items.appendChild(b);
    };

    if (shop.id === 'guns') {
      this.sub.textContent = 'Licensed firearms and ammunition. Pay cash, no questions.';
      const inv = p.weapons.inv;
      for (const id of WEAPON_ORDER) {
        const w = WEAPONS[id];
        if (!inv.owned[id]) {
          item({ name: w.name, desc: `${w.auto ? 'Automatic' : 'Semi-auto'} · ${w.mag}-round mag · comes with ${w.ammoPack} rounds`, price: w.price, onBuy: () => {
            inv.give(id, w.ammoPack);
            inv.current = id;
            this.game.hud.note(`Bought ${w.name}`, 2000);
          } });
        } else {
          item({ name: `${w.name} ammo`, desc: `+${w.ammoPack} rounds (you have ${inv.owned[id].mag + inv.owned[id].reserve})`, price: w.ammoPrice, onBuy: () => inv.give(id, w.ammoPack) });
        }
      }
      item({ name: 'Body armour', desc: 'Soaks up most bullet damage until it is used up.', price: ARMOR_PRICE, disabled: p.armor >= 100, label: p.armor >= 100 ? 'FULL' : '', onBuy: () => (p.armor = 100) });
    } else if (shop.id === 'clothes') {
      this.sub.textContent = 'Fresh looks for the bay. Changing clothes also helps you blend in.';
      for (const o of OUTFITS) {
        const current = p.outfit === o.name || (!p.outfit && o.price === 0);
        item({
          name: o.name, desc: o.desc, price: current ? 0 : o.price, disabled: current, label: current ? 'WEARING' : '',
          swatch: `linear-gradient(135deg, #${o.pal.shirt.toString(16).padStart(6, '0')} 55%, #${o.pal.pants.toString(16).padStart(6, '0')} 55%)`,
          onBuy: () => {
            p.outfit = o.name;
            p.palette = { ...PALETTES.hero, ...o.pal };
            p.human.setPalette(p.palette);
            // a new look takes the edge off a one-star search
            if (this.game.police.level === 1 && !this.game.police.seen) this.game.police.wanted.clear();
          },
        });
      }
    } else if (shop.id === 'garage') {
      const v = p.vehicle;
      this.sub.textContent = v ? `Full repair and a fresh coat of paint for your ${v.spec.name}. A new colour throws off the police.` : 'Drive a car in here to get it fixed.';
      if (v) {
        for (const r of RESPRAYS) {
          item({ name: `Repair + ${r.name}`, desc: `Health ${Math.max(0, Math.round(v.health / 10))}% → 100%`, price: REPAIR_PRICE, swatch: '#' + r.color.toString(16).padStart(6, '0'), onBuy: () => {
            this.repair(v, r.color);
            if (this.game.police.level > 0) {
              this.game.police.wanted.clear();
              this.game.hud.note('New paint. The police lost track of you.', 3000);
            }
            this.close();
          } });
        }
      }
    }
  }

  repair(v, color) {
    v.health = 1000;
    v.fireTime = -1;
    v.smoking = false;
    v.wrecked = false;
    this.game.effects.burning.delete(v);
    if (v.bodyGeo !== v.geo.body) {
      v.bodyGeo.dispose();
      v.bodyGeo = v.geo.body;
      v.body.geometry = v.geo.body;
    }
    if (color !== undefined && !v.isPolice) v.paint.color.set(color);
  }
}
