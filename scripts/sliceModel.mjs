// Slices a model (binary STL, Z up, mm) into the printer demo's toolpath: each layer's outlines
// as perimeters, solid skin where the layer is a floor or a roof (not covered two layers above or
// below), and sparse diagonal infill elsewhere, turning 90° each layer. Coarse layers and lines,
// so a whole model prints in a few minutes and the layers show. Writes JSON:
// { layer, width, size: [x, y, z], layers: [[[printing 0|1, x0, y0, x1, y1, ...], ...], ...] }:
// each layer a list of polylines, each reached with the nozzle up and then printed (or travelled)
// through; x, y about the model's middle, mm.
//
//   node scripts/sliceModel.mjs model.stl out.json [layer mm = 0.75]

import { readFileSync, writeFileSync } from 'node:fs';

const [input, output, layerArg] = process.argv.slice(2);
const LAYER = Number(layerArg ?? 0.75);
/** Line width; outlines simplified to within this; the grid infill is worked out on; sparse infill spacing (mm). */
const WIDTH = 0.9;
const TOLERANCE = 0.15;
const CELL = 0.3;
const SPARSE = 6;
/** Layers of solid skin at floors and roofs. */
const SKIN = 2;

// Triangles, as [x0, y0, z0, x1, ..., z2], the model centred over the origin and standing on z = 0.
const data = readFileSync(input);
const count = data.readUInt32LE(80);
const triangles = new Float32Array(count * 9);
for (let t = 0; t < count; t++) for (let k = 0; k < 9; k++) triangles[t * 9 + k] = data.readFloatLE(84 + t * 50 + 12 + k * 4);
const min = [Infinity, Infinity, Infinity];
const max = [-Infinity, -Infinity, -Infinity];
for (let i = 0; i < triangles.length; i++) {
  min[i % 3] = Math.min(min[i % 3], triangles[i]);
  max[i % 3] = Math.max(max[i % 3], triangles[i]);
}
const shift = [-(min[0] + max[0]) / 2, -(min[1] + max[1]) / 2, -min[2]];
for (let i = 0; i < triangles.length; i++) triangles[i] += shift[i % 3];
const size = [0, 1, 2].map((k) => max[k] - min[k]);
const layerCount = Math.floor(size[2] / LAYER);

/** The model's outlines at height z: closed loops of [x, y]. */
function outlines(z) {
  const segments = [];
  for (let t = 0; t < count; t++) {
    const o = t * 9;
    const zs = [triangles[o + 2], triangles[o + 5], triangles[o + 8]];
    if (Math.min(...zs) > z || Math.max(...zs) <= z) continue;
    const cut = [];
    for (const [a, b] of [[0, 1], [1, 2], [2, 0]]) {
      const [za, zb] = [zs[a], zs[b]];
      if ((za <= z) === (zb <= z)) continue;
      const s = (z - za) / (zb - za);
      cut.push([triangles[o + a * 3] + s * (triangles[o + b * 3] - triangles[o + a * 3]), triangles[o + a * 3 + 1] + s * (triangles[o + b * 3 + 1] - triangles[o + a * 3 + 1])]);
    }
    if (cut.length === 2) segments.push(cut);
  }
  // Join segments end to end into loops.
  const key = ([x, y]) => `${Math.round(x * 1e4)},${Math.round(y * 1e4)}`;
  const byEnd = new Map();
  segments.forEach((s, i) => {
    for (const end of [0, 1]) {
      const k = key(s[end]);
      if (!byEnd.has(k)) byEnd.set(k, []);
      byEnd.get(k).push([i, end]);
    }
  });
  const used = new Uint8Array(segments.length);
  const loops = [];
  for (let i = 0; i < segments.length; i++) {
    if (used[i]) continue;
    used[i] = 1;
    const loop = [segments[i][0], segments[i][1]];
    for (;;) {
      const next = (byEnd.get(key(loop[loop.length - 1])) ?? []).find(([j]) => !used[j]);
      if (!next) break;
      const [j, end] = next;
      used[j] = 1;
      loop.push(segments[j][1 - end]);
    }
    if (loop.length > 3) loops.push(simplifyClosed(loop, TOLERANCE));
  }
  return loops.filter((l) => l.length >= 3 && perimeter(l) > 2 * WIDTH);
}

