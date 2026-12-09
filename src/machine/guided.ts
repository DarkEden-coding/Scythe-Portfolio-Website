import { Box3, BoxGeometry, DoubleSide, EdgesGeometry, Group, Mesh, MeshBasicMaterial, Vector2, Vector3 } from 'three';
import { Line2 } from 'three/examples/jsm/lines/Line2.js';
import { LineGeometry } from 'three/examples/jsm/lines/LineGeometry.js';
import { LineMaterial } from 'three/examples/jsm/lines/LineMaterial.js';
import { LineSegments2 } from 'three/examples/jsm/lines/LineSegments2.js';
import { LineSegmentsGeometry } from 'three/examples/jsm/lines/LineSegmentsGeometry.js';
import type { Stage } from '../actuator/stage.ts';
import type { IkGoal, IkSolver } from './ik.ts';
import type { Kinematics } from './kinematics.ts';
import { type Limits, optimize, pace, pathLength, type Pose, poseAlong, round, rrtConnect, seeded, segmentValid } from './planner.ts';
import CAT from './cat.json';
import { PROFILES, type Profile, S_CURVE } from './profiles.ts';

// The arm's guided demos: each a loop of steps that drive the joints directly (no easing on top,
// so what's shown is the move itself), with paths and zones drawn in the scene.

export interface DemoInfo {
  id: string;
  title: string;
  summary: string;
}

/** What the page shows about the demo under way. */
export interface DemoStatus {
  steps: string[];
  /** Index into `steps`; -1 while getting into place. */
  step: number;
  /** The easing demo's chart: the profiles, which one is running, and how far through it is. */
  chart?: { profiles: Profile[]; active: number; t: number };
  /** Points to label on screen. */
  labels: { text: string; at: Vector3 }[];
}

export interface DemoContext {
  kinematics: Kinematics;
  solver: IkSolver;
  stage: Stage;
  /** The base's axis at the floor, the arm's reach from it, and level unit vectors: forward (the way it faces at home) and to its side. */
  base: Vector3;
  reach: number;
  forward: Vector3;
  side: Vector3;
  /** The tool pointing straight down, as an IK goal's approach. */
  down: IkGoal['approach'];
}

interface Step {
  /** Shown on the page; a step without one carries on the one before (e.g. a hold). */
  label?: string;
  /** Seconds; computed when the step starts if a function. */
  duration: number | (() => number);
  /** Called once as the step starts. */
  enter?(q: Pose): void;
  /** Sets the joints for share `t` (0..1) of the step. */
  run?(t: number, q: Pose): void;
  /** Not repeated when the demo loops: getting into place. */
  once?: boolean;
}

interface Demo {
  info: DemoInfo;
  /** Where the demo happens: the points the view should take in, with the arm. */
  focus: Vector3[];
  /** How far round from forward towards the side, and how far above level, to look from (radians). */
  angles?: [number, number];
  /** Builds the demo's steps and scene objects (into `scene`). */
  build(scene: Group): Step[];
  chart?(): DemoStatus['chart'];
  labels?(): DemoStatus['labels'];
}

const COLOURS = { joint: 0xf2b33d, line: 0x4dc3ff, blocked: 0xff5a4d, planned: 0x5fd38a, tree: 0xedece9, ink: 0x15161a, zone: 0xff5a4d, paper: 0xf4f3ef };
const HOLD = 0.8;

/** The arm's guided demos, and the one under way. */
export class ArmDemos {
  readonly list: DemoInfo[];
  private readonly demos: Demo[];
  private readonly group = new Group();
  private current: Demo | null = null;
  private steps: Step[] = [];
  private index = 0;
  private time = 0;
  private duration = 1;
  private readonly materials: LineMaterial[] = [];

  constructor(private readonly context: DemoContext) {
    this.demos = [pointToPoint(context, this), easing(context, this), obstacles(context, this), drawing(context, this)];
    this.list = this.demos.map((d) => d.info);
    context.stage.scene.add(this.group);
  }

