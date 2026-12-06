// The city plan for Solmar Bay as plain data: roads, blocks, districts and
// parking. Geometry builders, the minimap and spawners all read from this.

export const WATER_LEVEL = -1.2;

export function buildLayout() {
  const island = { x0: -330, x1: 232, z0: -420, z1: 420 };

  // North-south roads (x = centre line). The beach road is narrower and has parking.
  const nsRoads = [
    { x: -300, w: 14, lanes: 4, parking: false, name: 'Bayshore Avenue' },
    { x: -200, w: 14, lanes: 4, parking: false, name: 'Royal Palm Avenue' },
    { x: -100, w: 14, lanes: 4, parking: false, name: 'Hibiscus Avenue' },
    { x: 0, w: 14, lanes: 4, parking: false, name: 'Marina Boulevard' },
    { x: 100, w: 14, lanes: 4, parking: false, name: 'Seabreeze Avenue' },
    { x: 205, w: 12, lanes: 2, parking: true, name: 'Coral Drive' },
  ];
  // East-west roads (z = centre line). North is -Z.
  const ewRoads = [
    { z: -390, w: 12, lanes: 2, parking: true, name: 'Tarpon Street' },
    { z: -260, w: 12, lanes: 2, parking: true, name: 'Heron Street' },
    { z: -130, w: 12, lanes: 2, parking: true, name: 'Seagrape Street' },
    { z: 0, w: 14, lanes: 4, parking: false, name: 'Causeway Boulevard' },
    { z: 130, w: 12, lanes: 2, parking: true, name: 'Mango Street' },
    { z: 260, w: 12, lanes: 2, parking: true, name: 'Pelican Street' },
    { z: 390, w: 12, lanes: 2, parking: true, name: 'Sunrise Street' },
  ];
  const zMin = ewRoads[0].z;
  const zMax = ewRoads[ewRoads.length - 1].z;
  const xMin = nsRoads[0].x;
  const xMax = nsRoads[nsRoads.length - 1].x;

  const roads = [];
  for (const r of nsRoads) roads.push({ ...r, dir: 'ns', x0: r.x, x1: r.x, z0: zMin, z1: zMax });
  for (const r of ewRoads) roads.push({ ...r, dir: 'ew', z0: r.z, z1: r.z, x0: xMin, x1: xMax });

  const intersections = [];
  for (const a of nsRoads) {
    for (const s of ewRoads) {
      const tJunction = a === nsRoads[0] || a === nsRoads[nsRoads.length - 1] || s === ewRoads[0] || s === ewRoads[ewRoads.length - 1];
      intersections.push({ x: a.x, z: s.z, ns: a, ew: s, signal: !tJunction });
    }
  }

  // City blocks between the roads
  const blocks = [];
  for (let i = 0; i < nsRoads.length - 1; i++) {
    for (let j = 0; j < ewRoads.length - 1; j++) {
      const a = nsRoads[i];
      const b = nsRoads[i + 1];
      const s = ewRoads[j];
      const t = ewRoads[j + 1];
      const zone = i <= 1 ? 'bayside' : i <= 3 ? 'midtown' : 'deco';
      let kind = 'city';
      if (i === 2 && j === 4) kind = 'park';
      blocks.push({
        x0: a.x + a.w / 2,
        x1: b.x - b.w / 2,
        z0: s.z + s.w / 2,
        z1: t.z - t.w / 2,
        col: i,
        row: j,
        zone,
        kind,
        gas: i === 3 && j === 1,
        parkingLot: i === 1 && j === 3,
      });
    }
  }
  // Waterfront strips around the edges and the beach promenade
  const W = nsRoads[0].x - nsRoads[0].w / 2;
  const E = xMax + nsRoads[nsRoads.length - 1].w / 2;
  blocks.push({ x0: island.x0, x1: W, z0: island.z0, z1: island.z1, kind: 'waterfront', zone: 'bayside', side: 'w' });
  blocks.push({ x0: W, x1: E, z0: island.z0, z1: zMin - ewRoads[0].w / 2, kind: 'waterfront', zone: 'midtown', side: 'n' });
  blocks.push({ x0: W, x1: E, z0: zMax + ewRoads[ewRoads.length - 1].w / 2, z1: island.z1, kind: 'waterfront', zone: 'midtown', side: 's' });
  const promenade = { x0: E, x1: island.x1, z0: island.z0, z1: island.z1 };

  // Parallel parking along roads that have parking lanes (right-hand traffic)
  const parking = [];
  const SPOT = 6.2;
  for (const s of ewRoads) {
    if (!s.parking) continue;
    for (let i = 0; i < nsRoads.length - 1; i++) {
      const xa = nsRoads[i].x + nsRoads[i].w / 2 + 9;
      const xb = nsRoads[i + 1].x - nsRoads[i + 1].w / 2 - 9;
      for (let x = xa + SPOT / 2; x < xb - SPOT / 2; x += SPOT) {
        parking.push({ x, z: s.z + 4.75, yaw: Math.PI / 2 }); // eastbound side
        parking.push({ x, z: s.z - 4.75, yaw: -Math.PI / 2 }); // westbound side
      }
    }
  }
  for (const a of nsRoads) {
    if (!a.parking) continue;
    for (let j = 0; j < ewRoads.length - 1; j++) {
      const za = ewRoads[j].z + ewRoads[j].w / 2 + 9;
      const zb = ewRoads[j + 1].z - ewRoads[j + 1].w / 2 - 9;
      for (let z = za + SPOT / 2; z < zb - SPOT / 2; z += SPOT) {
        parking.push({ x: a.x + 4.75, z, yaw: Math.PI }); // northbound
        parking.push({ x: a.x - 4.75, z, yaw: 0 }); // southbound
      }
    }
  }

  const park = blocks.find((b) => b.kind === 'park');
  const districtAt = (x, z) => {
    if (x < -1150) return 'Mainland';
    if (x < island.x0 - 2) return 'Solmar Causeway';
    if (x > promenade.x1 - 1) return 'Coral Sands Beach';
    if (x > nsRoads[4].x + 5) return 'Deco Beach';
    if (park && x > park.x0 && x < park.x1 && z > park.z0 && z < park.z1) return 'Flamingo Park';
    if (x > nsRoads[2].x - 5) return 'Midtown';
    return 'Bayside Heights';
  };
  const streetAt = (x, z) => {
    let best = null;
    let bd = 12;
    for (const r of roads) {
      const d = r.dir === 'ns'
        ? (z >= r.z0 - 8 && z <= r.z1 + 8 ? Math.abs(x - r.x) : 1e9)
        : (x >= r.x0 - 8 && x <= r.x1 + 8 ? Math.abs(z - r.z) : 1e9);
      if (d < bd) {
        bd = d;
        best = r;
      }
    }
    if (x < island.x0 - 2 && x > -1150 && Math.abs(z) < 12) return 'Causeway Boulevard';
    if (x > promenade.x0 - 1 && x < promenade.x1 + 1) return 'Ocean Promenade';
    return best ? best.name : '';
  };

  return {
    waterLevel: WATER_LEVEL,
    island,
    nsRoads,
    ewRoads,
    roads,
    intersections,
    blocks,
    promenade,
    beach: { x0: island.x1, waterX: 292 },
    parking,
    bridge: { z: 0, x0: island.x0, x1: -1150, w: 14, height: 9 },
    mainland: { x0: -1520, x1: -1150, z0: -260, z1: 260 },
    spawn: { x: 213.4, z: 64.5, yaw: Math.PI * 1.08 },
    starterCar: { x: 209.75, z: 59.5, yaw: Math.PI, model: 'coupe', color: 0 },
    districtAt,
    streetAt,
    bounds: { x0: -1540, x1: 720, z0: -560, z1: 560 },
  };
}
