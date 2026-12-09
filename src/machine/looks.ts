import { BufferAttribute, BufferGeometry, Color, LatheGeometry, Matrix4, Vector2, Vector3 } from 'three';
import type { SurfaceFinish } from '../actuator/cadMaterial.ts';
import { BRASS, BRASS_COLOUR, COATED, PLA, PLASTIC, STEEL, STEEL_COLOUR } from '../actuator/finishes.ts';

// What each part of a machine is made of. The CAD's colours are mostly the CAD program's default
// palette, and its names are often generic ('Part 12') or misleading ('Lead Screw Nut Flange' is
// printed), so each machine lists its parts' looks by name, and by CAD colour where one name
// covers parts of different materials. Printed parts keep their CAD colour (the print colours)
// unless a rule gives them one; anything no rule names is taken to be printed.

/** How a part (or a piece of one) is drawn: its finish, and a colour replacing the CAD's. */
export type Look = SurfaceFinish;

/** A part drawn as several pieces of different looks, cut from its geometry or made anew. */
export type Splitter = (geometry: BufferGeometry, context: SplitContext) => Piece[];

export interface Piece {
  geometry: BufferGeometry;
  look: Look;
  /** A piece that spins on its own, as a fan's rotor: about `axis` through `origin` (at home, mm), turns per second. */
  spin?: { origin: Vector3; axis: Vector3; speed: number };
}

export interface SplitContext {
  /** The part's placement: its node's matrix, from its geometry's space to the machine's at home (mm). */
  placement: Matrix4;
  /** The machine's tool point at home, if it has one. */
  toolPoint?: Vector3;
}

export interface LookRule {
  name: RegExp;
  /** Only parts of these CAD colours (sRGB hex), when one name covers several materials. */
  cad?: string[];
  look: Look | Splitter;
}

const srgb = (hex: string) => new Color(hex);

// Finishes.
const printed = (hex: string): Look => ({ ...PLA, colour: srgb(hex) });
const RED = '#ff0000';
const DARK = '#4d4d4d';
/** Bearing and fastener steel; chromed rods and rails a little brighter and smoother. */
const steel: Look = { ...STEEL, colour: STEEL_COLOUR };
// A little rougher than polished: a near mirror shows only the dark backdrop, and reads as black.
const chrome: Look = { roughness: 0.22, metalness: 1, colour: new Color(0.7, 0.71, 0.72) };
const blackOxide: Look = { roughness: 0.35, metalness: 1, colour: new Color(0.03, 0.03, 0.032) };
const aluminium: Look = { roughness: 0.3, metalness: 1, colour: new Color(0.6, 0.61, 0.63) };
/** Machined, a little rougher: plates and blocks. */
const milled: Look = { roughness: 0.42, metalness: 1, colour: new Color(0.55, 0.56, 0.58) };
const blackAnodised: Look = { roughness: 0.38, metalness: 0.9, clearcoat: 0.2, clearcoatRoughness: 0.2, colour: new Color(0.025, 0.025, 0.028) };
const greyAnodised: Look = { roughness: 0.35, metalness: 1, clearcoat: 0.2, clearcoatRoughness: 0.2, colour: new Color(0.16, 0.165, 0.17) };
const blackPlastic: Look = { ...PLASTIC, roughness: 0.55, colour: new Color(0.02, 0.02, 0.022) };
const board: Look = { ...PLASTIC, roughness: 0.4, vertexColours: true };
const brass: Look = { ...BRASS, colour: BRASS_COLOUR };

/**
 * A stepper motor, which the CAD gives as one solid: black end caps, the steel lamination stack
 * between them, and the bright shaft. The shaft axis is the one the body is square (or round)
 * across; the body is where it is widest along that axis.
 */