  /** Starts a demo from the pose `q`, or stops (null). */
  select(id: string | null, q: Pose): void {
    for (const child of [...this.group.children]) this.group.remove(child);
    this.materials.length = 0;
    this.current = this.demos.find((d) => d.info.id === id) ?? null;
    if (!this.current) return;
    this.steps = this.current.build(this.group);
    this.begin(0, q);
  }

  get active(): string | null {
    return this.current?.info.id ?? null;
  }

  /** Moves the demo on by `dt` seconds, setting the joints' targets `q`. */
  advance(dt: number, q: Pose): void {
    if (!this.current) return;
    const { width, height } = this.context.stage.renderer.domElement.getBoundingClientRect();
    for (const m of this.materials) m.resolution.set(width, height);
    this.time += dt;
    while (this.time >= this.duration) {
      this.steps[this.index].run?.(1, q);
      this.time -= this.duration;
      // Loop, skipping the getting-into-place steps.
      let next = this.index + 1;
      if (next >= this.steps.length) next = this.steps.findIndex((s) => !s.once);
      this.begin(next, q, this.time);
    }
    this.steps[this.index].run?.(this.time / this.duration, q);
  }

  /**
   * How to look at the demo under way: from forward and a little round to the side, above, with
   * its points and the arm in view (`box`).
   */
  view(): { target: Vector3; direction: Vector3; box: Box3 } | null {
    if (!this.current) return null;
    const { base, reach, forward, side } = this.context;
    const box = new Box3().setFromPoints([...this.current.focus, base.clone(), base.clone().setY(0.55 * reach)]);
    const [round, up] = this.current.angles ?? [0.45, 0.5];
    const direction = new Vector3()
      .addScaledVector(forward, Math.cos(round) * Math.cos(up))
      .addScaledVector(side, Math.sin(round) * Math.cos(up))
      .setY(Math.sin(up));
    return { target: box.getCenter(new Vector3()), direction, box };
  }

  status(): DemoStatus | null {
    if (!this.current) return null;
    const shown = this.steps.filter((s) => !s.once && s.label);
    // The step under way, or the labelled one it carries on.
    let at = this.index;
    while (at > 0 && !this.steps[at].label) at--;
    const step = this.steps[at];
    return {
      steps: shown.map((s) => s.label!),
      step: step.once ? -1 : shown.indexOf(step),
      chart: this.current.chart?.(),
      labels: this.current.labels?.() ?? [],
    };
  }

  /** A line through `points`, `width` CSS px, for this demo's scene. */
  line(points: Vector3[], colour: number, width: number, options: { dashed?: boolean; opacity?: number } = {}): Line2 {
    const geometry = new LineGeometry().setPositions(points.flatMap((p) => p.toArray()));
    const material = this.lineMaterial(colour, width, options);
    const line = new Line2(geometry, material);
    if (options.dashed) line.computeLineDistances();
    line.renderOrder = 5;
    return line;
  }

  /** Separate segments, given as pairs of points. */
  segments(pairs: [Vector3, Vector3][], colour: number, width: number, opacity: number): LineSegments2 {
    const geometry = new LineSegmentsGeometry().setPositions(pairs.flatMap(([a, b]) => [...a.toArray(), ...b.toArray()]));
    const segments = new LineSegments2(geometry, this.lineMaterial(colour, width, { opacity }));
    segments.renderOrder = 5;
    return segments;
  }

  private lineMaterial(colour: number, width: number, { dashed = false, opacity = 1 }: { dashed?: boolean; opacity?: number }): LineMaterial {
    const material = new LineMaterial({ color: colour, linewidth: width, dashed, dashSize: 14, gapSize: 9, transparent: true, opacity, depthWrite: false, worldUnits: false });
    material.resolution = new Vector2(1, 1);
    this.materials.push(material);
    return material;
  }

  private begin(index: number, q: Pose, time = 0): void {
    this.index = index;
    this.time = time;
    const step = this.steps[index];
    step.enter?.(q);
    this.duration = Math.max(1e-3, typeof step.duration === 'function' ? step.duration() : step.duration);
  }
}

// Helpers shared by the demos.

