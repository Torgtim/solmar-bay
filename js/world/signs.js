// Neon hotel signs: one canvas atlas shared by every sign so they all batch together.
import * as THREE from 'three';

export const HOTEL_NAMES = [
  'CORALINE', 'SEAFOAM', 'AZUL MAR', 'SUNRAY', 'SAND DOLLAR', 'BLUE HERON', 'LA PALMA', 'STARLIGHT',
  'OCEANVIEW', 'LUNA', 'MANGO', 'VELA', 'PALMETTO', 'MARISOL', 'SEA GLASS', 'FLAMINGO',
];
const COLORS = ['#ff4fa3', '#3de8ff', '#ffe066', '#47ffb0', '#ff9440', '#b77bff', '#ff5a5a', '#7fb8ff'];

export async function buildSignAtlas(renderer) {
  try {
    await Promise.all([document.fonts.load('80px "Pacifico"'), document.fonts.load('80px "Bebas Neue"')]);
  } catch (e) {
    /* fall back to system fonts */
  }
  const W = 2048;
  const H = 1024;
  const c = document.createElement('canvas');
  c.width = W;
  c.height = H;
  const g = c.getContext('2d');
  g.textAlign = 'center';
  g.textBaseline = 'middle';

  const neon = (draw, color) => {
    g.save();
    g.shadowColor = color;
    g.strokeStyle = color;
    g.shadowBlur = 22;
    g.lineWidth = 9;
    draw('stroke');
    g.shadowBlur = 6;
    g.lineWidth = 4;
    g.strokeStyle = '#ffffff';
    g.globalAlpha = 0.85;
    draw('stroke');
    g.restore();
  };

  HOTEL_NAMES.forEach((name, i) => {
    const color = COLORS[i % COLORS.length];
    // horizontal cell 512 x 128 (4 x 4 grid in the top half)
    const cx = (i % 4) * 512 + 256;
    const cy = Math.floor(i / 4) * 128 + 64;
    const script = i % 2 === 1;
    g.font = script ? '400 70px "Pacifico", cursive' : '400 104px "Bebas Neue", Impact, sans-serif';
    const label = script ? name.charAt(0) + name.slice(1).toLowerCase() : name;
    let w = g.measureText(label).width;
    const sx = Math.min(1, 470 / w);
    neon((mode) => {
      g.save();
      g.translate(cx, cy + (script ? -6 : 4));
      g.scale(sx, 1);
      mode === 'stroke' ? g.strokeText(label, 0, 0) : g.fillText(label, 0, 0);
      g.restore();
    }, color);
    // vertical cell 128 x 512 with stacked letters (bottom half)
    const vx = i * 128 + 64;
    const letters = name.replace(' ', '');
    const step = Math.min(78, 480 / letters.length);
    g.font = `400 ${Math.round(step * 1.05)}px "Bebas Neue", Impact, sans-serif`;
    neon((mode) => {
      for (let k = 0; k < letters.length; k++) {
        const y = 512 + 256 + (k - (letters.length - 1) / 2) * step;
        mode === 'stroke' ? g.strokeText(letters[k], vx, y) : g.fillText(letters[k], vx, y);
      }
    }, color);
  });

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
  const material = new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false, fog: true });
  return {
    material,
    /** UV rect [u0, v0, u1, v1] of the horizontal sign i */
    uvH(i) {
      const x = (i % 4) * 512;
      const y = Math.floor(i / 4) * 128;
      return [x / W, 1 - (y + 128) / H, (x + 512) / W, 1 - y / H];
    },
    uvV(i) {
      const x = i * 128;
      return [x / W, 0, (x + 128) / W, 0.5];
    },
    update(night) {
      material.color.setScalar(0.75 + night * 2.8);
    },
  };
}