export const stepper: Splitter = (geometry, { placement }) => {
  const mm = placement.getMaxScaleOnAxis();
  const position = geometry.getAttribute('position');
  geometry.computeBoundingBox();
  const size = geometry.boundingBox!.getSize(new Vector3()).toArray();
  const min = geometry.boundingBox!.min.toArray();
  // The axis: the one whose cross-section is most nearly square.
  const axis = [0, 1, 2].reduce((best, i) => {
    const [j, k] = [(i + 1) % 3, (i + 2) % 3];
    const squareness = Math.abs(size[j] - size[k]) / Math.max(size[j], size[k]);
    const [bj, bk] = [(best + 1) % 3, (best + 2) % 3];
    return squareness < Math.abs(size[bj] - size[bk]) / Math.max(size[bj], size[bk]) ? i : best;
  }, 0);
  const [j, k] = [(axis + 1) % 3, (axis + 2) % 3];
  const at = (v: number, i: number) => position.getComponent(v, i);
  let centre = [min[j] + size[j] / 2, min[k] + size[k] / 2];
  const radial = (v: number) => Math.hypot(at(v, j) - centre[0], at(v, k) - centre[1]) * mm;
  // The body: along the axis where the part is wide; the shaft: what's left, near the axis.
  let [bodyMin, bodyMax] = [Infinity, -Infinity];
  for (let v = 0; v < position.count; v++) {
    if (radial(v) < 0.3 * Math.min(size[j], size[k]) * mm) continue;
    bodyMin = Math.min(bodyMin, at(v, axis));
    bodyMax = Math.max(bodyMax, at(v, axis));
  }
  const shaft: number[][] = [];
  for (let v = 0; v < position.count; v++) {
    const a = at(v, axis);
    if (a < bodyMin || a > bodyMax) shaft.push([at(v, j), at(v, k)]);
  }
  if (shaft.length) centre = [shaft.reduce((s, p) => s + p[0], 0) / shaft.length, shaft.reduce((s, p) => s + p[1], 0) / shaft.length];
  const cap = Math.min(0.25 * (bodyMax - bodyMin), 9 / mm);
  return splitTriangles(geometry, (centroid) => {
    const a = centroid[axis];
    const r = Math.hypot(centroid[j] - centre[0], centroid[k] - centre[1]) * mm;
    if (a < bodyMin || a > bodyMax) return r < 3 ? 2 : 0;
    return a < bodyMin + cap || a > bodyMax - cap ? 0 : 1;
  }, [blackAnodised, { roughness: 0.3, metalness: 1, colour: new Color(0.32, 0.33, 0.34) }, chrome]);
};

/**
 * A marker pen in place of the CAD's plain rod: the rod's axis, length and radius, its felt tip at
 * the end nearest the tool point. White barrel, black grip band, end cap and tip.
 */
export const marker: Splitter = (geometry, { placement, toolPoint }) => {
  // In mm, at home: the rod's points, its axis (their principal direction), length and radius.
  const position = geometry.getAttribute('position');
  const points = Array.from({ length: position.count }, (_, i) => new Vector3().fromBufferAttribute(position, i).applyMatrix4(placement));
  const centre = points.reduce((sum, p) => sum.add(p), new Vector3()).divideScalar(points.length);
  const along = principalAxis(points, centre);
  let [low, high, radius] = [Infinity, -Infinity, 0];
  for (const p of points) {
    const offset = p.clone().sub(centre);
    const t = offset.dot(along);
    [low, high] = [Math.min(low, t), Math.max(high, t)];
    radius = Math.max(radius, offset.addScaledVector(along, -t).length());
  }
  // Point the pen's tip at the tool point's end.
  if (toolPoint && toolPoint.clone().sub(centre).dot(along) < 0) {
    along.negate();
    [low, high] = [-high, -low];
  }
  const length = high - low;
  // Profiles from the tip (y = 0) back, in mm: [radius, y] pairs.
  const tip = 5;
  const nose = 12;
  const band = 10;
  const capLength = 16;
  const r = radius;
  const pieces: [Vector2[], Look][] = [
    // The felt tip, rounded off.
    [[[0, 0], [0.9, 0.25], [1.4, 1.2], [1.6, tip], [1.6, tip + 0.01]].map(([x, y]) => new Vector2(x, y)), { roughness: 0.9, metalness: 0, colour: new Color(0.012, 0.012, 0.014) }],
    // The nose cone up to the barrel, then the barrel to the cap, white plastic.
    [[[1.6, tip], [r * 0.7, tip + nose * 0.6], [r * 0.97, tip + nose], [r, tip + nose + 0.5], [r, length - capLength], [r * 0.6, length - capLength + 0.01]].map(([x, y]) => new Vector2(x, y)), { ...PLASTIC, roughness: 0.35, colour: new Color(0.82, 0.82, 0.8) }],
    // A black grip band behind the nose.
    [[[r * 1.03, tip + nose + 2], [r * 1.03, tip + nose + 2 + band]].map(([x, y]) => new Vector2(x, y)), blackPlastic],
    // The black end cap, a little wider, its end rounded.
    [[[r * 1.06, length - capLength], [r * 1.06, length - 2], [r * 0.85, length - 0.3], [0, length]].map(([x, y]) => new Vector2(x, y)), { ...PLASTIC, roughness: 0.3, colour: new Color(0.015, 0.015, 0.017) }],
  ];
  // From the lathe's frame (y along the pen, from its tip, mm) to the rod's geometry's own space.
  // The tip on the tool point itself, the point the arm steers and draws with (the CAD's rod ends a few mm off it).
  const tipEnd = toolPoint?.clone() ?? centre.clone().addScaledVector(along, high);
  const back = along.clone().negate();
  const side = Math.abs(back.y) < 0.9 ? new Vector3(0, 1, 0) : new Vector3(1, 0, 0);
  const x = new Vector3().crossVectors(back, side).normalize();
  const z = new Vector3().crossVectors(x, back);
  const toRod = placement.clone().invert().multiply(new Matrix4().makeBasis(x, back, z).setPosition(tipEnd));
  return pieces.map(([profile, look]) => ({ geometry: new LatheGeometry(profile, 32).applyMatrix4(toRod), look }));
};