/** A point `r` mm from the base, `turn` radians round from forward towards the side, `height` mm up. */
function spot({ base, forward, side }: DemoContext, turn: number, r: number, height: number): Vector3 {
  return base.clone().addScaledVector(forward, r * Math.cos(turn)).addScaledVector(side, r * Math.sin(turn)).setY(height);
}

/** Joint values that put the tool at `at` pointing down, from the home pose; and where it got. */
function poseAt({ kinematics, solver, down }: DemoContext, at: Vector3): { q: Pose; at: Vector3 } {
  const q = kinematics.joints.map(() => 0);
  solver.solve(q, { position: at, approach: down }, 300, 8);
  return { q, at: solver.toolPoint(q) };
}

const lerpPose = (a: Pose, b: Pose, t: number, out: Pose) => {
  for (let i = 0; i < a.length; i++) out[i] = a[i] + (b[i] - a[i]) * t;
  return out;
};

/** The tool's path for a joint-space move from `a` to `b`. */
function toolPath({ solver }: DemoContext, poses: (t: number) => Pose, samples = 64): Vector3[] {
  return Array.from({ length: samples + 1 }, (_, i) => solver.toolPoint(poses(i / samples)));
}

/** A step that moves the joints from wherever they are to `to`, eased, over `duration` s. */
function moveTo(label: string, to: () => Pose, duration: number, profile: Profile = S_CURVE, once = false): Step {
  let from: Pose = [];
  return {
    label,
    duration,
    once,
    enter: (q) => (from = q.slice()),
    run: (t, q) => lerpPose(from, to(), profile.position(t), q),
  };
}

const hold = (seconds = HOLD): Step => ({ duration: seconds });

/** `step`, with `before` run as it starts. */
const entering = (step: Step, before: (q: Pose) => void): Step => ({
  ...step,
  enter(q) {
    before(q);
    step.enter?.(q);
  },
});

/** Points joined up with others no more than `spacing` apart, as poses (x, y, z). */
function densify(points: Vector3[], spacing: number): Pose[] {
  const out: Pose[] = [points[0].toArray()];
  for (let i = 1; i < points.length; i++) {
    const n = Math.max(1, Math.ceil(points[i].distanceTo(points[i - 1]) / spacing));
    for (let k = 1; k <= n; k++) out.push(new Vector3().lerpVectors(points[i - 1], points[i], k / n).toArray());
  }
  return out;
}

/**
 * Follows a list of points with the tool, IK at every frame, timed as a machine would move (see
 * pace): speeding up and slowing down at a steady rate, and slowing for corners. `moved` is told
 * how far along it the tool is.
 */
function follow(context: DemoContext, label: string | undefined, points: () => Vector3[], limits: Limits, moved?: (s: number) => void): Step {
  let path: Pose[] = [];
  let timing = pace([[0], [0]], limits);
  const goal: IkGoal = { position: new Vector3(), approach: context.down };
  const at: Pose = [];
  return {
    label,
    duration: () => {
      path = densify(points(), limits.window / 4);
      timing = pace(path, limits);
      return timing.duration;
    },
    run(t, q) {
      const s = timing.along(t * timing.duration);
      goal.position.fromArray(poseAlong(path, s, at));
      context.solver.solve(q, goal, 16, 0);
      moved?.(s);
    },
  };
}

// The demos.

