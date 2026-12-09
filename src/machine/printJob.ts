// The printer's demo print: a sliced model (see scripts/sliceModel.mjs) played as a printer moves.
// Each move is timed with acceleration limits (see pace): printing moves slow for corners, travel
// moves run faster, Z steps between layers, and the nozzle comes back round for the next print.

import { type Limits, pace, type Pose, poseAlong } from './planner.ts';

/** A model sliced into layers, as scripts/sliceModel.mjs writes it. */
export interface Sliced {
  /** Layer height and line width, mm. */
  layer: number;
  width: number;
  size: number[];
  /** Each layer's polylines: [printing 0|1, x0, y0, x1, y1, ...], about the model's middle, mm. */
  layers: number[][][];
}

/** Where the print goes, in the axes' joint values. */
export interface PrintPlacement {
  /** X and Y putting the nozzle over the model's middle. */
  x: number;
  y: number;
  /** Z putting the nozzle `height` mm above the bed. */
  z(height: number): number;
}

/** A printed line: its ends, about the model's middle, and its layer. */
export interface Bead {
  from: [number, number];
  to: [number, number];
  layer: number;
}

export interface PrintSpeeds {
  print: Limits;
  travel: Limits;
  z: Limits;
}

/** Seconds the finished print sits before it's cleared and the next starts. */
const ADMIRE = 3;
/** How far the nozzle lifts above the print before travelling back to the start, mm. */
const CLEARANCE = 5;

interface Run {
  /** Joint values (x, y, z) along it. */
  path: Pose[];
  timing: { duration: number; along(t: number): number };
  /** Beads laid before it starts, and for a printing run, how far along it each of its beads ends. */
  laid: number;
  ends?: number[];
}

export class PrintJob {
  readonly beads: Bead[] = [];
  private readonly body: Run[] = [];
  private runs: Run[] = [];
  private index = 0;
  private time = 0;

  constructor(
    sliced: Sliced,
    private readonly place: PrintPlacement,
    private readonly speeds: PrintSpeeds,
  ) {
    const joint = (x: number, y: number, z: number): Pose => [place.x + x, place.y + y, z];
    let at: Pose | null = null;
    sliced.layers.forEach((polylines, k) => {
      const z = place.z((k + 1) * sliced.layer);
      for (const [printing, ...xy] of polylines) {
        const points = Array.from({ length: xy.length / 2 }, (_, i) => joint(xy[2 * i], xy[2 * i + 1], z));
        if (!at) at = points[0];
        // Down (or up) to the layer, over to the line's start, and along it.
        if (Math.abs(at[2] - z) > 1e-6) this.body.push(this.run([at, [at[0], at[1], z]], speeds.z));
        if (Math.hypot(points[0][0] - at[0], points[0][1] - at[1]) > 0.05) this.body.push(this.run([[at[0], at[1], z], points[0]], speeds.travel));
        if (printing) {
          const laid = this.beads.length;
          const ends: number[] = [];
          let along = 0;
          for (let i = 1; i < points.length; i++) {
            this.beads.push({ from: [xy[2 * i - 2], xy[2 * i - 1]], to: [xy[2 * i], xy[2 * i + 1]], layer: k });
            along += Math.hypot(points[i][0] - points[i - 1][0], points[i][1] - points[i - 1][1]);
            ends.push(along);
          }
          this.body.push({ ...this.run(points, speeds.print), laid, ends });
        } else this.body.push(this.run(points, speeds.travel));
        at = points[points.length - 1];
      }
    });
    // Admire the print, then start over.
    const last: Pose = at ?? joint(0, 0, place.z(0));
    this.body.push({ path: [last, last], timing: { duration: ADMIRE, along: () => 0 }, laid: this.beads.length });
    this.restart(last);
  }

  /** The print from the start, the nozzle coming from `from` (joint values x, y, z). */
  restart(from: Pose): void {
    const start = this.body[0].path[0];
    // Up clear of the bed and the print, over the start, and down to the first layer.
    const high = this.clearOf(from[2], start[2]);
    const approach = [
      this.run([from, [from[0], from[1], high]], this.speeds.z),
      this.run([[from[0], from[1], high], [start[0], start[1], high]], this.speeds.travel),
      this.run([[start[0], start[1], high], start], this.speeds.z),
    ].map((run) => ({ ...run, laid: 0 }));
    this.runs = [...approach.filter((r) => r.timing.duration > 0), ...this.body];
    this.index = 0;
    this.time = 0;
  }

  /** Moves on by `dt` seconds: where the axes are, into `out`, and how many beads are laid. */
  advance(dt: number, out: Pose): number {
    this.time += dt;
    while (this.time > this.runs[this.index].timing.duration) {
      this.time -= this.runs[this.index].timing.duration;
      if (++this.index === this.runs.length) {
        const end = this.runs[this.runs.length - 1].path[0];
        const carry = this.time;
        this.restart(end);
        this.time = carry;
      }
    }
    const run = this.runs[this.index];
    const s = run.timing.along(this.time);
    poseAlong(run.path, s, out);
    if (!run.ends) return run.laid;
    let laid = run.laid;
    while (laid - run.laid < run.ends.length && run.ends[laid - run.laid] <= s + 1e-6) laid++;
    return laid;
  }

  /** Z for CLEARANCE mm above the higher of two Z positions (from the bed). */
  private clearOf(a: number, b: number): number {
    const height = (z: number) => (z - this.place.z(0)) / (this.place.z(1) - this.place.z(0));
    return this.place.z(Math.max(height(a), height(b)) + CLEARANCE);
  }

  /** A move along `points`, timed by `limits`, with points close enough together for the timing to see its corners. */
  private run(points: Pose[], limits: Limits): Run {
    const path: Pose[] = [points[0]];
    for (let i = 1; i < points.length; i++) {
      const length = Math.hypot(...points[i].map((v, k) => v - points[i - 1][k]));
      const n = Math.max(2, Math.ceil(length / (limits.window / 2)));
      for (let k = 1; k <= n; k++) path.push(points[i - 1].map((v, c) => v + ((points[i][c] - v) * k) / n));
    }
    return { path, timing: pace(path, limits), laid: this.beads.length };
  }
}
