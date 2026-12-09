import { Matrix4, Vector3 } from 'three';
import type { Kinematics } from './kinematics.ts';

/**
 * Where the tool should go: a point, and optionally which way it should point. `approach.axis` is a
 * direction fixed to the tool (in its home frame), `approach.direction` where it should point
 * (world, unit). The point comes first: the tool points as near the direction as it can while
 * still reaching the point.
 */
export interface IkGoal {
  position: Vector3;
  approach?: { axis: Vector3; direction: Vector3 };
}

/**
 * Damping, as a share of the chain's length: larger is steadier near singular poses but slower. It
 * eases off as the tool closes in, down to a tenth within `FINE` of the chain's length, so the
 * last stretch converges quickly.
 */
const DAMPING = 0.04;
const FINE = 0.1;
/** A goal missed by more than this share of the chain's length counts as missed, for `restarts`. */
const MISSED = 0.01;
/** A tool pointed off its goal by more than this (1 − cos, about 6°) counts as missed, for `restarts`. */
const AIM_MISSED = 0.005;
/** Largest position step one iteration aims for, as a share of the chain's length. */
const MAX_REACH_STEP = 0.15;
/** Largest turn one iteration makes at any joint, radians. */
const MAX_TURN_STEP = 0.35;
/** Damping for pointing the tool, radians: steadier where the joints left over can barely turn it. */
const AIM_DAMPING = 0.1;
/** Largest turn one iteration makes at any joint to point the tool, radians: it never crowds out reaching the point. */
const MAX_AIM_STEP = 0.1;
/**
 * Damping of the inverse that finds the joint motion leaving the point where it is, as a share of
 * the chain's length: small, so little of the pointing leaks into the point.
 */
const NULL_DAMPING = 0.002;

/**
 * Inverse kinematics for the chain of joints from the root to a tool point, by damped least
 * squares: each iteration moves the joints by Jᵀ(JJᵀ + λ²I)⁻¹e, where e is how far the tool is
 * off and J how the tool moves with each joint. Near a singular pose, or towards a goal out of
 * reach, the damping trades accuracy for small, steady steps, so the tool reaches as close as it
 * can towards the goal without the joints flailing. Joints stop at their limits; a joint held at
 * one drops out of the step, so the others make up for it.
 */
export class IkSolver {
  /** Joints that move the tool, root first. */
  readonly chain: number[];
  /** Roughly how far the chain reaches: the sum of its links, mm. */
  readonly length: number;
  private readonly body: number;
  private readonly poses: Matrix4[] = [];
  private readonly tool = new Vector3();
  private readonly toolAxis = new Vector3();
  private readonly origin = new Vector3();
  private readonly axis = new Vector3();
  private readonly column = new Vector3();
  /** Restarts tried so far: each starts from a new pose. */
  private restarts = 0;

  constructor(
    private readonly kinematics: Kinematics,
    toolBody: string,
    /** The tool point on `toolBody`, at home. */
    private readonly point: Vector3,
  ) {
    this.body = kinematics.bodyIndex(toolBody);
    this.chain = kinematics.chain(this.body);
    // Links: from each joint's axis to the next, and from the last to the tool.
    const stops = [...this.chain.map((j) => kinematics.joints[j].origin), point];
    let length = 0;
    for (let i = 1; i < stops.length; i++) length += stops[i].distanceTo(stops[i - 1]);
    this.length = Math.max(length, 1);
  }

  /** The tool point for joint values `q`. */
  toolPoint(q: ArrayLike<number>, out = new Vector3()): Vector3 {
    const poses = this.kinematics.pose(q, this.poses);
    return out.copy(this.point).applyMatrix4(poses[this.body]);
  }

  /** Where `axis` (fixed to the tool, home frame) points for joint values `q`. */
  toolDirection(q: ArrayLike<number>, axis: Vector3, out = new Vector3()): Vector3 {
    const poses = this.kinematics.pose(q, this.poses);
    return out.copy(axis).transformDirection(poses[this.body]);
  }