function pointToPoint(context: DemoContext, demos: ArmDemos): Demo {
  const { reach } = context;
  const a = poseAt(context, spot(context, 0.8, 0.5 * reach, 0.4 * reach));
  const b = poseAt(context, spot(context, -0.55, 0.66 * reach, 0.08 * reach));
  let joint: Line2;
  let straight: Line2;
  const emphasise = (on: Line2) => {
    for (const line of [joint, straight]) (line.material as LineMaterial).opacity = line === on ? 1 : 0.3;
  };
  return {
    focus: [a.at, b.at],
    info: {
      id: 'point-to-point',
      title: 'Point to point',
      summary:
        'Two ways from A to B. In joint space every joint turns from its start angle to its end angle together: simple, but the tool sweeps a curve. Along a straight line, inverse kinematics finds the joint angles for every point on the way.',
    },
    build(scene) {
      const pose = new Array<number>(a.q.length);
      joint = demos.line(toolPath(context, (t) => lerpPose(a.q, b.q, t, pose)), COLOURS.joint, 3);
      straight = demos.line([b.at, a.at], COLOURS.line, 3, { dashed: true });
      scene.add(joint, straight);
      return [
        moveTo('Getting to A', () => a.q, 1.4, S_CURVE, true),
        entering(moveTo('Joint space: the tool sweeps a curve', () => b.q, 2.6), () => emphasise(joint)),
        hold(),
        entering(follow(context, 'Straight line: IK at every step', () => [b.at, a.at], { speed: 0.3 * reach, accel: 0.6 * reach, lateral: reach, window: 0.02 * reach }), () => emphasise(straight)),
        hold(),
      ];
    },
    labels: () => [
      { text: 'A', at: a.at },
      { text: 'B', at: b.at },
    ],
  };
}

function easing(context: DemoContext, demos: ArmDemos): Demo {
  const { reach } = context;
  const a = poseAt(context, spot(context, 0.65, 0.55 * reach, 0.16 * reach));
  const b = poseAt(context, spot(context, -0.65, 0.55 * reach, 0.16 * reach));
  let active = 0;
  let progress = 0;
  const move = (profile: Profile, index: number, to: () => Pose, label?: string): Step => {
    let from: Pose = [];
    return {
      label,
      duration: 1.8,
      enter(q) {
        from = q.slice();
        active = index;
      },
      run(t, q) {
        progress = t;
        lerpPose(from, to(), profile.position(t), q);
      },
    };
  };
  return {
    focus: [a.at, b.at],
    info: {
      id: 'easing',
      title: 'Easing',
      summary:
        'The same swing with three speed profiles. Constant speed starts and stops at once, an instant change the motors can’t make, so the arm jolts. A trapezoid ramps the speed at a set acceleration. An S-curve also eases the acceleration in and out, so the arm sets off and settles without a jerk.',
    },
    build(scene) {
      const pose = new Array<number>(a.q.length);
      scene.add(demos.line(toolPath(context, (t) => lerpPose(a.q, b.q, t, pose)), COLOURS.joint, 2, { opacity: 0.45 }));
      const steps: Step[] = [moveTo('Getting to A', () => a.q, 1.4, S_CURVE, true)];
      PROFILES.forEach((profile, i) => {
        steps.push(move(profile, i, () => b.q, profile.label), hold(0.5), move(profile, i, () => a.q), hold(0.5));
      });
      return steps;
    },
    chart: () => ({ profiles: PROFILES, active, t: progress }),
    labels: () => [
      { text: 'A', at: a.at },
      { text: 'B', at: b.at },
    ],
  };
}

