import {
  Box3,
  BoxGeometry,
  BufferAttribute,
  BufferGeometry,
  CylinderGeometry,
  InstancedMesh,
  type Material,
  Matrix4,
  Mesh,
  Sphere,
  Vector3,
} from 'three';
import type { Kinematics } from './kinematics.ts';
import type { LoopDef } from './manifest.ts';

// Belts and chains, drawn from their path (see LoopDef): straight runs tangent to each pulley or
// sprocket in turn and arcs round them, in the loop's plane, rebuilt as the bodies move.

/** A stop in the loop's plane: its centre, and its radius signed by its wrap (+ anticlockwise). */
export interface Circle {
  x: number;
  y: number;
  s: number;
}

type Piece =
  | { line: true; x: number; y: number; tx: number; ty: number; length: number }
  | { line: false; x: number; y: number; r: number; start: number; sweep: number; length: number };

export interface LoopPath {
  pieces: Piece[];
  /** Where each piece starts along the path. */
  starts: number[];
  length: number;
}

const TAU = 2 * Math.PI;
const mod = (a: number, n: number) => ((a % n) + n) % n;

/**
 * The run from one circle to the next: the line touching both on the sides their wraps put it,
 * leaving `a` at a − s·n and reaching `b` at b − s·n, n being the run's left normal.
 */
function tangent(a: Circle, b: Circle) {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const distance = Math.hypot(dx, dy);
  const theta = Math.atan2(dy, dx) - Math.asin(Math.max(-1, Math.min(1, (b.s - a.s) / Math.max(distance, 1e-9))));
  const [tx, ty] = [Math.cos(theta), Math.sin(theta)];
  const [nx, ny] = [-ty, tx];
  return { from: { x: a.x - a.s * nx, y: a.y - a.s * ny }, to: { x: b.x - b.s * nx, y: b.y - b.s * ny }, tx, ty };
}

/**
 * The path round `circles` in order: an open one from the first (a clamp) to the last, or an
 * endless one starting where it leaves the first.
 */
export function loopPath(circles: Circle[], closed: boolean): LoopPath {
  const n = circles.length;
  const runs = Array.from({ length: closed ? n : n - 1 }, (_, i) => tangent(circles[i], circles[(i + 1) % n]));
  const pieces: Piece[] = [];
  const arc = (c: Circle, arrive: { x: number; y: number }, leave: { x: number; y: number }) => {
    if (c.s === 0) return;
    const r = Math.abs(c.s);
    const start = Math.atan2(arrive.y - c.y, arrive.x - c.x);
    const end = Math.atan2(leave.y - c.y, leave.x - c.x);
    const sweep = c.s > 0 ? mod(end - start, TAU) : -mod(start - end, TAU);
    pieces.push({ line: false, x: c.x, y: c.y, r, start, sweep, length: r * Math.abs(sweep) });
  };
  runs.forEach((run, i) => {
    if (i > 0) arc(circles[i], runs[i - 1].to, run.from);
    const length = Math.hypot(run.to.x - run.from.x, run.to.y - run.from.y);
    pieces.push({ line: true, x: run.from.x, y: run.from.y, tx: run.tx, ty: run.ty, length });
  });
  if (closed) arc(circles[0], runs[n - 1].to, runs[0].from);
  const starts: number[] = [];
  let length = 0;
  for (const piece of pieces) {
    starts.push(length);
    length += piece.length;
  }
  return { pieces, starts, length };
}

/** The point and direction of travel `s` along `path` (clamped to it), into `out`: [x, y, tx, ty]. */
export function pointAt(path: LoopPath, s: number, out: number[] = [0, 0, 0, 0]): number[] {
  const { pieces, starts } = path;
  let lo = 0;
  let hi = pieces.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (starts[mid] <= s) lo = mid;
    else hi = mid - 1;
  }
  const piece = pieces[lo];
  const along = Math.max(0, Math.min(piece.length, s - starts[lo]));
  if (piece.line) {
    out[0] = piece.x + piece.tx * along;
    out[1] = piece.y + piece.ty * along;
    out[2] = piece.tx;
    out[3] = piece.ty;
  } else {
    const turn = Math.sign(piece.sweep);
    const angle = piece.start + (turn * along) / piece.r;
    const [c, sn] = [Math.cos(angle), Math.sin(angle)];
    out[0] = piece.x + piece.r * c;
    out[1] = piece.y + piece.r * sn;
    out[2] = -sn * turn;
    out[3] = c * turn;
  }
  return out;
}

/**
 * A GT2 belt's section about its pitch line, mm: its back, the land between teeth, and the tooth
 * tips (towards the pulleys, on the left of travel); and where along each tooth pitch the profile
 * turns (land, land, tip, tip).
 */