  /**
   * Moves `q` (all the machine's joints; only the chain's change) towards `goal` with up to
   * `iterations` steps. Returns how far the tool ends up from the goal's position, mm.
   *
   * A joint stopped at its limit can leave the chain stuck short of a goal it could reach another
   * way round, or pointing the tool off where it could point it. With `restarts`, a goal still
   * missed is tried again from that many other poses (spread over the joints' travel, different
   * each call), and one is kept if it gets clearly closer, or as close and clearly better pointed.
   */
  solve(q: number[], goal: IkGoal, iterations = 12, restarts = 0): number {
    let miss = this.descend(q, goal, iterations);
    let off = this.aimError(q, goal);
    const missed = MISSED * this.length;
    for (let k = 0; k < restarts && (miss > missed || off > AIM_MISSED); k++) {
      const trial = q.slice();
      const start = ++this.restarts;
      this.chain.forEach((j, c) => {
        const { min, max } = this.kinematics.joints[j];
        // A low-discrepancy spread of starting poses.
        const spread = (start * (c + 1) * 0.6180339887) % 1;
        trial[j] = Math.max(-Math.PI, min) + (Math.min(Math.PI, max) - Math.max(-Math.PI, min)) * spread;
      });
      const trialMiss = this.descend(trial, goal, iterations * 2);
      const trialOff = this.aimError(trial, goal);
      const closer = trialMiss < miss - missed;
      const betterPointed = trialMiss < Math.max(miss, missed) && trialOff < off - AIM_MISSED;
      if (closer || betterPointed) {
        [miss, off] = [trialMiss, trialOff];
        for (const j of this.chain) q[j] = trial[j];
      }
    }
    return miss;
  }

  /** How far the tool points from the goal's direction, as 1 − cos of the angle; 0 without one. */
  private aimError(q: ArrayLike<number>, goal: IkGoal): number {
    if (!goal.approach) return 0;
    return 1 - this.toolDirection(q, goal.approach.axis, this.toolAxis).dot(goal.approach.direction);
  }

  /** Damped least squares from `q` (see the class). */
  private descend(q: number[], goal: IkGoal, iterations: number): number {
    const { joints } = this.kinematics;
    const n = this.chain.length;
    const { approach } = goal;
    const place = Array.from({ length: 3 }, () => new Float64Array(n));
    const aim = approach ? Array.from({ length: 3 }, () => new Float64Array(n)) : null;
    const error = new Float64Array(3);
    const aimError = new Float64Array(3);
    const held = new Array<boolean>(n);
    let miss = Infinity;

    for (let iteration = 0; iteration <= iterations; iteration++) {
      const poses = this.kinematics.pose(q, this.poses);
      this.tool.copy(this.point).applyMatrix4(poses[this.body]);
      this.column.subVectors(goal.position, this.tool);
      miss = this.column.length();
      if (approach) this.toolAxis.copy(approach.axis).transformDirection(poses[this.body]);
      // Done once the tool is there and, if it should, pointing the right way.
      const aimed = !approach || this.toolAxis.distanceToSquared(approach.direction) < 1e-8;
      if (iteration === iterations || (miss < 1e-3 && aimed)) break;
      this.column.multiplyScalar(Math.min(1, (MAX_REACH_STEP * this.length) / Math.max(miss, 1e-9)));
      const closeness = Math.min(1, Math.max(0.1, miss / (FINE * this.length)));
      const lambda2 = (DAMPING * this.length * closeness) ** 2;
      this.column.toArray(error, 0);
      // Point the tool only once it is near the point, so pointing never pushes the joints off
      // towards their limits on the way there.
      const pointing = approach && closeness < 1;
      if (pointing) this.column.subVectors(approach.direction, this.toolAxis).toArray(aimError, 0);
      this.chain.forEach((j, c) => {
        const joint = joints[j];
        const parent = joint.parent < 0 ? null : poses[joint.parent];
        this.origin.copy(joint.origin);
        this.axis.copy(joint.axis);
        if (parent) {
          this.origin.applyMatrix4(parent);
          this.axis.transformDirection(parent);
        }
        if (joint.type === 'prismatic') this.column.copy(this.axis);
        else this.column.subVectors(this.tool, this.origin).crossVectors(this.axis, this.column);
        place[0][c] = this.column.x;
        place[1][c] = this.column.y;
        place[2][c] = this.column.z;
        if (aim) {
          if (joint.type === 'prismatic') this.column.set(0, 0, 0);
          else this.column.crossVectors(this.axis, this.toolAxis);
          aim[0][c] = this.column.x;
          aim[1][c] = this.column.y;
          aim[2][c] = this.column.z;
        }
      });

      // Step, then step again without any joint the first step pushed past its limit.
      held.fill(false);
      let step = prioritisedStep(place, error, pointing ? aim : null, aimError, lambda2, (NULL_DAMPING * this.length) ** 2, held);
      let again = false;
      this.chain.forEach((j, c) => {
        const { min, max } = joints[j];
        if ((q[j] <= min && step[c] < 0) || (q[j] >= max && step[c] > 0)) held[c] = again = true;
      });
      if (again) step = prioritisedStep(place, error, pointing ? aim : null, aimError, lambda2, (NULL_DAMPING * this.length) ** 2, held);

      // Keep each turn small, scaling the whole step so its direction holds.
      let turn = 0;
      this.chain.forEach((j, c) => {
        if (joints[j].type === 'revolute') turn = Math.max(turn, Math.abs(step[c]));
      });
      const scale = Math.min(1, MAX_TURN_STEP / Math.max(turn, 1e-9));
      this.chain.forEach((j, c) => {
        const { min, max } = joints[j];
        q[j] = Math.min(max, Math.max(min, q[j] + step[c] * scale));
      });
    }
    return miss;
  }
}