/**
 * A part drawn stretched upwards from its bottom so its top reaches `top` (mm, at home): for a
 * screw the CAD drew too short. Its threads stretch with it.
 */
export function stretchedUp(top: number, look: Look): Splitter {
  return (geometry, { placement }) => {
    const position = geometry.getAttribute('position');
    const points = Array.from({ length: position.count }, (_, i) => new Vector3().fromBufferAttribute(position, i).applyMatrix4(placement));
    const [bottom, high] = points.reduce(([lo, hi], p) => [Math.min(lo, p.y), Math.max(hi, p.y)], [Infinity, -Infinity]);
    const scale = (top - bottom) / (high - bottom);
    const back = placement.clone().invert();
    const out = new BufferGeometry();
    out.setAttribute('position', new BufferAttribute(new Float32Array(points.flatMap((p) => p.setY(bottom + (p.y - bottom) * scale).applyMatrix4(back).toArray())), 3));
    if (geometry.index) out.setIndex(geometry.index.clone());
    out.computeVertexNormals();
    return [{ geometry: out, look }];
  };
}

/**
 * A fan: its rotor (every triangle within `radius` of the axis through `origin`, at home, mm)
 * spinning `speed` turns a second, and the rest, its housing, still; all black plastic.
 */
function fan(origin: Vector3, axis: Vector3, radius: number, speed: number): Splitter {
  return (geometry, { placement }) => {
    const source = geometry.index ? geometry.toNonIndexed() : geometry;
    const position = source.getAttribute('position');
    const normal = source.getAttribute('normal');
    const [rotor, housing]: number[][][] = [[[], []], [[], []]];
    const p = new Vector3();
    const local = new Vector3();
    for (let i = 0; i < position.count; i += 3) {
      let inside = true;
      for (let k = 0; k < 3; k++) {
        p.fromBufferAttribute(position, i + k).applyMatrix4(placement).sub(origin);
        if (p.addScaledVector(axis, -p.dot(axis)).length() > radius) inside = false;
      }
      const [positions, normals] = inside ? rotor : housing;
      for (let k = 0; k < 3; k++) {
        positions.push(...local.fromBufferAttribute(position, i + k).toArray());
        if (normal) normals.push(...local.fromBufferAttribute(normal, i + k).toArray());
      }
    }
    const piece = ([positions, normals]: number[][]) => {
      const out = new BufferGeometry();
      out.setAttribute('position', new BufferAttribute(new Float32Array(positions), 3));
      if (normal) out.setAttribute('normal', new BufferAttribute(new Float32Array(normals), 3));
      else out.computeVertexNormals();
      return out;
    };
    return [
      { geometry: piece(housing), look: blackPlastic },
      { geometry: piece(rotor), look: blackPlastic, spin: { origin, axis, speed } },
    ];
  };
}