const BELT = { back: 0.376, land: 0.254, tip: 1.004 };
const TOOTH = [
  [0, BELT.land],
  [0.4, BELT.land],
  [0.5, BELT.tip],
  [0.9, BELT.tip],
] as const;
/** A constant-force spring's steel band: half its thickness either side of its line, mm, smooth. */
const BAND = { back: 0.2, land: 0.2, tip: 0.2 };
const SMOOTH = [[0, BAND.land]] as const;
/** #25 roller chain, mm: roller and pin radii, link plate height, length beyond the pins, thickness. */
const CHAIN = { roller: 1.65, pin: 0.9, plateHeight: 5.8, plateOverhang: 2.6, plate: 0.75 };

const point = [0, 0, 0, 0];
const p = new Vector3();
const t = new Vector3();
const left = new Vector3();
const basis = new Matrix4();

/** One belt or chain: its meshes, and their geometry rebuilt from the bodies' poses. */
export class Loop {
  readonly meshes: Mesh[];
  private readonly stops: { body: number; centre: Vector3; s: number }[];
  private readonly normal: Vector3;
  private readonly rates: [number, number][];
  private readonly circles: Circle[];
  /** World plane: origin, normal and in-plane axes. */
  private readonly origin = new Vector3();
  private readonly n = new Vector3();
  private readonly u = new Vector3();
  private readonly v = new Vector3();
  private readonly centre = new Vector3();
  /** The inputs the geometry was last built from, to skip rebuilding it when nothing moved. */
  private last: number[] = [];
  /** Belt: how many samples its index was last written for (see buildBelt). */
  private indexed = 0;
  /** Belt: its geometry's capacity in samples. Chain: its link count. */
  private capacity = 0;

  constructor(
    readonly def: LoopDef,
    kinematics: Kinematics,
    materials: (index: number) => Material,
  ) {
    this.stops = def.path.map((stop) => ({ body: kinematics.bodyIndex(stop.body), centre: new Vector3(...stop.centre), s: stop.wrap * stop.radius }));
    this.normal = new Vector3(...def.normal).normalize();
    this.rates = kinematics.rates(def.by ?? {});
    this.circles = this.stops.map((stop) => ({ x: 0, y: 0, s: stop.s }));
    const home = kinematics.pose(kinematics.joints.map(() => 0));
    const length = this.trace(home);
    if (def.kind !== 'chain') {
      const geometry = new BufferGeometry();
      this.meshes = [new Mesh(geometry, materials(0))];
      this.grow(Math.ceil((length / def.pitch) * TOOTH.length * 1.25) + 8);
    } else {
      this.capacity = Math.max(3, Math.round(length / def.pitch));
      const links = this.capacity;
      const roller = new CylinderGeometry(CHAIN.roller, CHAIN.roller, def.width, 16);
      const pin = new CylinderGeometry(CHAIN.pin, CHAIN.pin, def.width + 4 * CHAIN.plate + 1, 8);
      const plate = new BoxGeometry(1, 1, 1);
      this.meshes = [new InstancedMesh(roller, materials(0), links), new InstancedMesh(pin, materials(1), links), new InstancedMesh(plate, materials(2), 2 * links)];
    }
    for (const mesh of this.meshes) mesh.frustumCulled = false;
    this.update(home, kinematics.joints.map(() => 0));
  }

  /** Rebuild the geometry for the bodies' poses (`bodies`) and joint values `q`. */
  update(bodies: Matrix4[], q: ArrayLike<number>): void {
    const travel = this.rates.reduce((sum, [joint, rate]) => sum + rate * q[joint], 0);
    this.trace(bodies);
    const key = [travel, ...this.circles.flatMap((c) => [c.x, c.y]), ...this.origin.toArray(), ...this.n.toArray()];
    if (key.length === this.last.length && key.every((k, i) => Math.abs(k - this.last[i]) < 1e-6)) return;
    this.last = key;
    const path = loopPath(this.circles, this.def.closed);
    if (this.def.kind !== 'chain') this.buildBelt(path, travel);
    else this.buildChain(path, travel);
  }

