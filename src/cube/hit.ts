// Where a ray first meets a voxel that shows, worked out on the CPU from the cube's levels by the
// ray-cast's own rules (shaders.ts): a voxel's filtered level (FILTER_FS: the lower of its own and
// its k-th highest neighbour's, plus a hashed sub-level), the threshold and the bore (carved()).
// main.ts uses it to take the camera right up to one voxel at the actuator's station.

import type { V3 } from './orbitCamera.ts';

/** A cube's levels, n³ of them, x fastest (see cubeFile.ts). */
export interface Volume {
  bytes: Uint8Array;
  n: number;
}

/** What decides whether a voxel shows, as the view draws it. */
export interface ShowRules {
  k: number; // the filter's neighbour count (View.filterK)
  threshold: number; // in levels (View.threshold)
  levels: number; // CHAOS.levels
  offset: V3; // where the box starts in the tiled volume, in voxels (View.offset)
  carve: [number, number, number, number]; // the bore: its axis and radius in box units; radius 0 for none (View.carve)
}

/**
 * How far along the ray from `origin` in unit direction `dir` (box units, the box spanning -1..1)
 * it first enters a voxel that shows, or null if it leaves the box without meeting one.
 */
export function firstShown(volume: Volume, rules: ShowRules, origin: V3, dir: V3): number | null {
  const { n } = volume;
  // Into the box.
  let tNear = 0;
  let tFar = Infinity;
  for (let i = 0; i < 3; i++) {
    const a = (-1 - origin[i]) / dir[i];
    const b = (1 - origin[i]) / dir[i];
    tNear = Math.max(tNear, Math.min(a, b));
    tFar = Math.min(tFar, Math.max(a, b));
  }
  if (tNear > tFar) return null;

  // Through it a cell at a time, in cell units of the tiled volume (Amanatides and Woo).
  const scale = n / 2; // cells per box unit
  const p = origin.map((o, i) => (o + dir[i] * tNear + 1) * scale + rules.offset[i]);
  // The cell just inside: a ray entering through a far face starts exactly on the next cell's edge.
  const cell = p.map((v, i) => Math.floor(v + dir[i] * 1e-6));
  const step = dir.map(Math.sign);
  const tDelta = dir.map(d => Math.abs(1 / (d * scale)));
  const tMax = dir.map((d, i) => {
    if (d === 0) return Infinity;
    const edge = d > 0 ? cell[i] + 1 : cell[i];
    return tNear + (edge - p[i]) / (d * scale);
  });
  let t = tNear;
  while (t <= tFar) {
    if (shows(volume, rules, cell)) return t;
    const axis = tMax[0] < tMax[1] ? (tMax[0] < tMax[2] ? 0 : 2) : tMax[1] < tMax[2] ? 1 : 2;
    t = tMax[axis];
    tMax[axis] += tDelta[axis];
    cell[axis] += step[axis];
  }
  return null;
}

/** Whether a cell of the tiled volume shows: RENDER_FS's margin() >= 0. */
export function shows(volume: Volume, rules: ShowRules, cell: number[]): boolean {
  const { n } = volume;
  const wrapped = cell.map(c => ((c % n) + n) % n);
  const level = (filtered(volume, rules.k, wrapped) << 8 | order(wrapped)) / 256;
  return level - rules.threshold - carved(n, rules, cell) * (rules.levels + 1) >= 0;
}

/** FILTER_FS: the lower of a cell's level and its k-th highest neighbour's (of 26, wrapping). */
function filtered({ bytes, n }: Volume, k: number, [x, y, z]: number[]): number {
  const level = (cx: number, cy: number, cz: number) =>
    bytes[((cx + n) % n) + n * (((cy + n) % n) + n * ((cz + n) % n))];
  const own = level(x, y, z);
  if (k <= 0) return own;
  if (k > 26) return 0;
  let i = 0;
  for (let dz = -1; dz <= 1; dz++)
    for (let dy = -1; dy <= 1; dy++)
      for (let dx = -1; dx <= 1; dx++) if (dx || dy || dz) around[i++] = level(x + dx, y + dy, z + dz);
  around.sort(); // ascending, so the k-th highest is k from the end
  return Math.min(own, around[26 - k]);
}
const around = new Uint8Array(26);

/** FILTER_FS's order(): a hashed sub-level 0..255, so equal levels don't all appear at once. */
function order([x, y, z]: number[]): number {
  let h = (Math.imul(x, 73856093) ^ Math.imul(y, 19349663) ^ Math.imul(z, 83492791)) >>> 0;
  h = (h ^ (h >>> 15)) >>> 0;
  h = Math.imul(h, 0x2c1b3c6d) >>> 0;
  h = (h ^ (h >>> 12)) >>> 0;
  h = Math.imul(h, 0x297a2d39) >>> 0;
  h = (h ^ (h >>> 15)) >>> 0;
  return h >>> 24;
}

/** carved(): how much of a cell the bore takes, 0..1. */
function carved(n: number, { offset, carve }: ShowRules, cell: number[]): number {
  const [ax, ay, az, radius] = carve;
  if (radius <= 0) return 0;
  const q = cell.map((c, i) => (c + 0.5 - offset[i]) * (2 / n) - 1);
  const along = Math.max(q[0] * ax + q[1] * ay + q[2] * az, 0);
  const off = Math.hypot(q[0] - ax * along, q[1] - ay * along, q[2] - az * along);
  return 1 - smoothstep(0.85 * radius, radius, off);
}

function smoothstep(lo: number, hi: number, x: number): number {
  const t = Math.min(1, Math.max(0, (x - lo) / (hi - lo)));
  return t * t * (3 - 2 * t);
}
