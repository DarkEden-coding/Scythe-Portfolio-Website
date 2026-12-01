import { springStep } from './spring.ts';

/** Roughly how long each part takes to move when exploding part by part, seconds (see spring.ts). */
const MOVE_TIME = 0.4;
/** Spread of start times across the parts, seconds: the last part starts this much after the first. */
const STAGGER = 0.9;
/** How quickly every part follows together (per second), as for the explode slider. */
const FOLLOW = 8;

/**
 * Each part's explode amount (0..1) on its way to a target. Either every part follows together
 * (`follow`), or they go part by part (`stage`): spreading out, the outermost parts leave first and
 * the rest follow in turn; closing up, the innermost settle first and the outer ones close in
 * after. Each part moves along the axis in proportion to its own explode distance, so in that
 * order none ever passes another. Each part eases in and out on a spring, and a change of target
 * mid-move carries its speed over.
 */
export class ExplodeMotion {
  readonly values: Float32Array;
  private readonly speeds: Float32Array;
  /** Where each part is heading: it switches to the target when the part's turn comes. */
  private readonly goals: Float32Array;
  /** When each part's turn comes, seconds after the target was set. */
  private readonly delays: Float32Array;
  /** 0 for the part that moves least at full explode, 1 for the one that moves most. */
  private readonly rank: Float32Array;
  private target = 0;
  private staged = false;
  private time = 0;

  /** `distances`: how far each part moves at full explode (either way along the axis). */
  constructor(distances: number[]) {
    const n = distances.length;
    this.values = new Float32Array(n);
    this.speeds = new Float32Array(n);
    this.goals = new Float32Array(n);
    this.delays = new Float32Array(n);
    const furthest = Math.max(...distances.map(Math.abs), 1e-6);
    this.rank = Float32Array.from(distances, (d) => Math.abs(d) / furthest);
  }

  /** Average explode amount, for what follows the explode as a whole. */
  get mean(): number {
    let sum = 0;
    for (const v of this.values) sum += v;
    return this.values.length ? sum / this.values.length : 0;
  }

  /** Move every part together towards `target`. */
  follow(target: number): void {
    this.staged = false;
    this.target = target;
  }

  /** Move part by part towards `target`. */
  stage(target: number): void {
    if (this.staged && target === this.target) return;
    // Outward the outer parts go first, inward the inner ones. Parts heading out stay short of the
    // target and parts heading in stay past it, so the two groups can't meet either.
    for (let i = 0; i < this.values.length; i++) {
      this.delays[i] = STAGGER * (target > this.goals[i] ? 1 - this.rank[i] : this.rank[i]);
    }
    this.target = target;
    this.staged = true;
    this.time = 0;
  }

  update(dt: number): void {
    const { values, speeds, goals, delays, target } = this;
    if (!this.staged) {
      const k = Math.min(1, dt * FOLLOW);
      for (let i = 0; i < values.length; i++) {
        values[i] += (target - values[i]) * k;
        goals[i] = target;
        speeds[i] = 0;
      }
      return;
    }
    this.time += dt;
    for (let i = 0; i < values.length; i++) {
      if (this.time >= delays[i]) goals[i] = target;
      [values[i], speeds[i]] = springStep(values[i], speeds[i], goals[i], MOVE_TIME, dt);
    }
  }
}
