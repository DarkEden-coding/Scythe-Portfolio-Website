import { Box3, type BufferGeometry, Color, Group, Matrix4, Mesh, type Object3D, type Plane, PropertyBinding, Vector3 } from 'three';
import type { GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { HATCH_STEP, createCadMaterials, type CadMaterials, type SurfaceFinish } from '../actuator/cadMaterial.ts';
import { staggerAway, stepAway, whole, type Away } from '../actuator/dissolve.ts';
import { STEEL, STEEL_COLOUR } from '../actuator/finishes.ts';
import { dressPart, localBounds, readPartColour } from '../actuator/partMesh.ts';
import type { Section } from '../actuator/section.ts';
import { jointMotion, type Kinematics } from './kinematics.ts';
import { lookFor, type LookRule } from './looks.ts';
import { Loop } from './loops.ts';
import type { MachineManifest } from './manifest.ts';

/** Belts: black rubber. Chains: oiled steel, a little darker than bare. */
const RUBBER: SurfaceFinish = { roughness: 0.75, metalness: 0 };
const RUBBER_COLOUR = new Color(0.018, 0.018, 0.02);
const CHAIN_COLOUR = new Color(0.4, 0.41, 0.43);

interface Part {
  name: string;
  /** Index of its body (see Kinematics), -1 for a part fixed to the world. */
  body: number;
  /**
   * A belt running between bodies that explode apart: it can't follow them all, so it dissolves
   * away as they part.
   */
  fadesOnExplode?: boolean;
  /** Its group's id, '' for none (always shown). */
  group: string;
  explode: Vector3;
  /** How it turns on its body as joints move (see PartDef.turns): each axis, and its rates by joint. */
  turns: { axis: { type: 'revolute'; origin: Vector3; axis: Vector3 }; rates: [number, number][] }[];
  object: Object3D;
  meshes: Mesh[];
  caps: Mesh[];
  away: Away;
  glow: { value: number }[];
  dissolve: { value: number }[];
}

/** Explode by which a belt between bodies has dissolved away (see Part.fadesOnExplode). */
const EXPLODE_FADE = 0.15;
/** How much picked parts light up (see Machine.pick). */
const PICKED_GLOW = 0.45;

const box = new Box3();
const offset = new Matrix4();
const turn = new Matrix4();
const spin = new Matrix4();

/**
 * Every part of a machine, as parts.glb and machine.json describe it, posed each frame from its
 * bodies' transforms (see Kinematics) and the explode amount.
 */
export class Machine {
  readonly root = new Group();
  private readonly parts: Part[] = [];
  private readonly hidden = new Set<string>();
  /** Pieces that spin on their own (see Piece.spin), as a fan's rotor. */
  private readonly spinners: { mesh: Mesh; placement: Matrix4; origin: Vector3; axis: Vector3; speed: number; angle: number }[] = [];
  /** The group lit up (see setHighlight), and the parts picked out (see pick). */
  private lit: string | null = null;
  private picked = new Set<Part>();
  private readonly loops: Loop[] = [];
  private materialCount = 0;
  private readonly section: Section;
  private readonly scale: number;

  /**
   * `scale`: the machine's size relative to the actuator's, which the cut faces' hatching and the
   * dissolve's noise follow, so they look the same on screen.
   */
  constructor(gltf: GLTF, manifest: MachineManifest, kinematics: Kinematics, section: Section, scale: number, looks: LookRule[]) {
    this.section = section;
    this.scale = scale;
    const toolPoint = manifest.endEffector && new Vector3(...manifest.endEffector.point);
    // GLTFLoader tidies node names (spaces to underscores, and so on); match either form.
    const defs = new Map(Object.entries(manifest.parts).flatMap(([name, def]) => [[name, { name, def }], [PropertyBinding.sanitizeNodeName(name), { name, def }]]));
    // Meshopt-quantised meshes keep their dequantisation scale and offset on the node transform.
    gltf.scene.updateMatrixWorld(true);
    const unknown: string[] = [];
    const cadColours = new Map<BufferGeometry, Color>();
    const nodes: Object3D[] = [];
    gltf.scene.traverse((node) => {
      const named = defs.get(node.userData.name ?? node.name) ?? defs.get(node.name);
      // A part is the first node down the tree with its name: one mesh, or a group of primitives.
      if (named && !nodes.some((n) => isAncestor(n, node))) nodes.push(node);
      else if (node instanceof Mesh && !nodes.some((n) => isAncestor(n, node))) {
        nodes.push(node);
        unknown.push(node.userData.name ?? node.name);
      }
    });
    if (unknown.length) console.warn(`machine.json doesn't list ${unknown.length} parts; they stay put:`, unknown);

    for (const node of nodes) {
      const named = defs.get(node.userData.name ?? node.name) ?? defs.get(node.name);
      const meshes: Mesh[] = [];
      node.traverse((o) => {
        if (o instanceof Mesh) meshes.push(o);
      });
      const part: Part = {
        name: named?.name ?? node.name,
        body: named ? kinematics.bodyIndex(named.def.body) : -1,
        group: named?.def.group ?? '',
        explode: new Vector3(...(named?.def.explode ?? [0, 0, 0])),
        turns: (named?.def.turns ?? []).map((t) => ({
          axis: { type: 'revolute', origin: new Vector3(...t.origin), axis: new Vector3(...t.axis).normalize() },
          rates: kinematics.rates(t.by),
        })),
        object: new Group(),
        meshes: [],
        caps: [],
        away: whole(),
        glow: [],
        dissolve: [],
      };
      for (const source of meshes) {
        // Copies of a part share geometry, so its colour is read once, before the first copy drops it.
        const colour = cadColours.get(source.geometry) ?? readPartColour(source);
        cadColours.set(source.geometry, colour);
        const look = lookFor(looks, part.name, colour);
        const pieces = typeof look === 'function' ? look(source.geometry, { placement: source.matrixWorld, toolPoint }) : [{ geometry: source.geometry, look }];
        for (const piece of pieces) {
          // The CAD's colours are sRGB; the shaders want linear.
          if (piece.look.vertexColours) linearColours(piece.geometry);
          else piece.geometry.deleteAttribute('color');
          const materials = this.materials(colour, piece.look);
          const mesh = new Mesh(piece.geometry, materials.surface);
          // Placed as in the GLB, dequantisation included; its part's matrix then moves it.
          mesh.matrixAutoUpdate = false;
          mesh.matrix.copy(source.matrixWorld);
          this.addMesh(part, mesh, materials, source.matrixWorld);
          if (piece.spin) this.spinners.push({ mesh, placement: source.matrixWorld.clone(), ...piece.spin, angle: 0 });
        }
      }
      this.addPart(part);
    }

    // Belts and chains aren't in the CAD: they're drawn from their paths, in the world's frame.
    for (const def of manifest.loops ?? []) {
      const part: Part = {
        name: `${def.kind} ${this.loops.length + 1}`,
        body: -1,
        group: def.group,
        explode: new Vector3(...(def.explode ?? [0, 0, 0])),
        turns: [],
        fadesOnExplode: new Set(def.path.map((stop) => stop.body)).size > 1,
        object: new Group(),
        meshes: [],
        caps: [],
        away: whole(),
        glow: [],
        dissolve: [],
      };
      const belt = def.kind === 'belt';
      const materials: CadMaterials[] = [];
      const loop = new Loop(def, kinematics, (i) => {
        // Belts black rubber; a chain's rollers oiled steel, its pins and plates bare; a spring's band bare steel.
        materials[i] = this.materials(belt ? RUBBER_COLOUR : i === 0 && def.kind === 'chain' ? CHAIN_COLOUR : STEEL_COLOUR, belt ? RUBBER : STEEL);
        return materials[i].surface;
      });
      loop.meshes.forEach((mesh, i) => this.addMesh(part, mesh, materials[i], new Matrix4()));
      this.loops.push(loop);
      this.addPart(part);
    }
  }

  /** A part's surface, depth and cut-face materials, hatched and dissolving at the same size on screen whatever the machine's size. */
  private materials(colour: Color, finish: SurfaceFinish): CadMaterials {
    const hatch = Math.PI / 4 + this.materialCount++ * HATCH_STEP;
    const materials = createCadMaterials(colour, finish, this.section, hatch);
    materials.uniforms.uHatch.value = materials.uniforms.uHatch.value.map((v) => v / this.scale);
    materials.uniforms.uDissolveScale.value /= this.scale;
    return materials;
  }

  private addMesh(part: Part, mesh: Mesh, materials: CadMaterials, placement: Matrix4): void {
    part.caps.push(dressPart(mesh, materials, placement));
    part.glow.push(materials.uniforms.uHighlight);
    part.dissolve.push(materials.uniforms.uDissolve);
    part.meshes.push(mesh);
    part.object.add(mesh);
  }

  private addPart(part: Part): void {
    part.object.matrixAutoUpdate = false;
    this.parts.push(part);
    this.root.add(part.object);
  }

  /**
   * Pose every part: its body's transform (`bodies`, see Kinematics.pose) and its own turns for
   * joint values `q`, then its explode (0..1); and redraw the belts and chains.
   */
  update(bodies: Matrix4[], explode: number, q: ArrayLike<number>): void {
    for (const loop of this.loops) loop.update(bodies, q);
    for (const part of this.parts) {
      part.object.visible = !this.hidden.has(part.group) || part.away.value < 1;
      if (part.fadesOnExplode) {
        const away = Math.max(part.away.value, Math.min(1, explode / EXPLODE_FADE));
        for (const u of part.dissolve) u.value = away;
        part.object.visible &&= away < 1;
      }
      offset.makeTranslation(part.explode.x * explode, part.explode.y * explode, part.explode.z * explode);
      if (part.body >= 0) offset.multiply(bodies[part.body]);
      for (const { axis, rates } of part.turns) {
        offset.multiply(jointMotion(axis, rates.reduce((sum, [joint, rate]) => sum + rate * q[joint], 0), turn));
      }
      part.object.matrix.copy(offset);
    }
    this.root.updateMatrixWorld();
  }

  /** Cut faces only on parts the section planes pass through (see Actuator.showCutFaces). */
  showCutFaces(planes: Plane[]): void {
    if (planes.length === 0) return;
    for (const part of this.parts) {
      if (!part.object.visible) continue;
      part.meshes.forEach((mesh, i) => {
        box.copy(localBounds(mesh)).applyMatrix4(mesh.matrixWorld);
        part.caps[i].visible = planes.some((plane) => plane.intersectsBox(box));
      });
    }
  }

  /** World bounds of the parts on show (`drawn`: and those still dissolving away), as posed. */
  bounds(out: Box3, drawn = false): Box3 {
    out.makeEmpty();
    for (const part of this.parts) {
      if (part.object.visible && (drawn || !this.hidden.has(part.group))) partBounds(part, out);
    }
    return out;
  }

  /** Show or hide a group: its parts dissolve away, the highest first, or back in, the lowest first. */
  setGroupVisible(group: string, visible: boolean): void {
    if (visible === !this.hidden.has(group)) return;
    if (visible) this.hidden.delete(group);
    else this.hidden.add(group);
    const members = this.parts.filter((p) => p.group === group);
    const heights = members.map((p) => partBounds(p, new Box3()).getCenter(new Vector3()).y);
    staggerAway(members.map((p) => p.away), heights, visible);
  }

  /** Spin the pieces that spin, and dissolve parts away or back in as their groups are hidden or shown. Call every frame. */
  animate(dt: number): void {
    for (const spinner of this.spinners) {
      spinner.angle = (spinner.angle + 2 * Math.PI * spinner.speed * dt) % (2 * Math.PI);
      spin.makeRotationAxis(spinner.axis, spinner.angle);
      spin.setPosition(spinner.origin.clone().sub(spinner.origin.clone().applyMatrix4(spin)));
      spinner.mesh.matrix.multiplyMatrices(spin, spinner.placement);
    }
    for (const { group, away, dissolve } of this.parts) {
      if (!stepAway(away, this.hidden.has(group), dt)) continue;
      for (const u of dissolve) u.value = away.value;
    }
  }

  /** Light up a group's parts by `amount` (0..1), and the picked parts (see pick) a little; the rest not at all. */
  setHighlight(group: string | null, amount: number): void {
    this.lit = group;
    for (const part of this.parts) {
      for (const u of part.glow) u.value = part.group === group ? amount : this.picked.has(part) ? PICKED_GLOW : 0;
    }
  }

  /** World bounds, as posed, of the first part whose name matches; empty if none does. */
  partBounds(pattern: RegExp, out: Box3): Box3 {
    out.makeEmpty();
    const part = this.parts.find((p) => pattern.test(p.name));
    return part ? partBounds(part, out) : out;
  }

  /** Light up the parts whose names match a little, until something else is picked (null: nothing). */
  pick(pattern: RegExp | null): void {
    this.picked = new Set(pattern ? this.parts.filter((p) => pattern.test(p.name)) : []);
    this.setHighlight(this.lit, 1);
  }

  /**
   * The first part whose name matches and turns with the joints: how it turns (its first turn's
   * rates, radians per unit of each joint's travel), and where it is now, as posed.
   */
  turning(pattern: RegExp): { rates: [number, number][]; centre(out: Vector3): Vector3 } | null {
    const part = this.parts.find((p) => p.turns.length > 0 && pattern.test(p.name));
    if (!part) return null;
    return { rates: part.turns[0].rates, centre: (out) => partBounds(part, new Box3()).getCenter(out) };
  }
}

/** Adds a part's world bounds, as posed, to `out`. */
function partBounds(part: Part, out: Box3): Box3 {
  for (const mesh of part.meshes) out.union(box.copy(localBounds(mesh)).applyMatrix4(mesh.matrixWorld));
  return out;
}

/** Vertex colour attributes already made linear. */
const linear = new WeakSet<object>();

/** A mesh's vertex colours, from sRGB to linear, once. */
function linearColours(geometry: BufferGeometry): void {
  const colours = geometry.getAttribute('color');
  if (!colours || linear.has(colours)) return;
  const c = new Color();
  for (let i = 0; i < colours.count; i++) {
    c.setRGB(colours.getX(i), colours.getY(i), colours.getZ(i)).convertSRGBToLinear();
    colours.setXYZ(i, c.r, c.g, c.b);
  }
  colours.needsUpdate = true;
  linear.add(colours);
}

function isAncestor(ancestor: Object3D, node: Object3D): boolean {
  for (let n = node.parent; n; n = n.parent) if (n === ancestor) return true;
  return false;
}
