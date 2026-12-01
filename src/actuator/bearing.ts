import {
  BoxGeometry,
  type BufferGeometry,
  Group,
  InstancedMesh,
  LatheGeometry,
  Matrix4,
  Mesh,
  type Material,
  SphereGeometry,
  Vector2,
} from 'three';

// Deep-groove ball bearings, built procedurally from lathe profiles so they can be cut and
// animated like the rest of the actuator. Sizes in mm.

export interface BearingSpec {
  bore: number;
  outside: number;
  width: number;
  ballDiameter: number;
  balls: number;
  pitchDiameter: number;
  chamfer: number;
  /** ZZ bearings have a pressed steel shield on each face. */
  shielded: boolean;
  segments: number;
}

export const BEARINGS = {
  /** Output bearing: 60 × 78 × 10. */
  '61812': {
    bore: 60, outside: 78, width: 10, ballDiameter: 5.556, balls: 24, pitchDiameter: 69,
    chamfer: 0.4, shielded: false, segments: 160,
  },
  /** Planet and sun bearings: 5 × 10 × 4, shielded. */
  MR105ZZ: {
    bore: 5, outside: 10, width: 4, ballDiameter: 1.5875, balls: 8, pitchDiameter: 7.5,
    chamfer: 0.15, shielded: true, segments: 48,
  },
} satisfies Record<string, BearingSpec>;

export type BearingType = keyof typeof BEARINGS;

/** Closed (r, y) outline of a race: flat bore/outside, chamfered corners and a ball groove. */
function raceProfile(spec: BearingSpec, inner: number, outer: number, grooveOnOuterFace: boolean): Vector2[] {
  const half = spec.width / 2;
  const groove = (spec.ballDiameter / 2) * 1.04;
  const grooveCentre = spec.pitchDiameter / 2;
  const faceR = grooveOnOuterFace ? outer : inner;
  const grooveDepth = Math.abs(faceR - grooveCentre);
  const reach = Math.sqrt(Math.max(groove * groove - grooveDepth * grooveDepth, 0));
  const arc: Vector2[] = [];
  const steps = 24;
  const start = Math.asin(reach / groove);
  for (let i = 0; i <= steps; i++) {
    const a = -start + (2 * start * i) / steps;
    // The groove is cut into the race, so it bulges away from the face towards the race body.
    const r = grooveOnOuterFace ? grooveCentre - groove * Math.cos(a) : grooveCentre + groove * Math.cos(a);
    arc.push(new Vector2(r, groove * Math.sin(a)));
  }
  const c = spec.chamfer;
  const pts = [new Vector2(inner + c, -half), new Vector2(outer - c, -half), new Vector2(outer, -half + c)];
  if (grooveOnOuterFace) pts.push(new Vector2(outer, -reach), ...arc, new Vector2(outer, reach));
  pts.push(new Vector2(outer, half - c), new Vector2(outer - c, half));
  pts.push(new Vector2(inner + c, half), new Vector2(inner, half - c));
  if (!grooveOnOuterFace) pts.push(new Vector2(inner, reach), ...arc.reverse(), new Vector2(inner, -reach));
  pts.push(new Vector2(inner, -half + c), new Vector2(inner + c, -half));
  return pts;
}

const rectProfile = (r0: number, r1: number, y0: number, y1: number) => [
  new Vector2(r0, y0),
  new Vector2(r1, y0),
  new Vector2(r1, y1),
  new Vector2(r0, y1),
  new Vector2(r0, y0),
];

interface BearingGeometry {
  innerRace: BufferGeometry;
  outerRace: BufferGeometry;
  ball: BufferGeometry;
  cageRing: BufferGeometry[];
  bridge: BufferGeometry;
  shields: BufferGeometry[];
  ballMatrices: Matrix4[];
  bridgeMatrices: Matrix4[];
}

const geometryCache = new Map<BearingSpec, BearingGeometry>();

