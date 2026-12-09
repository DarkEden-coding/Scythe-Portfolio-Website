// Motion planning in joint space: RRT-Connect finds a collision-free path between two poses,
// optimize pulls it tight, round smooths its corners, and pace times a move along it.

export type Pose = number[];

export interface PlanOptions {
  /** Whether a pose is clear of every obstacle (and within the joints' travel). */
  valid(q: Pose): boolean;
  /** Each joint's travel. */
  lower: number[];
  upper: number[];
  /** Longest step the trees grow by, and the resolution segments are checked at (joint-space distance). */
  step: number;
  maxIterations?: number;
  /** Uniform random numbers in [0, 1): seeded, so a plan is the same every time. */
  random: () => number;
}

export interface Plan {
  /** Poses from start to goal; null if none was found. */
  path: Pose[] | null;
  /** The trees' edges, for showing what the planner tried: [from, to] pose pairs. */
  explored: [Pose, Pose][];
}

const distance = (a: Pose, b: Pose) => Math.hypot(...a.map((v, i) => v - b[i]));
const lerp = (a: Pose, b: Pose, t: number) => a.map((v, i) => v + (b[i] - v) * t);

/** Whether the straight joint-space move from `a` to `b` stays valid, checked every `step`. */
export function segmentValid(a: Pose, b: Pose, valid: (q: Pose) => boolean, step: number): boolean {
  const n = Math.max(1, Math.ceil(distance(a, b) / (step / 4)));
  for (let i = 1; i <= n; i++) if (!valid(lerp(a, b, i / n))) return false;
  return true;
}

interface Node {
  q: Pose;
  parent: Node | null;
}

/**
 * RRT-Connect (Kuffner and LaValle, 2000): two trees grow from the start and the goal. Each
 * iteration pulls one tree a step towards a random pose, then the other tree reaches straight for
 * the new pose as far as it can; when it gets there, the trees meet and the path runs through.
 */
export function rrtConnect(start: Pose, goal: Pose, options: PlanOptions): Plan {
  const { valid, lower, upper, step, random } = options;
  const explored: [Pose, Pose][] = [];
  if (!valid(start) || !valid(goal)) return { path: null, explored };
  if (segmentValid(start, goal, valid, step)) return { path: [start, goal], explored };
  let a: Node[] = [{ q: start, parent: null }];
  let b: Node[] = [{ q: goal, parent: null }];
  const nearest = (tree: Node[], q: Pose) => tree.reduce((best, n) => (distance(n.q, q) < distance(best.q, q) ? n : best));
  /** One step from the tree's nearest node towards `q`; the new node, or null if blocked. */
  const extend = (tree: Node[], q: Pose): Node | null => {
    const near = nearest(tree, q);
    const d = distance(near.q, q);
    const to = d <= step ? q : lerp(near.q, q, step / d);
    if (!segmentValid(near.q, to, valid, step)) return null;
    const node = { q: to, parent: near };
    tree.push(node);
    explored.push([near.q, to]);
    return node;
  };
  for (let i = 0; i < (options.maxIterations ?? 4000); i++) {
    const sample = lower.map((lo, j) => lo + (upper[j] - lo) * random());
    const added = extend(a, sample);
    if (added) {
      // The other tree reaches for the new node, a step at a time.
      let reached: Node | null = null;
      for (let next = extend(b, added.q); next; next = extend(b, added.q)) {
        if (distance(next.q, added.q) < 1e-9) {
          reached = next;
          break;
        }
      }
      if (reached) {
        const half = (n: Node | null) => {
          const poses: Pose[] = [];
          for (; n; n = n.parent) poses.push(n.q);
          return poses;
        };
        const fromA = half(added).reverse();
        const fromB = half(reached).slice(1);
        const path = [...fromA, ...fromB];
        // The trees swap roles each iteration: put the start first.
        return { path: path[0] === start ? path : path.reverse(), explored };
      }
    }
    [a, b] = [b, a];
  }
  return { path: null, explored };
}

