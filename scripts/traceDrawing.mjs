// Traces line art (an SVG of filled strokes) into pen strokes for the arm's drawing demo: renders
// it, thins every stroke to its centre line (Zhang-Suen), follows the centre lines into polylines,
// drops stubs, simplifies them, and orders them so the pen travels little with it up. Writes JSON:
// { width, height, strokes: [[x, y], ...][] } in mm, y up, for a drawing `width` mm across.
//
//   node scripts/traceDrawing.mjs art.svg out.json [width mm = 240]

import { readFileSync, writeFileSync } from 'node:fs';
import { launchBrowser } from '../bench/browser.mjs';

const [input, output, widthArg] = process.argv.slice(2);
const WIDTH_MM = Number(widthArg ?? 240);
/** Pixels across the rendering; stubs shorter than this many pixels are dropped. */
const PIXELS = 1600;
const SPUR = 12;
/** Simplifying tolerance, and how near the next stroke must start to carry on without lifting, in mm. */
const TOLERANCE = 0.25;
const JOIN = 0.8;

// Render in a browser: the SVG as an image (so none of its scripts run), read back as pixels.
const browser = await launchBrowser();
const page = await browser.newPage();
const svg = `data:image/svg+xml;base64,${readFileSync(input).toString('base64')}`;
const { width, height, ink } = await page.evaluate(async (src, pixels) => {
  const image = new Image();
  image.src = src;
  await image.decode();
  const width = pixels;
  const height = Math.round((pixels * image.naturalHeight) / image.naturalWidth);
  const canvas = Object.assign(document.createElement('canvas'), { width: width + 4, height: height + 4 });
  const context = canvas.getContext('2d');
  context.fillStyle = '#fff';
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.drawImage(image, 2, 2, width, height);
  const { data } = context.getImageData(0, 0, canvas.width, canvas.height);
  const ink = [];
  for (let i = 0; i < data.length; i += 4) ink.push(data[i] < 128 ? 1 : 0);
  return { width: canvas.width, height: canvas.height, ink };
}, svg, PIXELS);
await browser.close();

const grid = Uint8Array.from(ink);
const at = (x, y) => (x < 0 || y < 0 || x >= width || y >= height ? 0 : grid[y * width + x]);
// Neighbours clockwise from north: P2..P9 in Zhang and Suen's terms.
const ring = [[0, -1], [1, -1], [1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0], [-1, -1]];

// Zhang-Suen thinning.
for (let changed = true; changed; ) {
  changed = false;
  for (const pass of [0, 1]) {
    const remove = [];
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        if (!at(x, y)) continue;
        const p = ring.map(([dx, dy]) => at(x + dx, y + dy));
        const count = p.reduce((a, b) => a + b, 0);
        if (count < 2 || count > 6) continue;
        let transitions = 0;
        for (let i = 0; i < 8; i++) if (!p[i] && p[(i + 1) % 8]) transitions++;
        if (transitions !== 1) continue;
        if (pass === 0 ? p[0] * p[2] * p[4] || p[2] * p[4] * p[6] : p[0] * p[2] * p[6] || p[0] * p[4] * p[6]) continue;
        remove.push(y * width + x);
      }
    }
    for (const i of remove) grid[i] = 0;
    if (remove.length) changed = true;
  }
}

// Follow the centre lines: from each end or junction along each way out until the next, then round any loops left.
// A diagonal neighbour only where no side neighbour joins the two already, so a staircase is a line, not a run of junctions.
const neighbours = (i) => {
  const [x, y] = [i % width, Math.floor(i / width)];
  return ring
    .filter(([dx, dy]) => at(x + dx, y + dy) && (dx === 0 || dy === 0 || (!at(x + dx, y) && !at(x, y + dy))))
    .map(([dx, dy]) => (y + dy) * width + x + dx);
};
const degree = (i) => neighbours(i).length;
const used = new Set();
const key = (a, b) => (a < b ? `${a},${b}` : `${b},${a}`);
const paths = [];
const walk = (from, next) => {
  const path = [from, next];
  used.add(key(from, next));
  let [previous, current] = [from, next];
  while (degree(current) === 2) {
    const ahead = neighbours(current).find((n) => n !== previous && !used.has(key(current, n)));
    if (ahead === undefined) break;
    used.add(key(current, ahead));
    [previous, current] = [current, ahead];
    path.push(current);
  }
  return path;
};
for (let i = 0; i < grid.length; i++) {
  if (!grid[i] || degree(i) === 2) continue;
  for (const n of neighbours(i)) if (!used.has(key(i, n))) paths.push(walk(i, n));
}
for (let i = 0; i < grid.length; i++) {
  if (!grid[i]) continue;
  for (const n of neighbours(i)) if (!used.has(key(i, n))) paths.push(walk(i, n));
}

// Pixels to mm (y up), stubs off a junction dropped, simplified.
const scale = WIDTH_MM / PIXELS;
const toMm = (i) => [(i % width - 2) * scale, (height - 2 - Math.floor(i / width)) * scale];
const isEnd = (i) => degree(i) === 1;
let strokes = paths
  .filter((p) => p.length >= SPUR || isEnd(p[0]) === isEnd(p[p.length - 1]))
  .map((p) => simplify(p.map(toMm), TOLERANCE));

// Order: from the leftmost start, each time the nearest stroke end next (drawn from that end);
// strokes that start where the last ended are joined into one.
const ordered = [];
let pen = [-Infinity, 0];
strokes.sort((a, b) => a[0][0] - b[0][0]);
while (strokes.length) {
  let best = 0;
  let flip = false;
  let nearest = Infinity;
  strokes.forEach((s, i) => {
    for (const [end, reversed] of [[s[0], false], [s[s.length - 1], true]]) {
      const d = Math.hypot(end[0] - pen[0], end[1] - pen[1]);
      if (d < nearest) [nearest, best, flip] = [d, i, reversed];
    }
  });
  const [next] = strokes.splice(best, 1);
  if (flip) next.reverse();
  if (ordered.length && nearest < JOIN) ordered[ordered.length - 1].push(...next.slice(1));
  else ordered.push(next);
  pen = next[next.length - 1];
}
const round = (v) => Math.round(v * 10) / 10;
const result = { width: round(WIDTH_MM), height: round(((height - 4) * scale)), strokes: ordered.map((s) => s.map(([x, y]) => [round(x), round(y)])) };
writeFileSync(output, `${JSON.stringify(result)}\n`);
const length = ordered.reduce((sum, s) => sum + s.reduce((l, p, i) => (i ? l + Math.hypot(p[0] - s[i - 1][0], p[1] - s[i - 1][1]) : 0), 0), 0);
console.log(`${ordered.length} strokes, ${ordered.reduce((n, s) => n + s.length, 0)} points, ${Math.round(length)} mm of line`);

/** Ramer-Douglas-Peucker: the fewest points within `tolerance` of the line. */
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
