// Uniform objects shared by many materials. Updating `.value` here updates
// every shader that references it (time of day, wind, night lights).
import * as THREE from 'three';

export const SHARED = {
  time: { value: 0 },
  night: { value: 0 }, // 0 = full daylight, 1 = night (drives lit windows, lamps, neon)
  litFrac: { value: 0.45 }, // share of windows with lights on
  wind: { value: 1 },
  sunDir: { value: new THREE.Vector3(0, 1, 0) },
  macro: { value: null }, // low-frequency noise texture for breaking up tiling
  waterLevel: -1.2,
};

// Collision groups (Rapier interaction groups: membership << 16 | filter)
export const GROUP = {
  STATIC: 1 << 0,
  VEHICLE: 1 << 1,
  PLAYER: 1 << 2,
  PROP: 1 << 3,
  PED: 1 << 4,
  ALL: 0xffff,
};
export const groups = (membership, filter) => ((membership & 0xffff) << 16) | (filter & 0xffff);