/** Which grid cells are inside the loops (even-odd), as a row-major mask. */
const columns = Math.ceil(size[0] / CELL) + 4;
const rows = Math.ceil(size[1] / CELL) + 4;
const cellX = (i) => -size[0] / 2 + (i - 2 + 0.5) * CELL;
const cellY = (j) => -size[1] / 2 + (j - 2 + 0.5) * CELL;
function inside(loops) {
  const mask = new Uint8Array(columns * rows);
  for (let j = 0; j < rows; j++) {
    const y = cellY(j);
    const crossings = [];
    for (const loop of loops) {
      for (let k = 0; k < loop.length; k++) {
        const [a, b] = [loop[k], loop[(k + 1) % loop.length]];
        if ((a[1] <= y) !== (b[1] <= y)) crossings.push(a[0] + ((y - a[1]) / (b[1] - a[1])) * (b[0] - a[0]));
      }
    }
    crossings.sort((p, q) => p - q);
    for (let k = 0; k + 1 < crossings.length; k += 2) {
      for (let i = 0; i < columns; i++) if (cellX(i) > crossings[k] && cellX(i) < crossings[k + 1]) mask[j * columns + i] = 1;
    }
  }
  return mask;
}
/** A mask shrunk by `cells` all round. */
function erode(mask, cells) {
  let current = mask;
  for (let n = 0; n < cells; n++) {
    const next = new Uint8Array(current.length);
    for (let j = 1; j < rows - 1; j++) {
      for (let i = 1; i < columns - 1; i++) {
        const c = j * columns + i;
        next[c] = current[c] & current[c - 1] & current[c + 1] & current[c - columns] & current[c + columns];
      }
    }
    current = next;
  }
  return current;
}

console.time('slice');
const loopsByLayer = Array.from({ length: layerCount }, (_, k) => outlines((k + 0.5) * LAYER));
const masks = loopsByLayer.map(inside);
console.timeEnd('slice');