/** Shortens a path by joining poses further apart wherever the straight move between them is clear. */
export function shortcut(path: Pose[], valid: (q: Pose) => boolean, step: number, random: () => number, attempts = 150): Pose[] {
  let result = path.slice();
  for (let k = 0; k < attempts && result.length > 2; k++) {
    const i = Math.floor(random() * (result.length - 2));
    const j = i + 2 + Math.floor(random() * (result.length - i - 2));
    if (j >= result.length) continue;
    if (segmentValid(result[i], result[j], valid, step)) result = [...result.slice(0, i + 1), ...result.slice(j)];
  }
  return result;
}

/**
 * Pulls a path tight. First shortcuts between random points anywhere along it (not just its
 * poses), wherever the straight move between them is clear; then, with poses added so none are
 * far apart, moves each pose halfway towards the middle of its neighbours wherever both moves to
 * it stay clear, round after round, so the path settles snug against what it has to go round.
 */
export function optimize(path: Pose[], valid: (q: Pose) => boolean, step: number, random: () => number, shortcuts = 300, rounds = 40): Pose[] {
  let result = path.slice();
  const lengths = () => {
    const out = [0];
    for (let i = 1; i < result.length; i++) out.push(out[i - 1] + distance(result[i - 1], result[i]));
    return out;
  };
  /** The point `s` along the path, and the index of the pose before it. */
  const at = (along: number[], s: number): [Pose, number] => {
    let i = 1;
    while (i < along.length - 1 && along[i] < s) i++;
    const span = along[i] - along[i - 1];
    return [lerp(result[i - 1], result[i], span > 0 ? (s - along[i - 1]) / span : 0), i - 1];
  };
  for (let k = 0; k < shortcuts && result.length > 2; k++) {
    const along = lengths();
    const total = along[along.length - 1];
    let [s1, s2] = [random() * total, random() * total];
    if (s1 > s2) [s1, s2] = [s2, s1];
    if (s2 - s1 < step) continue;
    const [p1, i1] = at(along, s1);
    const [p2, i2] = at(along, s2);
    if (i1 === i2 || !segmentValid(p1, p2, valid, step)) continue;
    result = [...result.slice(0, i1 + 1), p1, p2, ...result.slice(i2 + 1)];
  }

  // Poses no more than two steps apart, so there's room to pull the path in.
  const dense: Pose[] = [result[0]];
  for (let i = 1; i < result.length; i++) {
    const n = Math.max(1, Math.ceil(distance(result[i - 1], result[i]) / (2 * step)));
    for (let k = 1; k <= n; k++) dense.push(lerp(result[i - 1], result[i], k / n));
  }
  for (let round = 0; round < rounds; round++) {
    let moved = false;
    for (let i = 1; i < dense.length - 1; i++) {
      const middle = lerp(dense[i - 1], dense[i + 1], 0.5);
      const next = lerp(dense[i], middle, 0.5);
      if (distance(next, dense[i]) < 1e-4) continue;
      if (segmentValid(dense[i - 1], next, valid, step) && segmentValid(next, dense[i + 1], valid, step)) {
        dense[i] = next;
        moved = true;
      }
    }
    if (!moved) break;
  }
  return dense;
}

/**
 * Rounds a path's corners so a move along it never changes direction suddenly. The path is
 * resampled at even spacing and cut (Chaikin) until it's a smooth curve, a quadratic B-spline that
 * keeps its ends; the widest spacing, so the widest curves, whose curve stays valid. A path pulled
 * tight with some clearance (see optimize) leaves room for the curves to cut its corners. Returns
 * the path as it was if no curve fits.
 */
export function round(path: Pose[], valid: (q: Pose) => boolean, step: number, spacings = [1.2, 0.9, 0.6, 0.4, 0.25]): Pose[] {
  const total = pathLength(path);
  for (const spacing of spacings) {
    const n = Math.max(2, Math.ceil(total / spacing));
    let curve = Array.from({ length: n + 1 }, (_, i) => (i === n ? path[path.length - 1] : poseAlong(path, (total * i) / n)));
    for (let pass = 0; pass < 5; pass++) {
      const next = [curve[0]];
      for (let i = 1; i < curve.length; i++) next.push(lerp(curve[i - 1], curve[i], 0.25), lerp(curve[i - 1], curve[i], 0.75));
      next.push(curve[curve.length - 1]);
      curve = next;
    }
    if (curve.every((q, i) => i === 0 || segmentValid(curve[i - 1], q, valid, step))) return curve;
  }
  return path;
}

