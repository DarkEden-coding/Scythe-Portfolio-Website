import { Matrix4 } from 'three';
import type { BearingType } from './bearing.ts';
import type { StageAngles, TrainAngles } from './kinematics.ts';

// Units are millimetres. The actuator axis is +Y through the origin, output end on top.

/**
 * Rigid bodies that move together. Ring, sun, carrier and planet are per gearbox stage; each ring
 * (and the end cap, 'cap') is fixed but turned to line up with the stage below.
 */
export type Body = 'frame' | 'rotor' | 'ring' | 'sun' | 'carrier' | 'planet' | 'output' | 'cap';

export type Subsystem = 'electronics' | 'housing' | 'motor' | 'gearbox' | 'output';

/**
 * Where a part sits in the stackable gearbox: below the gearbox, repeated in every stage, or on
 * top of the last stage.
 */
export type Tier = 'base' | 'stage' | 'top';

export interface Placement {
  body: Body;
  subsystem: Subsystem;
  tier: Tier;
  /** Distance along the axis this part moves at full explode (for the first stage). */
  explode: number;
  /** Planet pin position (x, z) for planets and their bearings. */
  pin?: [number, number];
}

export interface PartDef extends Placement {
  /** Part name in the Onshape export. */
  name: string;
  /** 3D printed in PLA (as opposed to bought in). */
  printed: boolean;
}

type Point = [number, number];
const polar = (radius: number, degrees: number): Point => {
  const a = (degrees * Math.PI) / 180;
  return [radius * Math.cos(a), radius * Math.sin(a)];
};
const around = (radius: number, startDegrees: number, count: number): Point[] =>
  Array.from({ length: count }, (_, i) => polar(radius, startDegrees + (360 * i) / count));

const PLANET_PINS = [polar(28.828, -60), polar(28.828, 60), polar(28.828, 180)];

const gear = (body: Body, explode: number, pin?: [number, number]): Placement => ({
  body, subsystem: 'gearbox', tier: 'stage', explode, pin,
});

const PRINTED: Record<string, Placement> = {
  'Odrive Cover': { body: 'frame', subsystem: 'electronics', tier: 'base', explode: -72 },
  'Magnet Holder': { body: 'rotor', subsystem: 'motor', tier: 'base', explode: -26 },
  'Motor Housing': { body: 'frame', subsystem: 'housing', tier: 'base', explode: 0 },
  'Motor Adapter': { body: 'rotor', subsystem: 'gearbox', tier: 'base', explode: 40 },
  'Carrier Bottom': gear('carrier', 56),
  'Sun Gear': gear('sun', 64),
  'Planet Gear': gear('planet', 64, PLANET_PINS[0]),
  'Planet Gear (1)': gear('planet', 64, PLANET_PINS[1]),
  'Planet Gear (3)': gear('planet', 64, PLANET_PINS[2]),
  'Ring Segment': gear('ring', 64),
  'Carrier Top': gear('carrier', 88),
  'End Cap': { body: 'cap', subsystem: 'housing', tier: 'top', explode: 133 },
  // Its flange sits under the 61812 and the cap, so it comes out below them.
  'End Connector': { body: 'output', subsystem: 'output', tier: 'top', explode: 110 },
};

/** The motor (rotor, stator and wiring) moves out of the housing as one unit when exploded. */
const MOTOR_EXPLODE = 22;

/** Where a part (by its Onshape name) sits in the assembly and how it moves. */
export function partDef(name: string): PartDef {
  const printed = PRINTED[name];
  if (printed) return { name, printed: true, ...printed };
  const bought = (body: Body, subsystem: Subsystem, explode: number): PartDef => ({
    name, printed: false, body, subsystem, explode, tier: 'base',
  });
  // The board sits under the cover's rim, so it comes out with the cover.
  if (name.startsWith('ODrive_S1')) return bought('frame', 'electronics', PRINTED['Odrive Cover'].explode);
  if (name.startsWith('Rotar')) return bought('rotor', 'motor', MOTOR_EXPLODE);
  // The motor leads hook through the housing floor, so they stay in it.
  if (name === 'Stator (4)') return bought('frame', 'motor', 0);
  if (name.startsWith('Stator')) return bought('frame', 'motor', MOTOR_EXPLODE);
  throw new Error(`No assembly entry for part "${name}"`);
}

export interface BearingMount extends Placement {
  type: BearingType;
  /** Height of the bearing's centre; it sits on the axis or, with `pin`, on a planet pin. */
  y: number;
  /** Bodies the inner and outer races turn with. */
  inner: Body;
  outer: Body;
}

/**
 * Bearings, which the CAD export left unplaced or as a placeholder. Each stage has seven MR105ZZ:
 * one in the sun gear on the carrier's centre pin, and two in each planet, flush with its faces,
 * on the pins of the bottom and top carrier halves. The output runs on a 61812 pressed into the
 * end cap, which it comes out with.
 */
export const BEARING_MOUNTS: BearingMount[] = [
  { type: '61812', y: 51.1, body: 'output', inner: 'output', outer: 'cap', subsystem: 'output', tier: 'top', explode: PRINTED['End Cap'].explode },
  { type: 'MR105ZZ', y: 38, inner: 'carrier', outer: 'sun', ...gear('sun', 64) },
  ...PLANET_PINS.flatMap((pin) =>
    [32, 38].map((y): BearingMount => ({ type: 'MR105ZZ', y, inner: 'carrier', outer: 'planet', ...gear('planet', 64, pin) })),
  ),
];