/** The direction `points` spread most along (unit), by power iteration on their covariance. */
function principalAxis(points: Vector3[], centre: Vector3): Vector3 {
  const c = [0, 0, 0, 0, 0, 0]; // xx, xy, xz, yy, yz, zz
  for (const p of points) {
    const [x, y, z] = [p.x - centre.x, p.y - centre.y, p.z - centre.z];
    c[0] += x * x; c[1] += x * y; c[2] += x * z; c[3] += y * y; c[4] += y * z; c[5] += z * z;
  }
  const v = new Vector3(1, 0.7, 0.4).normalize();
  for (let i = 0; i < 50; i++) {
    v.set(c[0] * v.x + c[1] * v.y + c[2] * v.z, c[1] * v.x + c[3] * v.y + c[4] * v.z, c[2] * v.x + c[4] * v.y + c[5] * v.z).normalize();
  }
  return v;
}

/** Splits a mesh's triangles by `classify` (from each one's centroid) into one geometry per look, sharing its vertices. */
function splitTriangles(geometry: BufferGeometry, classify: (centroid: number[]) => number, looks: Look[]): { geometry: BufferGeometry; look: Look }[] {
  const position = geometry.getAttribute('position');
  const index = geometry.getIndex();
  const count = index ? index.count : position.count;
  const vertexAt = (i: number) => (index ? index.getX(i) : i);
  const groups: number[][] = looks.map(() => []);
  const centroid = [0, 0, 0];
  for (let t = 0; t < count; t += 3) {
    const corners = [vertexAt(t), vertexAt(t + 1), vertexAt(t + 2)];
    for (let i = 0; i < 3; i++) centroid[i] = corners.reduce((sum, v) => sum + position.getComponent(v, i), 0) / 3;
    groups[classify(centroid)].push(...corners);
  }
  return groups.flatMap((vertices, i) => {
    if (!vertices.length) return [];
    const piece = new BufferGeometry();
    for (const [name, attribute] of Object.entries(geometry.attributes)) piece.setAttribute(name, attribute);
    piece.setIndex(new BufferAttribute(new Uint32Array(vertices), 1));
    return [{ geometry: piece, look: looks[i] }];
  });
}

/** The look for a part: the first of `rules` it matches, or printed in its CAD colour. `cadColour` is linear. */
export function lookFor(rules: LookRule[], name: string, cadColour: Color): Look | Splitter {
  const cad = '#' + cadColour.getHexString();
  const near = (hex: string) => {
    const c = srgb(hex);
    return Math.abs(c.r - cadColour.r) + Math.abs(c.g - cadColour.g) + Math.abs(c.b - cadColour.b) < 0.03;
  };
  const rule = rules.find((r) => r.name.test(name) && (!r.cad || r.cad.some((hex) => hex === cad || near(hex))));
  return rule?.look ?? PLA;
}

// The actuator's motor, as in the actuator viewer (see src/actuator/actuator.ts), told apart by
// CAD colour since the arm's copies number their pieces differently.
const actuatorMotor: LookRule[] = [
  { name: /actuator \/ Rotar/, cad: ['#cb9a3b'], look: { roughness: 0.3, metalness: 1, clearcoat: 0.25, clearcoatRoughness: 0.1 } }, // rotor bell, gold anodised
  { name: /actuator \/ Rotar/, cad: ['#000000'], look: { roughness: 0.3, metalness: 0, clearcoat: 0.5, clearcoatRoughness: 0.15, colour: new Color(0.02, 0.02, 0.022) } }, // epoxy-coated magnets
  { name: /actuator \/ Rotar/, look: steel }, // motor bearings
  { name: /actuator \/ Stator/, cad: ['#cb9a3b'], look: { roughness: 0.3, metalness: 1, clearcoat: 0.25, clearcoatRoughness: 0.1 } },
  { name: /actuator \/ Stator/, cad: ['#bc502f'], look: { roughness: 0.28, metalness: 1, clearcoat: 0.15, clearcoatRoughness: 0.05, colour: new Color(0.93, 0.52, 0.32) } }, // enamelled copper windings
  { name: /actuator \/ Stator/, cad: ['#678f4b'], look: COATED },
  { name: /actuator \/ Stator/, look: blackPlastic },
  // Printed, in the actuator's colours.
  { name: /actuator \/ (Carrier|End Connector|Magnet Holder|Odrive Cover)/, look: printed(RED) },
  { name: /actuator \/ (Motor Housing|End Cap|Ring Segment|Planet Gear|Sun Gear|Motor Adapter)/, look: printed(DARK) },
  // The gearboxes' MR105 bearings (rings, balls and shields).
  { name: /actuator \/ 1$/, look: steel },
  // ODrive boards and their parts keep their many colours.
  { name: /ODrive|Document/, look: board },
];

