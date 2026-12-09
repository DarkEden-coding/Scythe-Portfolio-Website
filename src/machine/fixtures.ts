import type { BodyDef, MachineManifest, Vec3 } from './manifest.ts';

// Small synthetic machines for the tests and for trying the viewer without the real data (see
// scripts/machineFixture.ts, which builds a box model for each).

const revolute = (origin: Vec3, axis: Vec3, min: number, max: number, label: string): BodyDef['joint'] =>
  ({ type: 'revolute', origin, axis, min, max, label });

/**
 * An arm standing straight up at home: base yaw, shoulder, elbow, then (for 5 or 6 joints) a
 * forearm roll, wrist pitch and tool roll. Links: 100 mm base, 200 mm upper arm, 200 mm forearm,
 * 100 mm wrist to the tool point.
 */
export function armManifest(joints: 3 | 5 | 6): MachineManifest {
  const bodies: BodyDef[] = [
    { id: 'base', parent: null, joint: null },
    { id: 'turret', parent: 'base', joint: revolute([0, 0, 0], [0, 1, 0], -Math.PI, Math.PI, 'Base') },
    { id: 'upper', parent: 'turret', joint: revolute([0, 100, 0], [0, 0, 1], -1.7, 1.7, 'Shoulder') },
    { id: 'fore', parent: 'upper', joint: revolute([0, 300, 0], [0, 0, 1], -2.5, 2.5, 'Elbow') },
  ];
  if (joints === 6) bodies.push({ id: 'roll', parent: 'fore', joint: revolute([0, 400, 0], [0, 1, 0], -Math.PI, Math.PI, 'Forearm roll') });
  if (joints >= 5) {
    bodies.push(
      { id: 'wrist', parent: joints === 6 ? 'roll' : 'fore', joint: revolute([0, 500, 0], [0, 0, 1], -2, 2, 'Wrist') },
      { id: 'tool', parent: 'wrist', joint: revolute([0, 550, 0], [0, 1, 0], -Math.PI, Math.PI, 'Tool roll') },
    );
  }
  const last = bodies[bodies.length - 1].id;
  const part = (body: string, group: string, explode: Vec3) => ({ body, group, explode });
  return {
    units: 'mm',
    groups: [{ id: 'base', label: 'Base' }, { id: 'arm', label: 'Arm' }],
    bodies,
    parts: Object.fromEntries(bodies.map((b, i) => [b.id, part(b.id, i < 2 ? 'base' : 'arm', [0, 40 * i, 0] as Vec3)])),
    facts: { Joints: joints, Reach: '500 mm' },
    endEffector: { body: last, point: [0, 600, 0] },
  };
}

/**
 * A bed slinger: the bed runs along Z (the Y axis), and the gantry lifts (Z) a carriage that runs
 * along X. The nozzle sits 50 mm above the bed's top at home.
 */
export function printerManifest(): MachineManifest {
  const prismatic = (axis: Vec3, min: number, max: number, label: string): BodyDef['joint'] =>
    ({ type: 'prismatic', origin: [0, 0, 0], axis, min, max, label });
  return {
    units: 'mm',
    groups: [{ id: 'frame', label: 'Frame' }, { id: 'motion', label: 'Motion' }],
    bodies: [
      { id: 'frame', parent: null, joint: null },
      { id: 'carriage', parent: 'gantry', joint: prismatic([1, 0, 0], -100, 100, 'X') },
      { id: 'bed', parent: 'frame', joint: prismatic([0, 0, 1], -100, 100, 'Y') },
      { id: 'gantry', parent: 'frame', joint: prismatic([0, 1, 0], 0, 200, 'Z') },
    ],
    parts: {
      frame: { body: 'frame', group: 'frame', explode: [0, 0, 0] },
      bed: { body: 'bed', group: 'motion', explode: [0, 30, 0] },
      gantry: { body: 'gantry', group: 'motion', explode: [0, 80, 0] },
      carriage: { body: 'carriage', group: 'motion', explode: [0, 80, 60] },
    },
    facts: { 'Build volume': '200 × 200 × 200 mm' },
    endEffector: { body: 'carriage', point: [0, 90, 0] },
  };
}