function obstacles(context: DemoContext, demos: ArmDemos): Demo {
  const { kinematics, solver, reach, forward, side } = context;
  const a = poseAt(context, spot(context, 0.72, 0.56 * reach, 0.08 * reach));
  const b = poseAt(context, spot(context, -0.72, 0.56 * reach, 0.08 * reach));
  // The keep-out zone: a block between A and B standing on the floor, squared up with the arm.
  const half = new Vector3(0.1 * reach, 0.17 * reach, 0.08 * reach); // along forward, up, along the side
  const zoneCentre = spot(context, 0, 0.56 * reach, half.y);
  // The arm, as spheres of this radius along its links: joint to joint, then to the tool point.
  const radius = 0.05 * reach;
  const offset = new Vector3();
  /** Whether a point on a link is in the zone, or within `clearance` of it. */
  const inZone = (p: Vector3, clearance: number) => {
    const r = radius + clearance;
    offset.subVectors(p, zoneCentre);
    return Math.abs(offset.dot(forward)) < half.x + r && Math.abs(offset.y) < half.y + r && Math.abs(offset.dot(side)) < half.z + r;
  };
  const poses: ReturnType<Kinematics['pose']> = [];
  const point = new Vector3();
  const previous = new Vector3();
  const sample = new Vector3();
  /** Whether a pose is within the joints' travel, and clear of the zone by `clearance`. */
  const clearBy = (clearance: number) => (q: Pose): boolean => {
    for (let i = 0; i < q.length; i++) if (q[i] < kinematics.joints[i].min || q[i] > kinematics.joints[i].max) return false;
    kinematics.pose(q, poses);
    const stops = [...solver.chain, -1];
    for (let s = 0; s < stops.length; s++) {
      if (stops[s] >= 0) {
        const joint = kinematics.joints[stops[s]];
        point.copy(joint.origin);
        if (joint.parent >= 0) point.applyMatrix4(poses[joint.parent]);
      } else solver.toolPoint(q, point);
      if (s > 0) {
        const n = Math.max(1, Math.ceil(previous.distanceTo(point) / radius));
        for (let k = 0; k <= n; k++) if (inZone(sample.lerpVectors(previous, point, k / n), clearance)) return false;
      }
      previous.copy(point);
    }
    // The tool stays off the floor.
    return point.y > 5;
  };
  const valid = clearBy(0);
  /** The joint-space plan keeps this clear of the zone, so the pen's path made from it has room to be pulled in. */
  const roomy = clearBy(0.07 * reach);
  const STEP = 0.18;
  /** Whether the pen's tip is above the floor and `clearance` (and the links' radius) clear of the zone. */
  const probe = new Vector3();
  const tipClear = (clearance: number) => (p: Pose) => p[1] > 5 && !inZone(probe.fromArray(p), clearance);
  const MOVE: Limits = { speed: 0.35 * reach, accel: 0.8 * reach, lateral: 0.6 * reach, window: 0.03 * reach };

  /**
   * The plan, made the first time the demo is shown. The planner works in joint space, so the
   * whole arm stays clear; its path shows the way round (over the top). The pen's own path is then
   * pulled tight, a little clear of the zone, and its corners rounded, and the arm follows that
   * with IK. If following it would touch the zone, the arm follows the joint-space path instead.
   */
  let planned: { points: Vector3[]; tree: [Vector3, Vector3][]; tried: number; steps(): [Step, Step] } | null = null;
  const makePlan = () => {
    const lower = kinematics.joints.map((j) => Math.max(-Math.PI, j.min));
    const upper = kinematics.joints.map((j) => Math.min(Math.PI, j.max));
    const started = performance.now();
    const plan = rrtConnect(a.q, b.q, { valid: roomy, lower, upper, step: STEP, random: seeded(7), maxIterations: 6000 });
    const joints = plan.path ? optimize(plan.path, roomy, STEP, seeded(8)) : [a.q, b.q];
    const jointLength = pathLength(joints);
    const pose: Pose = [];
    const rough = toolPath(context, (t) => poseAlong(joints, t * jointLength, pose), 160).map((p) => p.toArray() as Pose);
    const step = 0.02 * reach;
    const tight = optimize(rough, tipClear(0.05 * reach), step, seeded(9), 300, 120);
    const pen = round(tight, tipClear(0.015 * reach), step, [0.12, 0.09, 0.06, 0.04].map((f) => f * reach)).map((p) => new Vector3().fromArray(p));
    // Follow it as the demo will, checking the whole arm.
    const q = a.q.slice();
    const goal: IkGoal = { position: new Vector3(), approach: context.down };
    const followable = densify(pen, 0.01 * reach).every((p) => {
      solver.solve(q, { ...goal, position: goal.position.fromArray(p) }, 30, 0);
      return solver.toolPoint(q).distanceTo(goal.position) < 0.003 * reach && valid(q);
    });
    if (import.meta.env.DEV) console.info(`obstacles: planned in ${Math.round(performance.now() - started)} ms, ${followable ? "following the pen's path" : 'following the joint path'}`);
    const reversed = pen.slice().reverse();
    const jointMove = (forwards: boolean, label: string): Step => ({
      label,
      duration: Math.max(2.5, jointLength / 0.8),
      run: (t, out) => poseAlong(joints, (forwards ? S_CURVE.position(t) : 1 - S_CURVE.position(t)) * jointLength, out),
    });
    return {
      points: followable ? pen : toolPath(context, (t) => poseAlong(joints, t * jointLength, pose), 120),
      tree: plan.explored.map(([p, r]) => [solver.toolPoint(p), solver.toolPoint(r)] as [Vector3, Vector3]),
      tried: plan.explored.length,
      steps: (): [Step, Step] =>
        followable
          ? [follow(context, 'Following the planned path', () => pen, MOVE), follow(context, 'And back the same way', () => reversed, MOVE)]
          : [jointMove(true, 'Following the planned path'), jointMove(false, 'And back the same way')],
    };
  };

  return {
    angles: [0.3, 0.8],
    focus: [a.at, b.at, ...[-1, 1].flatMap((f) => [-1, 1].flatMap((u) => [-1, 1].map((v) => zoneCentre.clone().addScaledVector(forward, f * half.x).addScaledVector(side, v * half.z).setY(zoneCentre.y + u * half.y))))],
    info: {
      id: 'obstacles',
      title: 'Obstacles',
      summary:
        'A keep-out zone stands between A and B, and the direct move would sweep the arm through it. A sampling planner (RRT-Connect) grows two trees of collision-free poses, one from each end, until they meet; the pen’s path is then pulled tight, its corners rounded, and followed, slowing for each corner.',
    },
    build(scene) {
      const plan = (planned ??= makePlan());
      // The zone: a faint block and its edges.
      const zoneMaterial = new MeshBasicMaterial({ color: COLOURS.zone, transparent: true, opacity: 0.12, depthWrite: false, side: DoubleSide });
      const block = new Mesh(new BoxGeometry(2 * half.x, 2 * half.y, 2 * half.z), zoneMaterial);
      block.position.copy(zoneCentre);
      block.rotation.y = -Math.atan2(forward.z, forward.x);
      block.renderOrder = 4;
      block.updateMatrixWorld();
      const corners = new EdgesGeometry(block.geometry).applyMatrix4(block.matrixWorld).getAttribute('position');
      const edgePairs = Array.from({ length: corners.count / 2 }, (_, i) => [new Vector3().fromBufferAttribute(corners, 2 * i), new Vector3().fromBufferAttribute(corners, 2 * i + 1)] as [Vector3, Vector3]);
      const pose: Pose = [];
      const direct = demos.line(toolPath(context, (t) => lerpPose(a.q, b.q, t, pose)), COLOURS.blocked, 3, { dashed: true });
      const explored = demos.segments(plan.tree, COLOURS.tree, 1, 0.22);
      const path = demos.line(plan.points, COLOURS.planned, 3);
      scene.add(block, demos.segments(edgePairs, COLOURS.zone, 1.5, 0.9), direct, explored, path);

      const count = (line: Line2 | LineSegments2) => (line.geometry as LineSegmentsGeometry).attributes.instanceStart.count;
      const reveal = (line: Line2 | LineSegments2, share: number) => ((line.geometry as LineSegmentsGeometry).instanceCount = Math.round(share * count(line)));
      const reset = () => {
        reveal(direct, 0);
        reveal(explored, 0);
        reveal(path, 0);
        (explored.material as LineMaterial).opacity = 0.22;
      };
      const [there, back] = plan.steps();
      return [
        entering(moveTo('Getting to A', () => a.q, 1.4, S_CURVE, true), reset),
        {
          label: segmentValid(a.q, b.q, valid, STEP) ? 'The direct move' : 'The direct move crosses the zone',
          duration: 2,
          enter: reset,
          run(t) {
            reveal(direct, S_CURVE.position(Math.min(1, t * 1.4)));
            zoneMaterial.opacity = 0.12 + 0.18 * Math.sin(Math.PI * t);
          },
        },
        { label: `Planning: ${plan.tried} moves tried`, duration: 1.8, run: (t) => reveal(explored, t) },
        {
          label: 'Shortened and smoothed',
          duration: 0.9,
          run(t) {
            reveal(path, S_CURVE.position(t));
            (explored.material as LineMaterial).opacity = 0.22 * (1 - t);
          },
        },
        there,
        hold(),
        back,
        hold(),
      ];
    },
    labels: () => [
      { text: 'A', at: a.at },
      { text: 'B', at: b.at },
    ],
  };
}