export const ARM_LOOKS: LookRule[] = [
  ...actuatorMotor,
  { name: /^Wrist \/ Part 16$/, look: marker },
  { name: /^Wrist \/ Step - Nema 17/, look: stepper },
  { name: /^Wrist \/ Part 12$/, look: aluminium }, // GT2 pulley on the pitch stepper
  { name: /^Wrist \/ Part (2|4|8|9)$/, look: steel }, // roll and pitch bearings
  { name: /^Wrist \/ Part 11$/, look: printed(DARK) },
  { name: /^Wrist \/ (Part (1|14|15))$/, look: printed(RED) }, // roll gear, wrist plates
  { name: /^Wrist \/ (Part (3|10)|Spur gear)/, look: printed(DARK) }, // roll bearing housing, pitch pulley, roll pinion
  { name: /^Part 4$/, look: greyAnodised }, // the two link extrusions
  { name: /^Part 13$/, look: aluminium },
  { name: /^Part 24$/, look: steel },
  { name: /^Part 12$/, look: steel }, // the shoulder's 61809 bearings
  { name: /^(Bearing|bearing)$/, look: steel },
  { name: /^skf_bearing/, look: steel },
  { name: /Sprocket|^Pin$|^Base$|^Part (14|15|17)$/, look: printed(DARK) },
];

export const PRINTER_LOOKS: LookRule[] = [
  { name: /^(Gantry )?8020/, look: blackAnodised },
  { name: /^(XY Motor|Z Motor|Extruder Motor)/, look: stepper },
  { name: /PCB|^Eddy$/, look: board },
  // The fans' rotors spin, slowly enough that their blades don't strobe.
  { name: /^Hotend Fan$/, look: fan(new Vector3(-19.97, 423.04, 0), new Vector3(0, 0, 1), 13, 2) },
  { name: /^Blower Fan \(/, look: fan(new Vector3(0, 411.03, -61.42), new Vector3(1, 0, 0), 20.3, 0.6) },
  { name: /Fan( \(|$)/, look: blackPlastic },
  { name: /^Bed Sheet$/, look: { roughness: 0.75, metalness: 0.4, colour: new Color(0.42, 0.26, 0.09) } }, // textured PEI on spring steel
  { name: /^Magnet Sticker$/, look: { roughness: 0.7, metalness: 0, colour: new Color(0.03, 0.03, 0.03) } },
  { name: /^Heater Pad$/, look: { roughness: 0.6, metalness: 0, colour: new Color(0.55, 0.08, 0.03) } }, // silicone heater
  { name: /^(Hot Plate|Z Axis Plate)$/, look: milled },
  { name: /^Hot Plate Spacer/, look: aluminium },
  { name: /^Heat Block$/, look: milled },
  { name: /^Radiator$/, look: aluminium },
  { name: /^Heat Break/, look: steel },
  { name: /^Nozzle$/, look: brass },
  { name: /^Lead Screw Nut \(/, look: brass },
  { name: /^Lead Screw Nut /, look: printed(DARK) }, // flange and sliders
  { name: /^Lead Screw Coupler/, look: aluminium },
  // The CAD's screws stop short of the bearings at the top that carry them; drawn reaching up into them.
  { name: /^Lead Screw \(/, look: stretchedUp(380, steel) },
  { name: /^Bowden Coupler$/, look: aluminium },
  { name: /^Linear Rod( \(|$)|^(FlyShaft|LatchShaft|Orbiter Spider Shaft)/, look: chrome },
  { name: /^Linear Rod Slip Ring/, look: printed(RED) }, // the printed sleeves where the bed's arms ride the rods
  { name: /^(X|Y) (Rail|Carriage)/, look: { roughness: 0.28, metalness: 1, colour: new Color(0.6, 0.61, 0.63) } },
  { name: /^(Gantry )?Belt Roller|^GT2 Timing Pulley/, look: aluminium },
  { name: /Roller Spacer|Endstop Spacer/, look: steel },
  { name: /^(HubHousing|Molded Gear Housing)/, look: printed(DARK) },
  { name: /^(KnurledNut|T10 SpurGear|Spring v1|Constant-Force Spring|MR148ZZ)/, look: steel },
  { name: /^\d{4,5}A\d+/, look: blackOxide }, // McMaster-Carr screws
  { name: /^Electrical Enclosure$/, look: printed(DARK) },
  { name: /^Main Mounting$|^Latch$/, look: printed(DARK) },
];