export interface Limits {
  /** Top speed along the path, its acceleration and deceleration, and the sideways acceleration allowed round curves. */
  speed: number;
  accel: number;
  lateral: number;
  /** How far either side of a pose its curve is measured over: a sharp corner counts as a curve this tight. */
  window: number;
}

/**
 * Times a move along a path: as fast as `limits` allow, so speeding up at a steady rate to top
 * speed, cruising, and slowing at a steady rate to a stop (a trapezoid), and slowing too for each
 * curve, the tighter the slower. Returns how long it takes and how far along it is at a time.
 */
export function pace(path: Pose[], limits: Limits): { duration: number; along(t: number): number } {
  const n = path.length;
  const lengths = [0];
  for (let i = 1; i < n; i++) lengths.push(lengths[i - 1] + distance(path[i - 1], path[i]));
  // The fastest each pose can be passed: top speed, or what keeps the sideways acceleration in
  // limit round the curve there (how far the way turns from `window` before to `window` after).
  const top = path.map((q, i) => {
    if (i === 0 || i === n - 1) return 0;
    let before = i - 1;
    while (before > 0 && lengths[i] - lengths[before] < limits.window) before--;
    let after = i + 1;
    while (after < n - 1 && lengths[after] - lengths[i] < limits.window) after++;
    const into = q.map((v, k) => v - path[before][k]);
    const out = path[after].map((v, k) => v - q[k]);
    const cos = into.reduce((sum, v, k) => sum + v * out[k], 0) / (Math.hypot(...into) * Math.hypot(...out) || 1);
    const curvature = Math.acos(Math.min(1, Math.max(-1, cos))) / ((lengths[after] - lengths[before]) / 2);
    return curvature > 1e-9 ? Math.min(limits.speed, Math.sqrt(limits.lateral / curvature)) : limits.speed;
  });
  // No faster than it can get to from the last pose, or stop from in time for the next.
  for (let i = 1; i < n; i++) top[i] = Math.min(top[i], Math.sqrt(top[i - 1] ** 2 + 2 * limits.accel * (lengths[i] - lengths[i - 1])));
  for (let i = n - 2; i >= 0; i--) top[i] = Math.min(top[i], Math.sqrt(top[i + 1] ** 2 + 2 * limits.accel * (lengths[i + 1] - lengths[i])));
  const times = [0];
  for (let i = 1; i < n; i++) times.push(times[i - 1] + (2 * (lengths[i] - lengths[i - 1])) / (top[i - 1] + top[i] || 1));
  return {
    duration: times[n - 1],
    along(t) {
      if (t <= 0) return 0;
      let i = 1;
      while (i < n - 1 && times[i] < t) i++;
      // Steady acceleration over the stretch.
      const dt = Math.min(t, times[i]) - times[i - 1];
      const span = times[i] - times[i - 1];
      const accel = span > 0 ? (top[i] - top[i - 1]) / span : 0;
      return Math.min(lengths[i], lengths[i - 1] + top[i - 1] * dt + (accel * dt * dt) / 2);
    },
  };
}

/** The pose `s` along a path, written to `out`. */
export function poseAlong(path: Pose[], s: number, out: Pose = []): Pose {
  for (let i = 1; i < path.length; i++) {
    const d = distance(path[i - 1], path[i]);
    if (s <= d || i === path.length - 1) {
      const t = d > 0 ? Math.min(1, Math.max(0, s / d)) : 1;
      for (let k = 0; k < path[i].length; k++) out[k] = path[i - 1][k] + (path[i][k] - path[i - 1][k]) * t;
      return out;
    }
    s -= d;
  }
  return Object.assign(out, path[0]);
}

/** A path's length in joint space. */
export function pathLength(path: Pose[]): number {
  let total = 0;
  for (let i = 1; i < path.length; i++) total += distance(path[i - 1], path[i]);
  return total;
}

/** Deterministic random numbers in [0, 1) (mulberry32). */
export function seeded(seed: number): () => number {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