/** Geometry is shared by every bearing of the same size. */
function bearingGeometry(spec: BearingSpec): BearingGeometry {
  const cached = geometryCache.get(spec);
  if (cached) return cached;
  const pitch = spec.pitchDiameter / 2;
  const ball = spec.ballDiameter / 2;
  const innerFace = pitch - ball * 0.55;
  const outerFace = pitch + ball * 0.55;
  const pocket = (2 * Math.PI) / spec.balls;
  const half = spec.width / 2;

  // Two-piece cage: a thin ring on each side plus a bridge between every pair of balls.
  const ringHalf = ball * 0.4;
  const ringThickness = ball * 0.11;
  const sideY = ball * 1.055;
  const bridgeLength = pitch * pocket - 2 * ball - ball * 0.18;

  const lathe = (pts: Vector2[]) => new LatheGeometry(pts, spec.segments);
  const shieldAt = (sign: number) =>
    lathe(rectProfile(innerFace + 0.1, outerFace, sign * (half - 0.45), sign * (half - 0.15)));
  const geometry: BearingGeometry = {
    innerRace: lathe(raceProfile(spec, spec.bore / 2, innerFace, true)),
    outerRace: lathe(raceProfile(spec, outerFace, spec.outside / 2, false)),
    ball: new SphereGeometry(ball, Math.max(12, spec.segments / 5), Math.max(8, spec.segments / 8)),
    cageRing: [sideY, -sideY].map((y) =>
      lathe(rectProfile(pitch - ringHalf, pitch + ringHalf, y - ringThickness, y + ringThickness)),
    ),
    bridge: new BoxGeometry(ball * 0.8, 2 * sideY, bridgeLength),
    shields: spec.shielded ? [shieldAt(-1), shieldAt(1)] : [],
    ballMatrices: [],
    bridgeMatrices: [],
  };
  for (let i = 0; i < spec.balls; i++) {
    const a = i * pocket;
    geometry.ballMatrices.push(new Matrix4().makeTranslation(pitch * Math.cos(a), 0, pitch * Math.sin(a)));
    const b = (i + 0.5) * pocket;
    geometry.bridgeMatrices.push(new Matrix4().makeRotationY(-b).setPosition(pitch * Math.cos(b), 0, pitch * Math.sin(b)));
  }
  geometryCache.set(spec, geometry);
  return geometry;
}

export interface Bearing {
  /** Turns with the shaft or pin. */
  inner: Group;
  /** Turns with the housing or gear it is pressed into (shields included). */
  outer: Group;
  /** Balls and cage, turning at cage speed. */
  cage: Group;
  meshes: Mesh[];
}

/** Materials for each piece, so every piece can hatch its own way in a section. */
export interface BearingMaterials {
  inner: Material;
  outer: Material;
  balls: Material;
  cage: Material;
}

/** One bearing centred on the origin, its axis along +Y. */
export function createBearing(spec: BearingSpec, materials: BearingMaterials): Bearing {
  const g = bearingGeometry(spec);
  const instanced = (geometry: BufferGeometry, material: Material, matrices: Matrix4[]) => {
    const mesh = new InstancedMesh(geometry, material, matrices.length);
    matrices.forEach((m, i) => mesh.setMatrixAt(i, m));
    mesh.computeBoundingSphere();
    return mesh;
  };
  const innerRace = new Mesh(g.innerRace, materials.inner);
  const outerParts = [new Mesh(g.outerRace, materials.outer), ...g.shields.map((s) => new Mesh(s, materials.outer))];
  const cageParts = [
    instanced(g.ball, materials.balls, g.ballMatrices),
    instanced(g.bridge, materials.cage, g.bridgeMatrices),
    ...g.cageRing.map((r) => new Mesh(r, materials.cage)),
  ];
  const inner = new Group().add(innerRace);
  const outer = new Group().add(...outerParts);
  const cage = new Group().add(...cageParts);
  return { inner, outer, cage, meshes: [innerRace, ...outerParts, ...cageParts] };
}