/**
 * A step towards the point (`place`, `error`), plus, if the tool should point somewhere (`aim`,
 * `aimError`), a step towards that using only the joint motion that leaves the point where it is:
 * the second step is projected through N = I − J⁺J, J⁺ being a lightly damped (`nullLambda2`)
 * inverse of the point's J. The second step is kept small, so the point's always leads.
 */
function prioritisedStep(
  place: Float64Array[],
  error: Float64Array,
  aim: Float64Array[] | null,
  aimError: Float64Array,
  lambda2: number,
  nullLambda2: number,
  held: boolean[],
): Float64Array {
  const step = dampedStep(place, error, lambda2, held);
  if (!aim) return step;
  const n = held.length;
  // J⁺ = Jᵀ(JJᵀ + λ²I)⁻¹, column by column of the inverse.
  const inverse = [0, 1, 2].map((r) => solveLinear(gram(place, nullLambda2, held), Float64Array.from([0, 1, 2], (s) => (s === r ? 1 : 0))));
  const nullSpace = Array.from({ length: n }, (_, c) => {
    const row = new Float64Array(n);
    if (held[c]) return row;
    for (let d = 0; d < n; d++) {
      if (held[d]) continue;
      let jPlusJ = 0;
      for (let r = 0; r < 3; r++) for (let s = 0; s < 3; s++) jPlusJ += place[r][c] * inverse[s][r] * place[s][d];
      row[d] = (c === d ? 1 : 0) - jPlusJ;
    }
    return row;
  });
  // What's left of the aim's error after the first step, and how the joints left over turn the tool.
  const residual = Float64Array.from(aimError, (e, r) => e - aim[r].reduce((sum, a, c) => sum + a * step[c], 0));
  const projected = aim.map((row) => Float64Array.from({ length: n }, (_, d) => row.reduce((sum, a, c) => sum + a * nullSpace[c][d], 0)));
  const second = dampedStep(projected, residual, AIM_DAMPING ** 2, held);
  const turn = second.reduce((most, v) => Math.max(most, Math.abs(v)), 0);
  const scale = Math.min(1, MAX_AIM_STEP / Math.max(turn, 1e-9));
  for (let c = 0; c < n; c++) step[c] += second[c] * scale;
  return step;
}

/** JJᵀ + λ²I, leaving out the `held` columns. */
function gram(jacobian: Float64Array[], lambda2: number, held: boolean[]): Float64Array[] {
  const rows = jacobian.length;
  const a = Array.from({ length: rows }, () => new Float64Array(rows));
  for (let r = 0; r < rows; r++) {
    for (let s = r; s < rows; s++) {
      let sum = 0;
      for (let c = 0; c < held.length; c++) if (!held[c]) sum += jacobian[r][c] * jacobian[s][c];
      a[r][s] = a[s][r] = sum;
    }
    a[r][r] += lambda2;
  }
  return a;
}

/** Jᵀ(JJᵀ + λ²I)⁻¹e, leaving out the `held` columns. */
function dampedStep(jacobian: Float64Array[], error: Float64Array, lambda2: number, held: boolean[]): Float64Array {
  const rows = jacobian.length;
  const n = held.length;
  const y = solveLinear(gram(jacobian, lambda2, held), Float64Array.from(error));
  const step = new Float64Array(n);
  for (let c = 0; c < n; c++) {
    if (held[c]) continue;
    for (let r = 0; r < rows; r++) step[c] += jacobian[r][c] * y[r];
  }
  return step;
}

/** Solves a x = b (a small, well-conditioned square system) by Gaussian elimination; overwrites both. */
function solveLinear(a: Float64Array[], b: Float64Array): Float64Array {
  const n = b.length;
  for (let col = 0; col < n; col++) {
    let pivot = col;
    for (let r = col + 1; r < n; r++) if (Math.abs(a[r][col]) > Math.abs(a[pivot][col])) pivot = r;
    [a[col], a[pivot]] = [a[pivot], a[col]];
    [b[col], b[pivot]] = [b[pivot], b[col]];
    for (let r = col + 1; r < n; r++) {
      const f = a[r][col] / a[col][col];
      for (let k = col; k < n; k++) a[r][k] -= f * a[col][k];
      b[r] -= f * b[col];
    }
  }
  const x = new Float64Array(n);
  for (let r = n - 1; r >= 0; r--) {
    let sum = b[r];
    for (let k = r + 1; k < n; k++) sum -= a[r][k] * x[k];
    x[r] = sum / a[r][r];
  }
  return x;
}

