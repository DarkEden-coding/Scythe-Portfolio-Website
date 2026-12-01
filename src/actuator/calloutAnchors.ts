import { Matrix4, Vector3 } from 'three';
import type { Actuator, PartTarget } from './actuator.ts';
import type { Section } from './section.ts';
import type { PickImage, Stage } from './stage.ts';

/**
 * A kept point is moved once it is nearer its part's visible edge than this, pick pixels, or than
 * half as far in as the best point on the part (on small parts)...
 */
const KEEP_INSET = 4;
/** ...or once a point this many times further in shows up. */
const BETTER = 3;
/** Parts whose middles are this close, mm, are taken as one, and the lead the one shown has (see `points`). */
const SAME_CENTRE = 1;
const LEAD = 1.5;

/**
 * Where the callout lines meet their parts: on each part where it can be seen, as far in from its
 * visible edges as it goes, so a dot is clearly on its part. Each point is chosen from a pick
 * (see Stage.pick) and then kept, moving with its part, until it is hidden or near an edge.
 */
export class CalloutAnchors {
  /**
   * Per part (index into the actuator's parts): its point, in the part's frame (see
   * Actuator.partFrame), and how far in from the part's visible edges it was, pick pixels.
   */
  private readonly offsets = new Map<number, { offset: Vector3; inset: number }>();
  /** The parts whose points `points` gave last, among parts that share a middle. */
  private readonly leaders = new Set<number>();
  /** Bumped by `clear`, so a pick that comes back afterwards is ignored. */
  private generation = 0;
  private readonly frame = new Matrix4();
  private readonly p = new Vector3();

  constructor(
    private readonly actuator: Actuator,
    private readonly section: Section,
  ) {}

  /** Forget every point (for a new set of callouts). */
  clear(): void {
    this.offsets.clear();
    this.leaders.clear();
    this.generation++;
  }

  /**
   * World points on the parts `target` names, for those seen so far. Parts that share a middle
   * (a bearing's races and cage) get one point between them, on the one that shows most; the one
   * that had it keeps it until another shows clearly more.
   */
  points(target: PartTarget): Vector3[] {
    const kept: { part: number; centre: Vector3; score: number; point: Vector3 }[] = [];
    for (const part of this.actuator.find(target, true)) {
      const seen = this.offsets.get(part);
      if (!seen) continue;
      this.actuator.partFrame(part, this.frame);
      const centre = new Vector3().setFromMatrixPosition(this.frame);
      const point = seen.offset.clone().applyMatrix4(this.frame);
      const score = seen.inset * (this.leaders.has(part) ? LEAD : 1);
      const same = kept.find((k) => k.centre.distanceTo(centre) < SAME_CENTRE);
      if (!same) kept.push({ part, centre, score, point });
      else if (score > same.score) {
        this.leaders.delete(same.part);
        Object.assign(same, { part, score, point });
      } else this.leaders.delete(part);
    }
    for (const { part } of kept) this.leaders.add(part);
    return kept.map((k) => k.point);
  }

  /**
   * Pick, then choose or check the point on each part `targets` name from what it shows. Resolves
   * to the pick (null if one was already under way).
   */
  async pick(stage: Stage, targets: PartTarget[]): Promise<PickImage | null> {
    // The pick comes back a few frames later, by when the parts have moved on: keep their frames
    // as drawn.
    const frames = new Map<number, Matrix4>();
    for (const i of targets.flatMap((t) => this.actuator.find(t, true))) frames.set(i, this.actuator.partFrame(i, new Matrix4()));
    const generation = this.generation;
    const image = await stage.pick();
    if (image && generation === this.generation) this.update(image, frames);
    return image;
  }

  private update(image: PickImage, frames: Map<number, Matrix4>): void {
    for (const i of this.offsets.keys()) if (!frames.has(i)) this.offsets.delete(i);
    if (!frames.size) return;
    const { width, part } = image;
    const owner = new Int32Array(width * image.height);
    for (let k = 0; k < owner.length; k++) {
      const i = this.actuator.partIndex(part[k]);
      owner[k] = frames.has(i) ? i : -1;
    }
    const inset = insets(owner, width, image.height);
    const best = new Map<number, number>();
    owner.forEach((i, k) => {
      const b = best.get(i);
      if (i >= 0 && (b === undefined || inset[k] > inset[b])) best.set(i, k);
    });

    for (const [i, frame] of frames) {
      const top = best.get(i);
      if (top === undefined) {
        this.offsets.delete(i);
        continue;
      }
      const kept = this.offsets.get(i);
      if (kept) {
        // Measured around the point: on a small part the pick's coarse pixels make it flicker.
        const here = nearInset(owner, inset, width, pixelOf(image, this.p.copy(kept.offset).applyMatrix4(frame)), i);
        if (here >= Math.min(KEEP_INSET, inset[top] / 2) && here * BETTER >= inset[top]) {
          kept.inset = here;
          continue;
        }
      }
      const offset = this.pointAt(image, top).applyMatrix4(this.frame.copy(frame).invert());
      this.offsets.set(i, { offset, inset: inset[top] });
    }
  }