  /** The stops' centres in the loop's world plane, for the bodies' poses; returns the path's length. */
  private trace(bodies: Matrix4[]): number {
    const first = this.stops[0];
    this.origin.copy(first.centre).applyMatrix4(bodies[first.body]);
    this.n.copy(this.normal).transformDirection(bodies[first.body]);
    // u: towards the next stop, in the plane.
    const next = this.stops[1];
    this.u.copy(next.centre).applyMatrix4(bodies[next.body]).sub(this.origin);
    this.u.addScaledVector(this.n, -this.u.dot(this.n));
    if (this.u.lengthSq() < 1e-9) this.u.set(1, 0, 0).addScaledVector(this.n, -this.n.x);
    this.u.normalize();
    this.v.crossVectors(this.n, this.u);
    this.stops.forEach((stop, i) => {
      this.centre.copy(stop.centre).applyMatrix4(bodies[stop.body]).sub(this.origin);
      this.circles[i].x = this.centre.dot(this.u);
      this.circles[i].y = this.centre.dot(this.v);
    });
    return loopPath(this.circles, this.def.closed).length;
  }

  /** The point `s` along `path` in the world (p), its direction (t) and left normal (left). */
  private place(path: LoopPath, s: number): void {
    pointAt(path, s, point);
    p.copy(this.origin).addScaledVector(this.u, point[0]).addScaledVector(this.v, point[1]);
    t.set(0, 0, 0).addScaledVector(this.u, point[2]).addScaledVector(this.v, point[3]);
    left.crossVectors(this.n, t);
  }

  /** Room for `samples` samples along the belt (8 vertices and 24 indices each), plus its two end caps. */
  private grow(samples: number): void {
    this.capacity = samples;
    const geometry = this.meshes[0].geometry;
    const vertices = samples * 8 + 8;
    geometry.setAttribute('position', new BufferAttribute(new Float32Array(vertices * 3), 3));
    geometry.setAttribute('normal', new BufferAttribute(new Float32Array(vertices * 3), 3));
    geometry.setIndex(new BufferAttribute(new Uint32Array(samples * 24 + 12), 1));
    this.indexed = 0;
  }

  /**
   * The belt: a band about its pitch line, its back on the right of travel and its teeth on the
   * left, sampled at each tooth's profile corners. An endless belt's teeth move on by `travel`; an
   * open one's stay put relative to its clamped ends, which are capped.
   */
  private buildBelt(path: LoopPath, travel: number): void {
    const { pitch, width, closed } = this.def;
    // A GT2 belt's toothed section, or a band's plain one sampled every `pitch`.
    const [section, profile] = this.def.kind === 'band' ? [BAND, SMOOTH] : [BELT, TOOTH];
    const length = path.length;
    // Where along the path each sample is, and how deep the belt is there.
    const samples: [number, number][] = [[0, section.land]];
    const offset = closed ? mod(travel, pitch) - pitch : 0;
    for (let k = 0; ; k++) {
      const base = offset + k * pitch;
      if (base >= length) break;
      for (const [phase, depth] of profile) {
        const s = base + phase * pitch;
        if (s > 0 && s < length) samples.push([s, depth]);
      }
    }
    samples.push([length, section.land]);
    if (samples.length > this.capacity) this.grow(Math.ceil(samples.length * 1.25));

    const geometry = this.meshes[0].geometry;
    const positions = geometry.getAttribute('position') as BufferAttribute;
    const normals = geometry.getAttribute('normal') as BufferAttribute;
    const index = geometry.getIndex()!;
    const half = width / 2;
    let vertex = 0;
    let at = 0;
    // Its bounds, kept as it's built: working them out after from the whole buffer every frame costs more than the building.
    const low = [Infinity, Infinity, Infinity];
    const high = [-Infinity, -Infinity, -Infinity];
    const put = (x: Vector3, normal: Vector3) => {
      positions.setXYZ(vertex, x.x, x.y, x.z);
      if (x.x < low[0]) low[0] = x.x;
      if (x.y < low[1]) low[1] = x.y;
      if (x.z < low[2]) low[2] = x.z;
      if (x.x > high[0]) high[0] = x.x;
      if (x.y > high[1]) high[1] = x.y;
      if (x.z > high[2]) high[2] = x.z;
      normals.setXYZ(vertex, normal.x, normal.y, normal.z);
      return vertex++;
    };
    const corner = new Vector3();
    const toward = new Vector3();
    /** The section's corner: across the band (side ±1) and out from the pitch line (out: + left). */
    const cornerAt = (side: number, out: number) => corner.copy(p).addScaledVector(this.n, side * half).addScaledVector(left, out);
    // Each strip's two edges, as (side, back or toothed face), and which way it faces: the back
    // (−left), the teeth (+left) and the two edges (∓n). (second − first) × t is the facing.
    const strips: [first: [number, boolean], second: [number, boolean], facing: () => Vector3][] = [
      [[1, true], [-1, true], () => toward.copy(left).negate()],
      [[-1, false], [1, false], () => toward.copy(left)],
      [[-1, true], [-1, false], () => toward.copy(this.n).negate()],
      [[1, false], [1, true], () => toward.copy(this.n)],
    ];
    samples.forEach(([s, depth]) => {
      this.place(path, s);
      for (const [first, second, facing] of strips) {
        const n = facing();
        put(cornerAt(first[0], first[1] ? -section.back : depth), n);
        put(cornerAt(second[0], second[1] ? -section.back : depth), n);
      }
    });
    // The strips' triangles depend only on how many samples there are: written when that changes.
    at = (samples.length - 1) * 24;
    const reindex = samples.length !== this.indexed;
    if (reindex) {
      this.indexed = samples.length;
      let k = 0;
      for (let i = 1; i < samples.length; i++) {
        for (let strip = 0; strip < 4; strip++) {
          const f0 = (i - 1) * 8 + strip * 2;
          const f1 = i * 8 + strip * 2;
          index.array[k++] = f0;
          index.array[k++] = f0 + 1;
          index.array[k++] = f1;
          index.array[k++] = f0 + 1;
          index.array[k++] = f1 + 1;
          index.array[k++] = f1;
        }
      }
    }
    let capsChanged = false;
    if (!closed) {
      // End caps, facing back along the belt at its start and on along it at its end.
      for (const [s, sign] of [[0, -1], [length, 1]] as const) {
        this.place(path, s);
        const facing = toward.copy(t).multiplyScalar(sign);
        const quad = [put(cornerAt(-1, -section.back), facing), put(cornerAt(1, -section.back), facing), put(cornerAt(1, section.land), facing), put(cornerAt(-1, section.land), facing)];
        // Wound to face `facing`.
        const a = new Vector3().fromBufferAttribute(positions, quad[0]);
        const b = new Vector3().fromBufferAttribute(positions, quad[1]).sub(a);
        const c = new Vector3().fromBufferAttribute(positions, quad[2]).sub(a);
        if (b.cross(c).dot(facing) < 0) quad.reverse();
        for (const k of [0, 1, 2, 0, 2, 3]) {
          capsChanged ||= index.array[at] !== quad[k];
          index.array[at++] = quad[k];
        }
      }
    }
    positions.needsUpdate = normals.needsUpdate = true;
    if (reindex || capsChanged) index.needsUpdate = true;
    geometry.setDrawRange(0, at);
    geometry.boundingBox = (geometry.boundingBox ?? new Box3()).set(new Vector3(...low), new Vector3(...high));
    geometry.boundingSphere = geometry.boundingBox.getBoundingSphere(geometry.boundingSphere ?? new Sphere());
  }

