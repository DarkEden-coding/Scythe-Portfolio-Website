import { Matrix4, Vector3 } from 'three';
import type { JointDef, MachineManifest } from './manifest.ts';

/** A joint, with its axis as vectors (unit `axis`). */
export interface Joint extends Omit<JointDef, 'origin' | 'axis'> {
  origin: Vector3;
  axis: Vector3;
  /** Index of the body it moves, and of that body's parent (-1: the world). */
  body: number;
  parent: number;
}

interface Body {
  id: string;
  /** Index of its parent body, -1 for none; parents come before their children. */
  parent: number;
  /** Index of its joint in `Kinematics.joints`, -1 for a body fixed to its parent. */
  joint: number;
}

const turn = new Matrix4();
const shift = new Matrix4();
const motion = new Matrix4();

/**
 * Moves a joint by `q` from home: a turn of `q` radians about its axis, or a slide of `q` mm along
 * it. The motion is in the joint's home frame, which is the parent body's own frame.
 */
export function jointMotion(joint: Pick<Joint, 'type' | 'origin' | 'axis'>, q: number, out: Matrix4): Matrix4 {
  if (joint.type === 'prismatic') {
    return out.makeTranslation(joint.axis.x * q, joint.axis.y * q, joint.axis.z * q);
  }
  const { x, y, z } = joint.origin;
  out.makeTranslation(x, y, z).multiply(turn.makeRotationAxis(joint.axis, q));
  return out.multiply(shift.makeTranslation(-x, -y, -z));
}

/**
 * The machine's body tree. Each body's transform takes its parts from where they are at home to
 * where they are for joint values `q` (in `joints` order): its parent's, then its own joint's motion.
 */
export class Kinematics {
  readonly bodies: Body[] = [];
  readonly joints: Joint[] = [];
  private readonly index = new Map<string, number>();

  constructor(manifest: Pick<MachineManifest, 'bodies'>) {
    // Parents first, whatever order the manifest lists them in.
    const pending = [...manifest.bodies];
    while (pending.length) {
      const next = pending.findIndex((b) => b.parent === null || this.index.has(b.parent));
      if (next < 0) throw new Error(`machine.json: bodies with missing or circular parents: ${pending.map((b) => b.id).join(', ')}`);
      const [def] = pending.splice(next, 1);
      const parent = def.parent === null ? -1 : this.index.get(def.parent)!;
      const body = this.bodies.length;
      let joint = -1;
      if (def.joint) {
        joint = this.joints.length;
        this.joints.push({
          ...def.joint,
          origin: new Vector3(...def.joint.origin),
          axis: new Vector3(...def.joint.axis).normalize(),
          body,
          parent,
        });
      }
      this.index.set(def.id, body);
      this.bodies.push({ id: def.id, parent, joint });
    }
  }

  bodyIndex(id: string): number {
    const i = this.index.get(id);
    if (i === undefined) throw new Error(`machine.json: no body '${id}'`);
    return i;
  }

  /** Each body's transform for joint values `q`, in `bodies` order, into `out` (grown as needed). */
  pose(q: ArrayLike<number>, out: Matrix4[] = []): Matrix4[] {
    this.bodies.forEach((body, i) => {
      const m = (out[i] ??= new Matrix4());
      if (body.parent < 0) m.identity();
      else m.copy(out[body.parent]);
      if (body.joint >= 0) m.multiply(jointMotion(this.joints[body.joint], q[body.joint], motion));
    });
    return out;
  }

  /**
   * Rates per unit of joints' travel keyed by the body each joint moves (as machine.json gives
   * them), as [joint index, rate] pairs.
   */
  rates(by: Record<string, number>): [number, number][] {
    return Object.entries(by).map(([id, rate]) => {
      const joint = this.bodies[this.bodyIndex(id)].joint;
      if (joint < 0) throw new Error(`machine.json: body '${id}' has no joint to turn by`);
      return [joint, rate];
    });
  }

  /** The joints that move `body`, from the root down. */
  chain(body: number): number[] {
    const joints: number[] = [];
    for (let b = body; b >= 0; b = this.bodies[b].parent) {
      if (this.bodies[b].joint >= 0) joints.unshift(this.bodies[b].joint);
    }
    return joints;
  }

  /** Whether `joint` moves `body`. */
  moves(joint: number, body: number): boolean {
    return this.chain(body).includes(joint);
  }
}
