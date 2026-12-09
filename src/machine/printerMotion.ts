import type { Kinematics } from './kinematics.ts';
import type { MachineManifest } from './manifest.ts';
import { Box3, BoxGeometry, Color, InstancedMesh, Matrix4, MeshStandardMaterial, Vector3 } from 'three';
import type { Pose } from './planner.ts';
import { PrintJob, type PrintSpeeds, type Sliced } from './printJob.ts';
import type { Motion, MotionContext } from './viewer.ts';

/** Indices of the gantry's X, Y and Z joints. */
interface GantryJoints {
  x: number;
  y: number;
  z: number;
}

/**
 * Finds the gantry's axes among the prismatic joints from their directions: Z is the one closest
 * to vertical, X the horizontal one closest to the model's X, and Y the other horizontal one.
 */
export function gantryJoints(kinematics: Kinematics): GantryJoints {
  const prismatic = kinematics.joints.map((j, i) => ({ j, i })).filter(({ j }) => j.type === 'prismatic');
  const best = (score: (axis: { x: number; y: number; z: number }) => number, from = prismatic) =>
    from.reduce((a, b) => (score(b.j.axis) > score(a.j.axis) ? b : a));
  if (prismatic.length < 3) throw new Error('machine.json: a printer needs X, Y and Z prismatic joints');
  const z = best((a) => Math.abs(a.y));
  const level = prismatic.filter((p) => p !== z);
  const x = best((a) => Math.abs(a.x), level);
  const y = best((a) => Math.abs(a.z), level.filter((p) => p !== x));
  return { x: x.i, y: y.i, z: z.i };
}

/**
 * Which way along the Z joint's travel the nozzle rises from the bed: up the world if Z carries the
 * nozzle, down it if Z carries the bed. Z carries the nozzle if it moves the end effector, or
 * without one, if it carries the X and Y axes (a moving gantry rather than a moving bed).
 */
function zUp(kinematics: Kinematics, manifest: MachineManifest, axes: GantryJoints): 1 | -1 {
  const { z } = axes;
  const carriesNozzle = manifest.endEffector
    ? kinematics.moves(z, kinematics.bodyIndex(manifest.endEffector.body))
    : kinematics.moves(z, kinematics.joints[axes.x].body);
  return (kinematics.joints[z].axis.y >= 0) === carriesNozzle ? 1 : -1;
}

/** The printer's demo: a sliced Benchy printed layer by layer (see printJob.ts), the plastic building up on the bed. */
export function printerMotion({ kinematics, manifest, machine, stage, targets, state }: MotionContext): Motion {
  const axes = gantryJoints(kinematics);
  const [ax, ay, az] = [axes.x, axes.y, axes.z].map((i) => kinematics.joints[i].axis);
  let sliced: Sliced | null = null;
  fetch(`${import.meta.env.BASE_URL}printer/benchy.json`)
    .then((response) => response.json())
    .then((data: Sliced) => (sliced = data))
    .catch((error) => console.error('Could not load the print', error));

  let job: PrintJob | null = null;
  let deposit: InstancedMesh | null = null;
  /** The body carrying the bed, which the print sits on. */
  let bed = -1;
  /** Start the print over from where the axes are, at the next play (after a jog or reset). */
  let restart = false;
  const at: Pose = [0, 0, 0];

  /**
   * Once the slices are in: where the nozzle and bed are at home, from the model, so the print
   * goes in the bed's middle with its first layer on the bed; and the plastic, a bead per line,
   * placed on the bed and shown as far as the print has got.
   */
  function prepare(q: number[]) {
    if (!sliced || job) return;
    if (zUp(kinematics, manifest, axes) !== 1 || kinematics.moves(axes.z, kinematics.joints[axes.x].body)) {
      console.warn('The print demo expects Z to carry the bed');
      return;
    }
    const nozzleBox = machine.partBounds(/^Nozzle$/, new Box3());
    const bedBox = machine.partBounds(/^Bed Sheet$/, new Box3());
    if (nozzleBox.isEmpty() || bedBox.isEmpty()) return;
    // At home: the nozzle's tip, and the bed's top surface and middle.
    const tip = nozzleBox.getCenter(new Vector3()).setY(nozzleBox.min.y).addScaledVector(ax, -q[axes.x]).addScaledVector(ay, -q[axes.y]);
    const bedTop = bedBox.max.y - q[axes.z] * az.y;
    const bedMiddle = bedBox.getCenter(new Vector3());
    // The model's x along the X axis and its y along Y, the nozzle over the bed's middle.
    const offset = bedMiddle.clone().sub(tip).setY(0);
    const place = {
      x: offset.dot(ax),
      y: offset.dot(ay),
      z: (height: number) => (tip.y - bedTop - height) / az.y,
    };
    job = new PrintJob(sliced, place, SPEEDS);
    job.restart([q[axes.x], q[axes.y], q[axes.z]]);

    // A bead per line, in the bed's frame at home.
    bed = kinematics.joints[axes.z].body;
    const { layer, width } = sliced;
    const material = new MeshStandardMaterial({ color: FILAMENT, roughness: 0.5, metalness: 0 });
    deposit = new InstancedMesh(new BoxGeometry(1, 1, 1), material, job.beads.length);
    deposit.castShadow = deposit.receiveShadow = true;
    deposit.matrixAutoUpdate = false;
    deposit.frustumCulled = false;
    const point = (x: number, y: number) => tip.clone().addScaledVector(ax, place.x + x).addScaledVector(ay, place.y + y);
    const matrix = new Matrix4();
    const rotation = new Matrix4();
    job.beads.forEach((bead, i) => {
      const [a, b] = [point(...bead.from), point(...bead.to)];
      const length = a.distanceTo(b);
      rotation.makeRotationY(-Math.atan2(b.z - a.z, b.x - a.x));
      matrix.makeScale(length + 0.6 * width, layer, width).premultiply(rotation);
      matrix.setPosition((a.x + b.x) / 2, bedTop + (bead.layer + 0.5) * layer, (a.z + b.z) / 2);
      deposit!.setMatrixAt(i, matrix);
    });
    deposit.count = 0;
    stage.scene.add(deposit);
  }

  return {
    smoothTime: 0.09,
    hint: 'Play prints a Benchy, sliced into layers. Drag a joint to jog an axis.',
    play(dt) {
      if (!job || !deposit) return;
      if (restart) {
        job.restart([targets[axes.x], targets[axes.y], targets[axes.z]]);
        restart = false;
      }
      deposit.count = job.advance(dt, at);
      targets[axes.x] = at[0];
      targets[axes.y] = at[1];
      targets[axes.z] = at[2];
    },
    // While printing, the joints follow the print's own timing exactly, so the plastic is laid where the nozzle is.
    direct: () => state.playing && !!job,
    posed(q, bodies) {
      prepare(q);
      if (deposit) deposit.matrix.copy(bodies[bed]);
    },
    jogged: () => (restart = true),
    reset() {
      restart = true;
      if (deposit) deposit.count = 0;
    },
  };
}

/** Speeds, mm/s, and accelerations, mm/s²: twice a brisk print's. */
const SPEEDS: PrintSpeeds = {
  print: { speed: 180, accel: 3000, lateral: 3000, window: 1 },
  travel: { speed: 440, accel: 5000, lateral: 5000, window: 4 },
  z: { speed: 50, accel: 800, lateral: 800, window: 0.2 },
};
/** The plastic: orange PLA. */
const FILAMENT = new Color(0.95, 0.38, 0.08);