  /**
   * The chain: a roller and pin at each pitch along the path, run on by `travel`, and a pair of
   * link plates between each two, inner and outer links in turn.
   */
  private buildChain(path: LoopPath, travel: number): void {
    const { length } = path;
    const links = this.capacity;
    const spacing = length / links;
    const [rollers, pins, plates] = this.meshes as InstancedMesh[];
    const pinsAt: Vector3[] = [];
    for (let k = 0; k < links; k++) {
      this.place(path, mod(k * spacing + travel, length));
      pinsAt.push(p.clone());
      // Cylinders run along their y: across the chain, along the plane's normal.
      basis.makeBasis(t, this.n, new Vector3().crossVectors(t, this.n)).setPosition(p);
      rollers.setMatrixAt(k, basis);
      pins.setMatrixAt(k, basis);
    }
    const x = new Vector3();
    const y = new Vector3();
    const mid = new Vector3();
    for (let k = 0; k < links; k++) {
      const a = pinsAt[k];
      const b = pinsAt[(k + 1) % links];
      x.subVectors(b, a);
      const chord = x.length();
      x.divideScalar(chord || 1);
      y.crossVectors(this.n, x);
      // Inner links sit against the rollers, outer ones outside them.
      const gap = this.def.width / 2 + CHAIN.plate * (k % 2 === 0 ? 0.5 : 1.5);
      for (const [i, side] of [[0, 1], [1, -1]] as const) {
        mid.addVectors(a, b).multiplyScalar(0.5).addScaledVector(this.n, side * gap);
        basis
          .makeBasis(x.clone().multiplyScalar(chord + CHAIN.plateOverhang), y.clone().multiplyScalar(CHAIN.plateHeight), this.n.clone().multiplyScalar(CHAIN.plate))
          .setPosition(mid);
        plates.setMatrixAt(2 * k + i, basis);
      }
    }
    for (const mesh of [rollers, pins, plates]) {
      mesh.instanceMatrix.needsUpdate = true;
      mesh.computeBoundingBox();
      mesh.computeBoundingSphere();
    }
  }
}
