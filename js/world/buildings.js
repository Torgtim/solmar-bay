// Building planning (what goes on each block) and geometry emission.
import { HOTEL_NAMES } from './signs.js';

const PASTELS = [
  [1.0, 0.79, 0.84], [0.78, 0.96, 0.87], [0.79, 0.89, 1.0], [1.0, 0.95, 0.74], [1.0, 0.85, 0.72],
  [0.9, 0.83, 1.0], [1, 1, 1], [0.84, 0.98, 0.97], [1.0, 0.9, 0.9],
];
const WARM = [[1, 1, 1], [1, 0.96, 0.9], [0.98, 0.91, 0.84], [1, 0.93, 0.8], [0.95, 0.88, 0.8]];
const NEUTRAL = [[1, 1, 1], [0.95, 0.96, 0.98], [0.93, 0.9, 0.85], [0.86, 0.87, 0.89], [0.98, 0.94, 0.88]];
const GLASSY = [[0.72, 0.87, 1.0], [0.78, 1.0, 0.92], [1.0, 0.86, 0.72], [0.9, 0.92, 0.95], [0.66, 0.78, 0.96]];
const GROUND = 4.5; // ground-floor height (shops / lobbies)

const snap3 = (v) => Math.round(v / 3) * 3;

/** Split a length into lots (multiples of 3 m) separated by small gaps. */
function splitLength(rng, total, minW, maxW, gaps = [0, 3, 3, 6]) {
  const lots = [];
  let pos = 0;
  while (total - pos >= minW) {
    let w = snap3(rng.range(minW, maxW));
    if (total - pos - w < minW) w = Math.floor((total - pos) / 3) * 3;
    if (w < minW) break;
    lots.push([pos, pos + w]);
    pos += w + rng.pick(gaps);
  }
  return lots;
}

function part(x0, x1, z0, z1, y0, y1, style, tint, shop) {
  return { x0, x1, z0, z1, y0, y1, style, tint, shop };
}

/**
 * Returns building descriptions for one city block plus special features
 * (hotel terraces, gas station, parking lot) for the city builder.
 */