const round = (v) => Math.round(v * 10) / 10;
let printed = 0;
const layers = loopsByLayer.map((loops, k) => {
  const polylines = [];
  // Perimeters, from wherever the nozzle is, each nearest next.
  let at = [0, 0];
  const remaining = loops.slice();
  while (remaining.length) {
    let best = 0;
    let start = 0;
    let nearest = Infinity;
    remaining.forEach((loop, i) => loop.forEach((p, s) => {
      const d = Math.hypot(p[0] - at[0], p[1] - at[1]);
      if (d < nearest) [nearest, best, start] = [d, i, s];
    }));
    const [loop] = remaining.splice(best, 1);
    const ring = [...loop.slice(start), ...loop.slice(0, start), loop[start]];
    polylines.push([1, ...ring.flat()]);
    at = ring[ring.length - 1];
  }
  // Infill inside the perimeters: solid where nothing (or the edge of nothing) is within SKIN layers above or below.
  const fill = erode(masks[k], Math.round(WIDTH / CELL));
  const covered = (n) => (n >= 0 && n < layerCount ? masks[n] : new Uint8Array(columns * rows));
  const solid = new Uint8Array(fill.length);
  for (let c = 0; c < fill.length; c++) {
    if (!fill[c]) continue;
    let skin = false;
    for (let n = 1; n <= SKIN; n++) skin ||= !covered(k + n)[c] || !covered(k - n)[c];
    solid[c] = skin ? 1 : 0;
  }
  const sparse = fill.map((v, c) => v & (1 - solid[c]));
  // Lines at 45°, the other way each layer: solid ones a line width apart, sparse ones further.
  const angle = (k % 2 ? -1 : 1) * (Math.PI / 4);
  const [u, v] = [[Math.cos(angle), Math.sin(angle)], [-Math.sin(angle), Math.cos(angle)]];
  const reach = Math.hypot(size[0], size[1]) / 2 + 2;
  const runs = [];
  for (const [mask, spacing] of [[solid, WIDTH], [sparse, SPARSE]]) {
    for (let c = -reach; c <= reach; c += spacing) {
      let run = null;
      for (let s = -reach; s <= reach + CELL; s += CELL / 2) {
        const [x, y] = [u[0] * s + v[0] * c, u[1] * s + v[1] * c];
        const [i, j] = [Math.floor((x + size[0] / 2) / CELL) + 2, Math.floor((y + size[1] / 2) / CELL) + 2];
        const on = i >= 0 && j >= 0 && i < columns && j < rows && mask[j * columns + i];
        if (on && !run) run = [[x, y], [x, y]];
        else if (on) run[1] = [x, y];
        else if (run) {
          if (Math.hypot(run[1][0] - run[0][0], run[1][1] - run[0][1]) > WIDTH) runs.push(run);
          run = null;
        }
      }
    }
  }
  // Each run from the end nearest the last.
  while (runs.length) {
    let best = 0;
    let flip = false;
    let nearest = Infinity;
    runs.forEach((r, i) => r.forEach((p, e) => {
      const d = Math.hypot(p[0] - at[0], p[1] - at[1]);
      if (d < nearest) [nearest, best, flip] = [d, i, e === 1];
    }));
    const [run] = runs.splice(best, 1);
    if (flip) run.reverse();
    polylines.push([1, ...run.flat()]);
    at = run[1];
  }
  return polylines.map(([printing, ...xy]) => {
    for (let i = 2; i < xy.length; i += 2) printed += Math.hypot(xy[i] - xy[i - 2], xy[i + 1] - xy[i - 1]);
    return [printing, ...xy.map(round)];
  });
});

writeFileSync(output, `${JSON.stringify({ layer: LAYER, width: WIDTH, size: size.map(round), layers })}\n`);
console.log(`${layerCount} layers, ${Math.round(printed / 1000)} m printed, ${layers.reduce((n, l) => n + l.length, 0)} polylines`);

function perimeter(loop) {
  return loop.reduce((sum, p, i) => sum + Math.hypot(p[0] - loop[(i + 1) % loop.length][0], p[1] - loop[(i + 1) % loop.length][1]), 0);
}

/** A closed loop simplified (Ramer-Douglas-Peucker), split at its two points furthest apart. */
function simplifyClosed(loop, tolerance) {
  if (loop.length > 1 && Math.hypot(loop[0][0] - loop[loop.length - 1][0], loop[0][1] - loop[loop.length - 1][1]) < 1e-6) loop = loop.slice(0, -1);
  let far = 0;
  let index = 0;
  loop.forEach((p, i) => {
    const d = Math.hypot(p[0] - loop[0][0], p[1] - loop[0][1]);
    if (d > far) [far, index] = [d, i];
  });
  const a = simplify(loop.slice(0, index + 1), tolerance);
  const b = simplify([...loop.slice(index), loop[0]], tolerance);
  return [...a.slice(0, -1), ...b.slice(0, -1)];
}

function simplify(points, tolerance) {
  if (points.length < 3) return points;
  const [a, b] = [points[0], points[points.length - 1]];
  const [dx, dy] = [b[0] - a[0], b[1] - a[1]];
  const span = Math.hypot(dx, dy);
  let [far, index] = [0, 0];
  for (let i = 1; i < points.length - 1; i++) {
    const [px, py] = [points[i][0] - a[0], points[i][1] - a[1]];
    const d = span > 0 ? Math.abs(px * dy - py * dx) / span : Math.hypot(px, py);
    if (d > far) [far, index] = [d, i];
  }
  if (far <= tolerance) return [a, b];
  return [...simplify(points.slice(0, index + 1), tolerance).slice(0, -1), ...simplify(points.slice(index), tolerance)];
}