export interface FastenerMount extends Placement {
  kind: 'screw' | 'insert';
  /** Hole position (x, z). */
  at: Point;
  /** Screws: where the underside of the head sits. Inserts: the insert's lower end. */
  y: number;
  length: number;
  /** Screws: pointing up, with the head underneath. */
  up?: boolean;
}

const fasteners = (points: Point[], mount: Omit<FastenerMount, 'at'>): FastenerMount[] =>
  points.map((at) => ({ ...mount, at }));

// Hole positions, measured from the CAD (pipeline/holes.py lists every M3-sized hole and which
// holes in other parts share its axis). Inserts sit in 5.05 mm holes, screws pass 3.5 mm holes.
const RING_SCREWS = around(53.8, 0, 4);
const RING_INSERTS = around(53.74, 45, 4);
const CARRIER_SCREWS = around(20.2, 0, 3);
const OUTPUT_INSERTS = around(21.21, 45, 4);
const ODRIVE_SCREWS: Point[] = [[30, 22], [30, -22], [-30, 22], [-30, -22]];
const ADAPTER_SCREWS = around(15.5, 0, 4);
const HOUSING: Placement = { body: 'frame', subsystem: 'housing', tier: 'base', explode: 0 };
const CAP: Placement = PRINTED['End Cap'];

/** Every M3 screw and heat-set insert. Screws move with the part their head sits on. */
export const FASTENERS: FastenerMount[] = [
  // Carrier Bottom screws up into inserts in Carrier Top.
  ...fasteners(CARRIER_SCREWS, { kind: 'screw', up: true, y: 26, length: 6, ...gear('carrier', 56) }),
  ...fasteners(CARRIER_SCREWS, { kind: 'insert', y: 30, length: 3.2, ...gear('carrier', 88) }),
  // Each ring segment screws down into the motor housing, or (turned 45°) into the ring below.
  ...fasteners(RING_SCREWS, { kind: 'screw', y: 42, length: 20, ...gear('ring', 64) }),
  ...fasteners(RING_INSERTS, { kind: 'insert', y: 40.8, length: 3.2, ...gear('ring', 64) }),
  ...fasteners(RING_SCREWS, { kind: 'insert', y: 21, length: 3, ...HOUSING }),
  // The end cap screws onto the last ring. The end cap and end connector carry inserts on top
  // for mounting a load.
  ...fasteners(RING_INSERTS, { kind: 'screw', y: 47, length: 6, ...CAP }),
  ...fasteners(RING_SCREWS, { kind: 'insert', y: 49.8, length: 3.2, ...CAP }),
  ...fasteners(OUTPUT_INSERTS, { kind: 'insert', y: 51.8, length: 3.2, body: 'output', subsystem: 'output', tier: 'top', explode: PRINTED['End Connector'].explode }),
  // The ODrive S1 board screws up into the bottom of the motor housing.
  ...fasteners(ODRIVE_SCREWS, { kind: 'screw', up: true, y: -19.1, length: 6, body: 'frame', subsystem: 'electronics', tier: 'base', explode: PRINTED['Odrive Cover'].explode }),
  ...fasteners(ODRIVE_SCREWS, { kind: 'insert', y: -16, length: 3.2, ...HOUSING }),
  // The motor adapter screws into tapped holes in the metal rotor bell, so no inserts.
  ...fasteners(ADAPTER_SCREWS, { kind: 'screw', y: 23, length: 8, body: 'rotor', subsystem: 'gearbox', tier: 'base', explode: 40 }),
];

/** Bottom of the ODrive cover, the lowest part, and how far it drops at full explode (mm). */
export const LOWEST = { y: -43.8, explode: PRINTED['Odrive Cover'].explode };
/** Top of the first stage's end cap, the highest part, and how far it rises at full explode (mm). */
export const HIGHEST = { y: 59.1, explode: PRINTED['End Cap'].explode };

export const SUBSYSTEMS: { id: Subsystem; label: string; detail: string }[] = [
  { id: 'electronics', label: 'Electronics', detail: 'ODrive S1 controller and printed cover' },
  { id: 'housing', label: 'Housing', detail: 'Motor housing and end cap' },
  { id: 'motor', label: 'Motor', detail: 'Outer-rotor BLDC and encoder magnet holder' },
  { id: 'gearbox', label: 'Gearbox', detail: 'Sun, three planets, ring and carrier on MR105ZZ bearings' },
  { id: 'output', label: 'Output', detail: 'End connector on a 61812 bearing' },
];

/** Angle of a body about the axis (planets: including their own spin). */
export function bodyAngle(body: Body, stage: StageAngles, angles: TrainAngles): number {
  switch (body) {
    case 'frame':
      return 0;
    case 'rotor':
      return angles.motor;
    case 'ring':
      return stage.ring;
    case 'cap':
      return angles.cap;
    case 'sun':
      return stage.sun;
    case 'carrier':
      return stage.carrier;
    case 'planet':
      return stage.carrier + stage.planetSpin;
    case 'output':
      return angles.output;
  }
}

const shift = new Matrix4();
const rotY = new Matrix4();

/** Rotation of a body: about the axis, and for planets also about their own pin. */
export function bodyRotation(part: Placement, stage: StageAngles, angles: TrainAngles, out: Matrix4): Matrix4 {
  if (part.body !== 'planet') return out.makeRotationY(bodyAngle(part.body, stage, angles));
  const [x, z] = part.pin!;
  out.makeRotationY(stage.carrier);
  out.multiply(shift.makeTranslation(x, 0, z));
  out.multiply(rotY.makeRotationY(stage.planetSpin));
  return out.multiply(shift.makeTranslation(-x, 0, -z));
}
