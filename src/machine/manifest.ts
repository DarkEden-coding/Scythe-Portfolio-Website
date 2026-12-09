// machine.json, next to a machine's parts.glb: its bodies and joints, part groups and facts.
// Positions are in mm, in the GLB's frame (Y up, floor at y = 0) at the home pose.

export type Vec3 = [number, number, number];

export interface JointDef {
  type: 'revolute' | 'prismatic';
  /** A point on the joint's axis, and its direction, at the home pose. */
  origin: Vec3;
  axis: Vec3;
  /** Travel from home (0): radians for revolute joints, mm for prismatic ones. */
  min: number;
  max: number;
  label: string;
}

export interface BodyDef {
  id: string;
  parent: string | null;
  /** How the body moves relative to its parent; null for one fixed to it. */
  joint: JointDef | null;
}

export interface PartDef {
  body: string;
  group: string;
  /** Where the part moves at full explode, mm. */
  explode: Vec3;
  /**
   * How the part turns on its body as joints move: gears, pulleys, sprockets, rotors. Each turn is
   * a rotation about an axis (`origin`, `axis`, in the GLB's frame at home, right-handed) by
   * Σ by[body] × that body's joint value (radians or mm). They compose in order, the first
   * outermost: the part is placed by its body's pose × turns[0] × turns[1] × … . So a planet gear
   * lists its orbit round the sun first, then its spin about its own axis at home.
   */
  turns?: Turn[];
}

export interface Turn {
  origin: Vec3;
  axis: Vec3;
  /** Radians of turn per unit of each joint's travel, by the joint's body id. */
  by: Record<string, number>;
}

/**
 * A belt or chain, drawn from its path rather than the CAD: straight runs tangent to each pulley or
 * sprocket in turn, wrapped round them, recomputed every frame as the bodies they ride on move.
 *
 * The loop lies in one plane: through path[0]'s centre, normal to `normal` (on path[0]'s body);
 * centres off it are projected onto it. The path runs in order; each stop's `wrap` says which way
 * the loop goes round it: 1 anticlockwise about `normal` (right-handed, i.e. anticlockwise as seen
 * with the normal pointing at you; its centre is then on the left of the direction of travel), -1
 * clockwise. "Left of travel" is normal × direction. A belt's teeth face the left of travel, so order the path
 * with its toothed pulleys wrapped anticlockwise (and smooth idlers on the belt's back clockwise).
 */
export interface LoopDef {
  /** A toothed belt, a roller chain, or a plain steel band (a constant-force spring's). */
  kind: 'belt' | 'chain' | 'band';
  group: string;
  /** Explode offset, mm, as a part's. */
  explode?: Vec3;
  /** Whether the loop is endless; if not, its first and last stops are where its ends are clamped (radius 0). */
  closed: boolean;
  normal: Vec3;
  path: LoopStop[];
  /** Belt width or chain's inner width, mm. */
  width: number;
  /** Tooth or link pitch, mm (2 for GT2, 6.35 for #25 chain); for a band, how often it's sampled. */
  pitch: number;
  /**
   * An endless loop: how far it runs along its path, mm per unit of each joint's travel, by the
   * joint's body id. (An open one's teeth stay put relative to its clamped ends.)
   */
  by?: Record<string, number>;
}

export interface LoopStop {
  body: string;
  /** In the GLB's frame at home. */
  centre: Vec3;
  /** Pitch radius, mm: where the belt's pitch line or the chain's pins run round it; 0 for a clamp. */
  radius: number;
  wrap: 1 | -1;
}

export interface MachineManifest {
  units: 'mm';
  groups: { id: string; label: string }[];
  bodies: BodyDef[];
  /** By GLB node name. */
  parts: Record<string, PartDef>;
  facts: Record<string, string | number>;
  /** Belts and chains (see LoopDef). */
  loops?: LoopDef[];
  /** The tool point (in the GLB's frame at home), on `body`. */
  endEffector?: { body: string; point: Vec3 };
}

export async function loadManifest(url: string): Promise<MachineManifest> {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`${url}: ${response.status}`);
  return (await response.json()) as MachineManifest;
}