function drawing(context: DemoContext, demos: ArmDemos): Demo {
  const { reach, side, forward } = context;
  const PAPER = new Vector2(297, 210);
  const centre = spot(context, 0, 0.5 * reach, 0);
  /** The page's top, where the pen's tip draws; how high it lifts between strokes. */
  const surface = 0.6;
  const lift = 12;
  /** Drawing, and moving over with the pen up (lifting and lowering it too): mm and seconds. */
  const DRAW: Limits = { speed: 160, accel: 700, lateral: 300, window: 6 };
  const TRAVEL: Limits = { speed: 250, accel: 1000, lateral: 500, window: 3 };
  // On the page: x along the arm's side, y along forward; the drawing centred on it.
  const onPage = (x: number, y: number) => centre.clone().addScaledVector(side, x).addScaledVector(forward, y).setY(surface);
  // Turned half round, so it's the right way up from where the demo's camera looks.
  const strokes = CAT.strokes.map((stroke) => stroke.map(([x, y]) => onPage(CAT.width / 2 - x, CAT.height / 2 - y)));
  const above = (p: Vector3) => p.clone().setY(p.y + lift);
  const first = strokes[0][0];
  const last = strokes[strokes.length - 1].at(-1)!;
  const start = poseAt(context, above(first));

  return {
    focus: [onPage(-PAPER.x / 2, -PAPER.y / 2), onPage(PAPER.x / 2, PAPER.y / 2), above(first)],
    info: {
      id: 'drawing',
      title: 'Drawing',
      summary:
        'The pen draws a cat, traced from a public-domain Art Nouveau print: each line thinned to its centre and followed into a stroke. Inverse kinematics turns every point into joint angles as the pen moves, tip held on the paper; it slows for each corner, and between strokes lifts clear and moves over.',
    },
    build(scene) {
      const paper = new Mesh(new BoxGeometry(PAPER.x, 0.4, PAPER.y), new MeshBasicMaterial({ color: COLOURS.paper }));
      paper.position.copy(centre).setY(0.2);
      paper.rotation.y = -Math.atan2(side.z, side.x);
      // The ink: each stroke in millimetre pieces, shown up to where the pen's tip has been.
      const inks = strokes.map((points) => {
        const pieces = densify(points, 1).map((p) => new Vector3(p[0], surface + 0.1, p[2]));
        const along = [0];
        for (let i = 1; i < pieces.length; i++) along.push(along[i - 1] + pieces[i].distanceTo(pieces[i - 1]));
        return { line: demos.line(pieces, COLOURS.ink, 2), along };
      });
      scene.add(paper, ...inks.map((ink) => ink.line));
      /** Ink as far as `s` along a stroke: the pieces that end before it. */
      const inked = (stroke: number, s: number) => {
        const { line, along } = inks[stroke];
        let count = 0;
        while (count < along.length - 1 && along[count + 1] <= s + 1e-6) count++;
        (line.geometry as LineSegmentsGeometry).instanceCount = count;
      };
      const clear = () => inks.forEach((_, i) => inked(i, -1));
      const steps: Step[] = [
        entering(moveTo('Getting into place', () => start.q, 1.4, S_CURVE, true), clear),
        entering(follow(context, 'Pen down', () => [above(first), first], TRAVEL), clear),
      ];
      strokes.forEach((points, i) => {
        if (i > 0) {
          const [from, to] = [strokes[i - 1].at(-1)!, points[0]];
          steps.push(follow(context, undefined, () => [from, above(from), above(to), to], TRAVEL));
        }
        steps.push(follow(context, i === 0 ? 'Drawing the cat' : undefined, () => points, DRAW, (s) => inked(i, s)));
      });
      return [
        ...steps,
        follow(context, 'Pen up', () => [last, above(last), above(first)], TRAVEL),
        hold(1.6),
      ];
    },
  };
}