  /** The world point pick pixel `k` shows. */
  private pointAt(image: PickImage, k: number): Vector3 {
    const { width, height, depth, back, camera } = image;
    const origin = new Vector3().setFromMatrixPosition(camera.matrixWorld);
    const ray = new Vector3((((k % width) + 0.5) / width) * 2 - 1, ((Math.floor(k / width) + 0.5) / height) * 2 - 1, 0.5)
      .unproject(camera)
      .sub(origin)
      .normalize();
    const forward = new Vector3(0, 0, -1).transformDirection(camera.matrixWorld);
    let far = depth[k] / ray.dot(forward);
    // A back face seen through the section: the part's cut face is where the ray first reaches
    // what the section keeps.
    if (back[k] && this.section.removes(origin)) {
      let near = 0;
      for (let step = 0; step < 24; step++) {
        const mid = (near + far) / 2;
        if (this.section.removes(this.p.copy(origin).addScaledVector(ray, mid))) near = mid;
        else far = mid;
      }
    }
    return origin.addScaledVector(ray, far);
  }
}

/** The pick pixel a world point falls on, or -1 off screen. */
function pixelOf(image: PickImage, p: Vector3): number {
  const ndc = p.clone().project(image.camera);
  const x = Math.floor(((ndc.x + 1) / 2) * image.width);
  const y = Math.floor(((ndc.y + 1) / 2) * image.height);
  if (ndc.z > 1 || x < 0 || y < 0 || x >= image.width || y >= image.height) return -1;
  return y * image.width + x;
}

/** The largest inset on part `i` within two pixels of pixel `k` (0 if none, or `k` is -1). */
function nearInset(owner: Int32Array, inset: Float32Array, width: number, k: number, i: number): number {
  if (k < 0) return 0;
  const [x, y, height] = [k % width, Math.floor(k / width), owner.length / width];
  let most = 0;
  for (let dy = -2; dy <= 2; dy++) {
    for (let dx = -2; dx <= 2; dx++) {
      const [nx, ny] = [x + dx, y + dy];
      if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue;
      const n = ny * width + nx;
      if (owner[n] === i) most = Math.max(most, inset[n]);
    }
  }
  return most;
}

/**
 * How far each pixel is from the edge of its part's area, in pixels (roughly: a two-pass chamfer
 * distance); 0 where no wanted part is.
 */
export function insets(owner: Int32Array, width: number, height: number): Float32Array {
  const d = new Float32Array(owner.length);
  for (let k = 0; k < d.length; k++) d[k] = owner[k] >= 0 ? Infinity : 0;
  const DIAGONAL = Math.SQRT2;
  const relax = (k: number, x: number, y: number, dx: number, dy: number, cost: number) => {
    const [nx, ny] = [x + dx, y + dy];
    const outside = nx < 0 || ny < 0 || nx >= width || ny >= height;
    const n = ny * width + nx;
    const via = outside || owner[n] !== owner[k] ? cost : d[n] + cost;
    if (via < d[k]) d[k] = via;
  };
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const k = y * width + x;
      if (owner[k] < 0) continue;
      relax(k, x, y, -1, 0, 1);
      relax(k, x, y, 0, -1, 1);
      relax(k, x, y, -1, -1, DIAGONAL);
      relax(k, x, y, 1, -1, DIAGONAL);
    }
  }
  for (let y = height - 1; y >= 0; y--) {
    for (let x = width - 1; x >= 0; x--) {
      const k = y * width + x;
      if (owner[k] < 0) continue;
      relax(k, x, y, 1, 0, 1);
      relax(k, x, y, 0, 1, 1);
      relax(k, x, y, 1, 1, DIAGONAL);
      relax(k, x, y, -1, 1, DIAGONAL);
    }
  }
  return d;
}