export function planBlock(block, rng, hotelCounter) {
  const out = { buildings: [], terraces: [], gas: null, lot: null };
  const px0 = block.x0 + 4;
  const px1 = block.x1 - 4;
  const pz0 = block.z0 + 4;
  const pz1 = block.z1 - 4;
  const depthZ = pz1 - pz0;

  const addSimple = (x0, x1, z0, z1, floors, style, tint, shop, extra = {}) => {
    const h = GROUND + floors * (style === 'glass' ? 4 : 3);
    out.buildings.push({
      parts: [part(x0, x1, z0, z1, 0, h, style, tint, shop)],
      h, style, uOff: rng.int(0, 11) * 3, roofTop: h, footprint: [x0, x1, z0, z1], ...extra,
    });
  };

  if (block.zone === 'deco') {
    // East row: hotels facing the beach road, each with a cafe terrace.
    for (const [a, b] of splitLength(rng, depthZ, 21, 36, [3, 3, 6])) {
      const depth = snap3(rng.range(24, 33));
      const x1 = px1 - 5;
      const x0 = x1 - depth;
      const floors = rng.int(3, 7);
      const tint = rng.pick(PASTELS);
      const name = hotelCounter.next++ % HOTEL_NAMES.length;
      addSimple(x0, x1, pz0 + a, pz0 + b, floors, 'deco', tint, true, { hotel: { name, front: 'px' } });
      out.terraces.push({ x0: x1, x1: px1, z0: pz0 + a, z1: pz0 + b });
    }
    // West row: smaller deco / mediterranean apartments
    for (const [a, b] of splitLength(rng, depthZ, 18, 30)) {
      const depth = snap3(rng.range(18, 27));
      const med = rng.chance(0.4);
      addSimple(px0, px0 + depth, pz0 + a, pz0 + b, rng.int(2, 4), med ? 'med' : 'deco', med ? rng.pick(WARM) : rng.pick(PASTELS), rng.chance(0.6));
    }
    return out;
  }

  if (block.zone === 'midtown') {
    const lotsW = splitLength(rng, depthZ, 18, 33);
    lotsW.forEach(([a, b], k) => {
      // gas station takes the north-east corner lot
      if (block.gas && k === 0) {
        out.gas = { x0: px1 - 39, x1: px1, z0: pz0 + a, z1: pz0 + b };
        return;
      }
      for (const side of ['w', 'e']) {
        const depth = snap3(rng.range(24, 36));
        const x0 = side === 'w' ? px0 : px1 - depth;
        const x1 = side === 'w' ? px0 + depth : px1;
        const r = rng.next();
        const style = r < 0.35 ? 'apartment' : r < 0.6 ? 'office' : r < 0.82 ? 'med' : 'deco';
        const tint = style === 'deco' ? rng.pick(PASTELS) : style === 'med' ? rng.pick(WARM) : rng.pick(NEUTRAL);
        const floors = style === 'office' ? rng.int(3, 9) : rng.int(2, 7);
        addSimple(x0, x1, pz0 + a, pz0 + b, floors, style, tint, true);
      }
    });
    return out;
  }

  // bayside: towers and condos
  const lots = splitLength(rng, depthZ, 30, 51, [6, 9]);
  lots.forEach(([a, b], k) => {
    const z0 = pz0 + a;
    const z1 = pz0 + b;
    if (block.parkingLot && k === lots.length - 1) {
      out.lot = { x0: px0 + 3, x1: px1 - 3, z0, z1 };
      return;
    }
    if (rng.chance(0.55)) {
      // podium + glass tower
      const pf = rng.int(1, 3);
      const ph = GROUND + pf * 3;
      const ins = 6;
      const tf = rng.int(9, 30);
      const th = ph + tf * 4;
      const tint = rng.pick(GLASSY);
      const podTint = rng.pick(NEUTRAL);
      const tx0 = px0 + ins + rng.int(0, 2) * 3;
      const tx1 = px1 - ins - rng.int(0, 2) * 3;
      const tz0 = z0 + ins;
      const tz1 = z1 - ins;
      out.buildings.push({
        parts: [
          part(px0, px1, z0, z1, 0, ph, rng.chance(0.5) ? 'office' : 'apartment', podTint, true),
          part(tx0, tx1, tz0, tz1, ph, th, 'glass', tint, false),
        ],
        h: th, style: 'glass', uOff: rng.int(0, 11) * 3, roofTop: th, footprint: [tx0, tx1, tz0, tz1],
        podium: { h: ph, footprint: [px0, px1, z0, z1] }, tower: true,
      });
    } else {
      const floors = rng.int(7, 19);
      addSimple(px0 + 3, px1 - 3, z0, z1, floors, 'apartment', rng.pick(NEUTRAL), true);
    }
  });
  return out;
}

/** Writes the walls and roof of one building part into the mesh batch. */
export function emitBuilding(batch, building) {
  const u0 = building.uOff;
  for (const p of building.parts) {
    const fac = batch.get('f_' + p.style);
    for (const side of ['px', 'nx', 'pz', 'nz']) {
      if (p.shop && p.y0 === 0) {
        batch.get('storefront').wall(side, p.x0, p.z0, p.x1, p.z1, 0, GROUND, (s, y) => [(s + u0 * 2) / 24, y / GROUND]);
        fac.wall(side, p.x0, p.z0, p.x1, p.z1, GROUND, p.y1, (s, y) => [(s + u0) / 12, (y - GROUND) / 12], p.tint);
      } else {
        fac.wall(side, p.x0, p.z0, p.x1, p.z1, p.y0, p.y1, (s, y) => [(s + u0) / 12, (y - GROUND) / 12], p.tint);
      }
    }
    batch.get('roof').floor(p.x0, p.z0, p.x1, p.z1, p.y1, 6);
  }
}

export { GROUND };
