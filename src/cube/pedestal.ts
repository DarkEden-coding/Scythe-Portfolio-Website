// Picking a voxel for a project's live view to stand on (Station.dive, see main.ts): one the
// station's camera can see, near the cube's centre, with its top face open to a pocket of empty
// space big enough to look around in, and as few voxels beside it as there are to choose from.
// It walks thousands of rays through the volume, so it runs on a worker (pedestal.worker.ts).

import { firstShown, shows, type ShowRules, type Volume } from './hit.ts';
import type { V3 } from './orbitCamera.ts';

export interface PedestalSearch {
  rules: ShowRules;
  eye: V3; // the station's camera
  forward: V3;
  right: V3;
  up: V3;
  focal: number; // in half view heights
  reach: [number, number]; // how far across and up the view to look, in half view heights from its centre
  rays: number; // rays cast per side of that area
  pocket: number; // cells of empty space needed above the top face, every way
}

export interface Pedestal {
  cell: V3; // in the tiled volume (see RENDER_FS)
  top: V3; // the middle of its top face, in box units
  clutter: number; // voxels showing beside it, within the pocket's reach
}

/** Voxels to stand on, best first: nearest the box's centre, with clutter beside them counting against. */
export function findPedestals(volume: Volume, search: PedestalSearch): Pedestal[] {
  const { rules, eye, forward, right, up, focal, reach, rays, pocket } = search;
  const { n } = volume;
  const show = cachedShows(volume, rules);
  const cellOf = (p: number[]) => p.map((v, i) => Math.floor(((v + 1) * n) / 2 + rules.offset[i])) as V3;

  // The voxels the station's camera sees across the middle of its view.
  const seen = new Map<string, V3>();
  for (let i = 0; i < rays; i++) {
    for (let j = 0; j < rays; j++) {
      const u = (2 * i / (rays - 1) - 1) * reach[0], v = (2 * j / (rays - 1) - 1) * reach[1];
      const dir = normalize(forward.map((f, a) => f * focal + right[a] * u + up[a] * v) as V3);
      const t = firstShown(volume, rules, eye, dir);
      if (t === null) continue;
      const cell = cellOf(eye.map((e, a) => e + dir[a] * (t + 0.01 * (2 / n)))); // just inside the voxel it meets
      seen.set(cell.join(), cell);
    }
  }

  const found: Pedestal[] = [];
  for (const [x, y, z] of seen.values()) {
    let open = true;
    let clutter = 0;
    for (let dy = 0; dy <= pocket && open; dy++) {
      for (let dx = -pocket; dx <= pocket && open; dx++) {
        for (let dz = -pocket; dz <= pocket; dz++) {
          if ((!dx && !dy && !dz) || Math.hypot(dx, dz) > pocket + 0.5 || !show(x + dx, y + dy, z + dz)) continue;
          if (dy > 0) { open = false; break; }
          clutter++;
        }
      }
    }
    if (!open) continue;
    const top = [x + 0.5, y + 1, z + 0.5].map((c, i) => (c - rules.offset[i]) * (2 / n) - 1) as V3;
    found.push({ cell: [x, y, z], top, clutter });
  }
  const score = (p: Pedestal) => Math.hypot(...p.top) + p.clutter * CLUTTER;
  return found.sort((a, b) => score(a) - score(b));
}

/** How much a voxel beside a pedestal counts against it, in box units of distance from the centre. */
const CLUTTER = 0.03;

/** Whether a camera moving through `points` (box units) stays clear of every voxel that shows. */
export function clearPath(volume: Volume, rules: ShowRules, points: V3[]): boolean {
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1];
    const along = points[i].map((p, k) => p - a[k]) as V3;
    const length = Math.hypot(...along);
    if (length === 0) continue;
    const hit = firstShown(volume, rules, a, along.map(v => v / length) as V3);
    if (hit !== null && hit <= length) return false;
  }
  return true;
}

/** How high the sun may stand over a pedestal, radians above the horizon: high enough that the model's
 * shadow stays on the voxel, low enough to look like sunlight rather than a spotlight. */
const SUN_ELEVATION: [number, number] = [0.6, 1.35];

/**
 * A direction (unit vector, box space) for the sun to shine onto `top` (the middle of a pedestal's
 * top face, box units) from, with no voxel in the way of any of the face's middle: the one nearest
 * `prefer` of those tried. Null if every way is blocked.
 */
export function sunInto(volume: Volume, rules: ShowRules, top: V3, prefer: V3): V3 | null {
  const cell = 2 / volume.n;
  const spots = [[0, 0], [0.3, 0], [-0.3, 0], [0, 0.3], [0, -0.3]].map(([a, b]) => [top[0] + a * cell, top[1] + 0.05 * cell, top[2] + b * cell] as V3);
  const ways: V3[] = [];
  for (let e = SUN_ELEVATION[0]; e <= SUN_ELEVATION[1] + 1e-9; e += (SUN_ELEVATION[1] - SUN_ELEVATION[0]) / 6) {
    for (let a = 0; a < 36; a++) {
      const azimuth = (a / 36) * 2 * Math.PI;
      ways.push([Math.cos(e) * Math.cos(azimuth), Math.sin(e), Math.cos(e) * Math.sin(azimuth)]);
    }
  }
  const towards = (d: V3) => d[0] * prefer[0] + d[1] * prefer[1] + d[2] * prefer[2];
  ways.sort((a, b) => towards(b) - towards(a));
  return ways.find(way => spots.every(spot => firstShown(volume, rules, spot, way) === null)) ?? null;
}

/** `shows` for whole cells, remembered: the pocket checks look at the same cells many times. */
function cachedShows(volume: Volume, rules: ShowRules): (x: number, y: number, z: number) => boolean {
  const known = new Map<number, boolean>();
  const span = 4 * volume.n; // tiled coordinates stay within a few volumes of the box
  return (x, y, z) => {
    const key = (x + span) + 8 * volume.n * ((y + span) + 8 * volume.n * (z + span));
    let value = known.get(key);
    if (value === undefined) known.set(key, (value = shows(volume, rules, [x, y, z])));
    return value;
  };
}

function normalize(v: V3): V3 {
  const l = Math.hypot(...v);
  return [v[0] / l, v[1] / l, v[2] / l];
}
