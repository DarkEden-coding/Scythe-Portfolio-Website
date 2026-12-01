import { Box3, type BufferGeometry, Color, Group, InstancedMesh, type Material, Matrix4, Mesh, MeshStandardMaterial, Object3D, type Plane, Vector3 } from 'three';
import type { GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js';
import {
  BEARING_MOUNTS,
  FASTENERS,
  HIGHEST,
  LOWEST,
  bodyAngle,
  bodyRotation,
  partDef,
  type BearingMount,
  type Placement,
  type Subsystem,
} from './assembly.ts';
import { BEARINGS, createBearing, type BearingSpec } from './bearing.ts';
import { CAP_LAYER, createCadMaterials, partIdOf, setDepthOrder, type CadMaterials, type SurfaceFinish } from './cadMaterial.ts';
import { insertGeometry, screwGeometry } from './fasteners.ts';
import { cageTurn, type TrainAngles } from './kinematics.ts';
import type { Section } from './section.ts';
import type { ExplodeMotion } from './explodeMotion.ts';
import { MAX_STAGES, STAGE_EXPLODE, arrival, stackOffset } from './stacking.ts';

/**
 * Hidden parts dissolve away and shown ones dissolve back in (see cadMaterial.ts), where they
 * stand, so nothing passes through anything else. Each takes `AWAY_TIME` seconds, easing in and
 * out on a fixed curve rather than a spring, so it ends on time instead of lingering, and a group's
 * parts start up to `AWAY_STAGGER` apart.
 */
const AWAY_TIME = 0.6;
const AWAY_STAGGER = 0.45;

// Finishes and metal colours (linear) as in the Blender renders (blender/materials.py).
const PLA: SurfaceFinish = { roughness: 0.48, metalness: 0 };
const PLASTIC: SurfaceFinish = { roughness: 0.45, metalness: 0 };
const STEEL: SurfaceFinish = { roughness: 0.12, metalness: 1 };
const STEEL_COLOUR = new Color(0.62, 0.63, 0.65);
const BRASS: SurfaceFinish = { roughness: 0.28, metalness: 1 };
const BRASS_COLOUR = new Color(0.72, 0.5, 0.2);
const STAINLESS: SurfaceFinish = { roughness: 0.22, metalness: 1 };
const STAINLESS_COLOUR = new Color(0.56, 0.57, 0.58);
const INSERT_BRASS: SurfaceFinish = { roughness: 0.34, metalness: 1 };
const INSERT_COLOUR = new Color(0.78, 0.56, 0.24);
/** Turn between one part's hatch and the next: the golden angle keeps neighbours well apart. */
const HATCH_STEP = Math.PI * (Math.sqrt(5) - 1) / 2;
/** Dyed anodised aluminium under a thin clear coat. */
const ANODISED: SurfaceFinish = { roughness: 0.3, metalness: 1, clearcoat: 0.25, clearcoatRoughness: 0.1 };
/** Epoxy-coated stator core. */
const COATED: SurfaceFinish = { roughness: 0.5, metalness: 0, clearcoat: 0.6, clearcoatRoughness: 0.25 };
/** Finishes for bought-in parts whose look the colour alone doesn't carry. */
const FINISH: Record<string, SurfaceFinish> = {
  'Rotar (3)': ANODISED, // rotor bell
  'Stator (2)': ANODISED,
  // Enamelled copper windings: bare copper under a glossy varnish.
  'Stator (3)': { roughness: 0.28, metalness: 1, clearcoat: 0.15, clearcoatRoughness: 0.05, colour: new Color(0.93, 0.52, 0.32) },
  Stator: COATED,
  'Stator (1)': COATED,
  // Black epoxy-coated magnets.
  'Rotar (1)': { roughness: 0.3, metalness: 0, clearcoat: 0.5, clearcoatRoughness: 0.15, colour: new Color(0.02, 0.02, 0.022) },
  Rotar: { ...STEEL, colour: STEEL_COLOUR }, // motor bearings
  'Rotar (4)': { ...STEEL, colour: STEEL_COLOUR },
};

interface Placed {
  /** CAD part name, 'Bearing <type>' or 'M3 screw' / 'M3 insert'. */
  name: string;
  part: Placement;
  /** Gearbox stage (0-based) for per-stage parts, else 0. */
  stage: number;
  /** When this part slides in relative to the rest of its stage, 0..1. */
  order: number;
  /** Placement inside its body: the glTF node transform, or a bearing's seat. */
  placement: Matrix4;
  object: Object3D;
  /** Set on bearing cages, which turn at a speed set by both races. */
  cage?: { mount: BearingMount; spec: BearingSpec };
  /** How far the part reaches around the axis and along it, wherever it has turned to. */
  reach: Reach;
  /** Its current offset from its place: explode, stacking lift and slide. */
  offset: Vector3;
  /**
   * How far it has dissolved away (0 whole, 1 gone), as its group is hidden or shown: `time` runs
   * evenly from 0 to 1, `value` eases in and out with it, and `wait` holds it until its turn.
   */
  away: { time: number; value: number; wait: number };
  /** Middle of the part in its own (unposed) space. */
  centre: Vector3;
  /**
   * Angle about the axis that points on the part turn with (see `partPoint`): its own turn, but
   * none for the fast-spinning rotor and sun, which are round and look the same any way round,
   * and only the carrier's for planets.
   */
  turn: number;
  /** Its materials' highlight and dissolve amounts. */
  glow: { value: number }[];
  dissolve: { value: number }[];
}

/** Which parts a callout points at (see `find`). */
export interface PartTarget {
  names: string[];
  subsystem?: Subsystem;
  /** Gearbox stage (0-based), or 'last' for the top one present. */
  stage?: number | 'last';
}

interface Reach {
  radius: number;
  low: number;
  high: number;
  /** Bounds in the assembly, as placed. */
  box: Box3;
}

/** Every visible piece of the actuator, posed each frame from the gear angles and stage count. */
export class Actuator {
  readonly root = new Group();
  private readonly placed: Placed[] = [];
  private readonly hidden = new Set<Subsystem>();
  /** Every mesh with its cut-face twin. */
  private readonly cuts: { mesh: Mesh; cap: Mesh }[] = [];
  /** Each part's materials, by its surface material. */
  private readonly cadMaterials = new Map<Material, CadMaterials>();
  private materialCount = 0;
  private readonly tmp = new Matrix4();
  /** Which part (index into `placed`) each pick part number belongs to. */
  private readonly partOfId = new Map<number, number>();
  private shownStages = 1;
  private readonly scratch = new Vector3();
  private readonly box = new Box3();

  constructor(cad: GLTF, private readonly section: Section) {
    // Meshopt-quantised meshes keep their dequantisation scale and offset on the node transform.
    cad.scene.updateMatrixWorld(true);
    cad.scene.traverse((node) => {
      if (!(node instanceof Mesh)) return;
      // GLTFLoader turns spaces into underscores in `name`; the Onshape name is kept in userData.
      const name: string = node.userData.name ?? node.name;
      const def = partDef(name);
      const finish = def.printed ? PLA : (FINISH[name] ?? PLASTIC);
      const colour = readPartColour(node);
      node.geometry.deleteAttribute('color');
      let reach: Reach | undefined;
      for (let stage = 0; stage < (def.tier === 'stage' ? MAX_STAGES : 1); stage++) {
        reach = this.add(name, def, stage, node.matrixWorld, new Mesh(node.geometry, this.material(colour, finish)), reach);
      }
    });

    for (const mount of BEARING_MOUNTS) {
      const spec = BEARINGS[mount.type];
      const [x, z] = mount.pin ?? [0, 0];
      const seat = new Matrix4().makeTranslation(x, mount.y, z);
      let reaches: Reach[] = [];
      for (let stage = 0; stage < (mount.tier === 'stage' ? MAX_STAGES : 1); stage++) {
        const steel = () => this.material(STEEL_COLOUR, STEEL);
        // The big output bearing has a brass cage; the small ones are all steel.
        const cage = mount.type === '61812' ? this.material(BRASS_COLOUR, BRASS) : steel();
        const bearing = createBearing(spec, { inner: steel(), outer: steel(), balls: steel(), cage });
        const name = `Bearing ${mount.type}`;
        reaches = [
          this.add(name, { ...mount, body: mount.inner }, stage, seat, bearing.inner, reaches[0]),
          this.add(name, { ...mount, body: mount.outer }, stage, seat, bearing.outer, reaches[1]),
          this.add(name, { ...mount, body: mount.inner }, stage, seat, bearing.cage, reaches[2], { mount, spec }),
        ];
      }
    }

    for (const fastener of FASTENERS) {
      const [x, z] = fastener.at;
      const seat = new Matrix4().makeTranslation(x, fastener.y, z);
      if (fastener.up) seat.multiply(this.tmp.makeRotationX(Math.PI));
      let reach: Reach | undefined;
      for (let stage = 0; stage < (fastener.tier === 'stage' ? MAX_STAGES : 1); stage++) {
        const mesh =
          fastener.kind === 'screw'
            ? new Mesh(screwGeometry(fastener.length), this.material(STAINLESS_COLOUR, STAINLESS))
            : new Mesh(insertGeometry(fastener.length), this.material(INSERT_COLOUR, INSERT_BRASS));
        reach = this.add(`M3 ${fastener.kind}`, fastener, stage, seat, mesh, reach);
      }
    }
  }

  /**
   * A material for one part. Every part gets its own so it can hatch in its own direction in a
   * section; they all share one shader program, so this costs no extra compiling.
   */
  private material(colour: Color, finish: SurfaceFinish): MeshStandardMaterial {
    const hatch = Math.PI / 4 + this.materialCount++ * HATCH_STEP;
    const materials = createCadMaterials(colour, finish, this.section, hatch);
    this.cadMaterials.set(materials.surface, materials);
    return materials.surface;
  }

  /**
   * Adds a part and returns its reach. A stage's copy of a part reaches as far as the first stage's
   * did, so pass that in as `reach` rather than measuring every vertex again.
   */
  private add(
    name: string, part: Placement, stage: number, placement: Matrix4, object: Object3D,
    reach = axialReach(object, placement), cage?: Placed['cage'],
  ): Reach {
    object.matrixAutoUpdate = false;
    const meshes: Mesh[] = [];
    object.traverse((o) => {
      if (o instanceof Mesh) meshes.push(o);
    });
    const glow: Placed['glow'] = [];
    const dissolve: Placed['dissolve'] = [];
    for (const mesh of meshes) {
      mesh.castShadow = mesh.receiveShadow = true;
      const materials = this.cadMaterials.get(mesh.material as Material)!;
      glow.push(materials.uniforms.uHighlight);
      dissolve.push(materials.uniforms.uDissolve);
      this.partOfId.set(partIdOf(materials.surface), this.placed.length);
      mesh.customDepthMaterial = materials.depth;
      // The dissolve's noise runs in the mesh's own units; quantised meshes are scaled up to mm.
      materials.uniforms.uDissolveScale.value *= placement.getMaxScaleOnAxis() * mesh.matrix.getMaxScaleOnAxis();
      setDepthOrder(materials, Math.log2(Math.max(1, meshVolume(mesh.geometry) * Math.abs(placement.determinant()))));
      const cap = cutFace(mesh, materials.cap);
      mesh.add(cap);
      this.cuts.push({ mesh, cap });
    }
    // Stage parts slide in bottom-up, in the order they spread out when exploded.
    const order = Math.min(1, Math.max(0, (part.explode - 56) / 32));
    const centre = reach.box.getCenter(new Vector3()).applyMatrix4(this.tmp.copy(placement).invert());
    this.placed.push({
      name, part, stage, order, placement: placement.clone(), object, cage, reach,
      offset: new Vector3(), away: { time: 0, value: 0, wait: 0 }, centre, turn: 0, glow, dissolve,
    });
    this.root.add(object);
    return reach;
  }

  /**
   * Pose every part for the gear angles, explode amount (0..1, or each part's from `explode`'s
   * `values`, see `explodeDistances`) and animated stage count (see stacking.ts). Arriving stages
   * slide in along `slideDirection` (horizontal, unit length).
   */
  update(angles: TrainAngles, explode: number | ExplodeMotion, shownStages: number, slideDirection: Vector3): void {
    this.shownStages = shownStages;
    this.placed.forEach((placed, i) => {
      const { part, stage, order, placement, object, cage, offset, away } = placed;
      const present = part.tier !== 'stage' || arrival(stage, shownStages) > 0;
      // Hidden parts stay drawn until they have dissolved away.
      object.visible = present && (!this.hidden.has(part.subsystem) || away.value < 1);
      if (!object.visible) return;
      const stageAngles = angles.stages[stage];
      const amount = typeof explode === 'number' ? explode : explode.values[i];
      const { lift, slide } = stackOffset(part.tier, stage, order, shownStages, amount);
      offset.set(slideDirection.x * slide, part.explode * amount + lift, slideDirection.z * slide);
      object.matrix
        .makeTranslation(offset.x, offset.y, offset.z)
        .multiply(bodyRotation(part, stageAngles, angles, this.tmp))
        .multiply(placement);
      const { body } = part;
      placed.turn = body === 'rotor' || body === 'sun' ? 0 : body === 'planet' ? stageAngles.carrier : bodyAngle(body, stageAngles, angles);
      if (cage) {
        const outerRelative =
          bodyAngle(cage.mount.outer, stageAngles, angles) - bodyAngle(cage.mount.inner, stageAngles, angles);
        const turn = cageTurn(outerRelative, cage.spec.ballDiameter, cage.spec.pitchDiameter);
        object.matrix.multiply(this.tmp.makeRotationY(turn));
      }
    });
  }

  /** How far each part moves at full explode, stacking included, in `update`'s order. */
  explodeDistances(): number[] {
    return this.placed.map(({ part, stage }) => {
      const stack = part.tier === 'stage' ? stage : part.tier === 'top' ? MAX_STAGES - 1 : 0;
      return part.explode + STAGE_EXPLODE * stack;
    });
  }

  /**
   * Draw cut faces only for meshes the section planes pass through: the rest have none, and
   * skipping them saves running the cut-face shader over all their back faces. Call after
   * `update` with the section's world-space planes.
   */
  showCutFaces(planes: Plane[]): void {
    // Without planes Stage leaves the cut-face layer out.
    if (planes.length === 0) return;
    this.root.updateMatrixWorld();
    for (const { mesh, cap } of this.cuts) {
      if (!mesh.visible) continue;
      this.box.copy(localBounds(mesh)).applyMatrix4(mesh.matrixWorld);
      cap.visible = planes.some((plane) => plane.intersectsBox(this.box));
    }
  }

  /**
   * World bounds of everything currently shown (`settled`: but stages sliding in or out). Each
   * part counts as the cylinder it sweeps around the axis, so the bounds don't change as the gears
   * turn (the camera and shadows fit to them).
   */
  visibleBounds(out: Box3, settled = false): Box3 {
    return this.boundsOf(out, ({ object, part, stage }) =>
      // Parts flying out count as gone, and parts flying in as already landed.
      object.visible && !this.hidden.has(part.subsystem) &&
      // `settled`: leave out stages still sliding in or out.
      !(settled && part.tier === 'stage' && arrival(stage, this.shownStages) < 1));
  }

  /** World bounds of every part drawn this frame, parts still dissolving away included. */
  drawnBounds(out: Box3): Box3 {
    return this.boundsOf(out, ({ object }) => object.visible);
  }

  private boundsOf(out: Box3, counts: (placed: Placed) => boolean): Box3 {
    out.makeEmpty();
    for (const placed of this.placed) {
      if (!counts(placed)) continue;
      const { reach, offset } = placed;
      this.box.min.set(offset.x - reach.radius, offset.y + reach.low, offset.z - reach.radius);
      this.box.max.set(offset.x + reach.radius, offset.y + reach.high, offset.z + reach.radius);
      out.union(this.box);
    }
    this.root.updateMatrixWorld();
    return out.applyMatrix4(this.root.matrixWorld);
  }

  /** Lowest point of the assembly (the ODrive cover's base) for the given explode amount. */
  lowestPoint(explode: number | ExplodeMotion): number {
    const amount = this.amountOf('Odrive Cover', explode);
    return LOWEST.y + LOWEST.explode * amount;
  }

  /** Approximate top of the assembly, settled, for an explode amount and stage count. */
  highestPoint(explode: number | ExplodeMotion, stages: number): number {
    const amount = this.amountOf('End Cap', explode);
    return HIGHEST.y + HIGHEST.explode * amount + stackOffset('top', 0, 0, stages, amount).lift;
  }

  /** A part's explode amount. */
  private amountOf(name: string, explode: number | ExplodeMotion): number {
    if (typeof explode === 'number') return explode;
    return explode.values[this.placed.findIndex((p) => p.name === name)] ?? explode.mean;
  }

  /**
   * The parts on show that `target` names, as indices for `partPoint` and `highlight`; `settled`
   * leaves out stages still sliding in or out.
   */
  find(target: PartTarget, settled = false): number[] {
    const last = Math.max(0, Math.ceil(this.shownStages) - 1);
    const found: number[] = [];
    this.placed.forEach(({ name, part, stage, object }, i) => {
      if (!object.visible || this.hidden.has(part.subsystem) || !target.names.includes(name)) return;
      if (settled && part.tier === 'stage' && arrival(stage, this.shownStages) < 1) return;
      if (target.subsystem && part.subsystem !== target.subsystem) return;
      if (target.stage !== undefined && stage !== (target.stage === 'last' ? last : target.stage)) return;
      found.push(i);
    });
    return found;
  }

  /** The part a pick part number belongs to (see Stage.pick), or -1. */
  partIndex(id: number): number {
    return this.partOfId.get(id) ?? -1;
  }

  /**
   * Part `index`'s frame in the world for points on it (see CalloutAnchors): at its middle, in
   * the actuator's space turned with the part (see `Placed.turn`), so a point fixed in it stays
   * on the part as it moves and turns.
   */
  partFrame(index: number, out: Matrix4): Matrix4 {
    const { object, centre, turn } = this.placed[index];
    this.scratch.copy(centre).applyMatrix4(object.matrix);
    out.makeRotationY(turn).setPosition(this.scratch);
    return out.premultiply(this.root.matrixWorld);
  }

  /** Highlight each part by `amountOf(index, part)` (0 none, 1 full). */
  highlight(amountOf: (index: number, part: Placement) => number): void {
    this.placed.forEach(({ glow, part }, i) => {
      const amount = amountOf(i, part);
      for (const u of glow) u.value = amount;
    });
  }

  /**
   * Show or hide a group: its parts dissolve away one after another, the highest first, or back in,
   * the lowest first (see `animate`).
   */
  setSubsystemVisible(subsystem: Subsystem, visible: boolean): void {
    if (visible === !this.hidden.has(subsystem)) return;
    if (visible) this.hidden.delete(subsystem);
    else this.hidden.add(subsystem);
    const group = this.placed.filter((p) => p.part.subsystem === subsystem);
    this.root.updateMatrixWorld();
    const heights = group.map(({ object, centre }) => this.scratch.copy(centre).applyMatrix4(object.matrixWorld).y);
    const [low, high] = [Math.min(...heights), Math.max(...heights)];
    group.forEach(({ away }, i) => {
      const rise = (heights[i] - low) / Math.max(high - low, 1e-6);
      away.wait = AWAY_STAGGER * (visible ? rise : 1 - rise);
    });
  }

  /** Dissolve parts away or back in as their groups are hidden or shown. Call every frame. */
  animate(dt: number): void {
    for (const { part, away, dissolve } of this.placed) {
      const target = this.hidden.has(part.subsystem) ? 1 : 0;
      if (away.time === target) continue;
      away.wait -= dt;
      if (away.wait > 0) continue;
      const step = dt / AWAY_TIME;
      away.time = target ? Math.min(1, away.time + step) : Math.max(0, away.time - step);
      away.value = away.time * away.time * (3 - 2 * away.time);
      for (const u of dissolve) u.value = away.value;
    }
  }

  setHighlight(subsystem: Subsystem | null, amount: number): void {
    this.highlight((_, part) => (part.subsystem === subsystem ? amount : 0));
  }
}

function localBounds(mesh: Mesh): Box3 {
  if (mesh instanceof InstancedMesh) {
    if (!mesh.boundingBox) mesh.computeBoundingBox();
    return mesh.boundingBox!;
  }
  if (!mesh.geometry.boundingBox) mesh.geometry.computeBoundingBox();
  return mesh.geometry.boundingBox!;
}

/** How far a part's vertices reach from the axis and along it, at `placement`. */
function axialReach(object: Object3D, placement: Matrix4): Reach {
  const reach = { radius: 0, low: Infinity, high: -Infinity, box: new Box3() };
  const toPlace = new Matrix4();
  const instance = new Matrix4();
  const p = new Vector3();
  object.traverse((o) => {
    // Cut-face twins (on their own layer) repeat their mesh.
    if (!(o instanceof Mesh) || !o.layers.isEnabled(0)) return;
    toPlace.identity();
    for (let n: Object3D = o; n !== object; n = n.parent!) {
      if (n.matrixAutoUpdate) n.updateMatrix();
      toPlace.premultiply(n.matrix);
    }
    toPlace.premultiply(placement);
    const position = o.geometry.getAttribute('position');
    const copies = o instanceof InstancedMesh ? o.count : 1;
    for (let k = 0; k < copies; k++) {
      if (o instanceof InstancedMesh) o.getMatrixAt(k, instance).premultiply(toPlace);
      else instance.copy(toPlace);
      for (let i = 0; i < position.count; i++) {
        p.fromBufferAttribute(position, i).applyMatrix4(instance);
        reach.radius = Math.max(reach.radius, Math.hypot(p.x, p.z));
        reach.box.expandByPoint(p);
        reach.low = Math.min(reach.low, p.y);
        reach.high = Math.max(reach.high, p.y);
      }
    }
  });
  return reach;
}

/** A part's cut face: its back faces again, with the cap material, on the cap layer (see Stage). */
function cutFace(mesh: Mesh, material: Material): Mesh {
  let cap: Mesh;
  if (mesh instanceof InstancedMesh) {
    const instanced = new InstancedMesh(mesh.geometry, material, mesh.count);
    instanced.instanceMatrix = mesh.instanceMatrix;
    cap = instanced;
  } else {
    cap = new Mesh(mesh.geometry, material);
  }
  cap.receiveShadow = true;
  cap.layers.set(CAP_LAYER);
  return cap;
}

const volumes = new WeakMap<BufferGeometry, number>();

/** Volume enclosed by a closed mesh (in its own units), from the signed volumes of its triangles. */
function meshVolume(geometry: BufferGeometry): number {
  let volume = volumes.get(geometry);
  if (volume !== undefined) return volume;
  const position = geometry.getAttribute('position');
  const index = geometry.getIndex();
  const count = index ? index.count : position.count;
  const vertex = (i: number) => (index ? index.getX(i) : i);
  const a = new Vector3();
  const b = new Vector3();
  const c = new Vector3();
  volume = 0;
  for (let i = 0; i < count; i += 3) {
    a.fromBufferAttribute(position, vertex(i));
    b.fromBufferAttribute(position, vertex(i + 1));
    c.fromBufferAttribute(position, vertex(i + 2));
    volume += a.dot(b.cross(c)) / 6;
  }
  volume = Math.abs(volume);
  volumes.set(geometry, volume);
  return volume;
}

/** parts.glb carries each part's Onshape colour (sRGB) as a uniform vertex colour. */
function readPartColour(mesh: Mesh): Color {
  const c = mesh.geometry.getAttribute('color');
  if (!c) return (mesh.material as MeshStandardMaterial).color.clone();
  return new Color(c.getX(0), c.getY(0), c.getZ(0)).convertSRGBToLinear();
}
