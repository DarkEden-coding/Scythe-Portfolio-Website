import { Box3, Vector3 } from 'three';
import type { IkGoal, IkSolver } from './ik.ts';
import type { Kinematics } from './kinematics.ts';

/** Seconds to hold at the pick and the place, and the slowest a move may be. */
const HOLD = 0.5;
const MIN_MOVE = 0.7;
/** The tool's average speed between stops, as a share of the arm's reach per second. */
const SPEED = 0.6;

/** A stop on the loop: where the tool goes, and how long it waits there. */
interface Stop {
  at: Vector3;
  hold: number;
}

/**
 * The arm's demo: a pick-and-place loop. Down to a spot on one side, a pause, up and round to the
 * other side and down again, and back. Each move starts and ends at rest, and swings round the
 * base (in cylindrical coordinates about the first joint) rather than cutting through it. Every
 * stop is one the arm can reach: the solver is run to each, and the stop moved to where it got.
 */
export class PickAndPlace {
  private readonly stops: Stop[];
  private readonly base: Vector3;
  private readonly reach: number;
  /** The move under way: from, to, how long it takes, and how far it has got (seconds). */
  private from = new Vector3();
  private index = 0;
  private time = 0;
  private duration = 1;
  private holding = 0;

  constructor(kinematics: Kinematics, solver: IkSolver, approach?: IkGoal['approach']) {
    const first = kinematics.joints[solver.chain[0]];
    this.base = first.origin.clone();
    const q = kinematics.joints.map(() => 0);
    this.reach = armReach(kinematics, solver, this.base);
    // Facing where the tool points from the base at home, or towards the default camera if it
    // stands straight up.
    const tool = solver.toolPoint(q);
    const heading = new Vector3(tool.x - this.base.x, 0, tool.z - this.base.z);
    if (heading.length() < 0.05 * this.reach) heading.set(1, 0, 1);
    const angle0 = Math.atan2(heading.z, heading.x);
    const spot = (turn: number, height: number) => {
      const a = angle0 + turn;
      const r = 0.5 * this.reach;
      return new Vector3(this.base.x + r * Math.cos(a), height, this.base.z + r * Math.sin(a));
    };
    const low = Math.max(0.1 * this.reach, 20);
    const high = low + 0.3 * this.reach;
    const wanted: Stop[] = [
      { at: spot(0.55, high), hold: 0 },
      { at: spot(0.55, low), hold: HOLD },
      { at: spot(0.55, high), hold: 0 },
      { at: spot(-0.55, high), hold: 0 },
      { at: spot(-0.55, low), hold: HOLD },
      { at: spot(-0.55, high), hold: 0 },
    ];
    this.stops = wanted.map(({ at, hold }) => {
      solver.solve(q, { position: at, approach }, 200, 6);
      return { at: solver.toolPoint(q), hold };
    });
  }

  /** Around every stop, `margin` mm out. */
  bounds(margin: number): Box3 {
    return new Box3().setFromPoints(this.stops.map((s) => s.at)).expandByScalar(margin);
  }

  /** Starts the loop from where the tool is now, with a move to the first stop. */
  start(from: Vector3): void {
    this.begin(from, 0);
  }

  /** Moves on by `dt` seconds; the tool's goal into `out`. */
  advance(dt: number, out: Vector3): Vector3 {
    if (this.holding > 0) {
      this.holding -= dt;
      if (this.holding <= 0) this.begin(this.stops[this.index].at, (this.index + 1) % this.stops.length);
      return out.copy(this.from);
    }
    this.time += dt;
    const t = Math.min(1, this.time / this.duration);
    this.between(this.from, this.stops[this.index].at, t * t * (3 - 2 * t), out);
    if (t >= 1) {
      const stop = this.stops[this.index];
      this.from.copy(stop.at);
      if (stop.hold > 0) this.holding = stop.hold;
      else this.begin(stop.at, (this.index + 1) % this.stops.length);
    }
    return out;
  }

  private begin(from: Vector3, index: number): void {
    this.from.copy(from);
    this.index = index;
    this.time = 0;
    const to = this.stops[index].at;
    // Along the swing, not the chord, for the time it takes.
    const swing = Math.abs(angleBetween(this.around(from), this.around(to))) * Math.hypot(from.x - this.base.x, from.z - this.base.z);
    this.duration = Math.max(MIN_MOVE, (swing + Math.abs(to.y - from.y)) / (SPEED * this.reach));
  }

  /** Angle round the base. */
  private around(p: Vector3): number {
    return Math.atan2(p.z - this.base.z, p.x - this.base.x);
  }

  /** `t` (0..1) of the way from `a` to `b`, swinging round the base. */
  private between(a: Vector3, b: Vector3, t: number, out: Vector3): Vector3 {
    const [aAngle, bAngle] = [this.around(a), this.around(b)];
    const angle = aAngle + angleBetween(aAngle, bAngle) * t;
    const ra = Math.hypot(a.x - this.base.x, a.z - this.base.z);
    const rb = Math.hypot(b.x - this.base.x, b.z - this.base.z);
    const r = ra + (rb - ra) * t;
    return out.set(this.base.x + r * Math.cos(angle), a.y + (b.y - a.y) * t, this.base.z + r * Math.sin(angle));
  }
}

/** The shortest turn from angle `a` to `b`, radians. */
function angleBetween(a: number, b: number): number {
  return Math.atan2(Math.sin(b - a), Math.cos(b - a));
}

/** How far from `base` the tool gets, over poses spread through the joints' travel, staying above the floor. */
export function armReach(kinematics: Kinematics, solver: IkSolver, base: Vector3): number {
  const q = kinematics.joints.map(() => 0);
  const tool = new Vector3();
  let reach = solver.toolPoint(q, tool).distanceTo(base);
  for (let k = 1; k <= 400; k++) {
    solver.chain.forEach((j, c) => {
      const { min, max } = kinematics.joints[j];
      q[j] = min + (max - min) * ((k * (c + 1) * 0.6180339887) % 1);
    });
    solver.toolPoint(q, tool);
    if (tool.y >= 0) reach = Math.max(reach, tool.distanceTo(base));
  }
  return reach;
}
