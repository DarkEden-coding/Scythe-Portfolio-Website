import { armMotion } from './armMotion.ts';
import { ARM_LOOKS } from './looks.ts';
import type { MotorDef } from './motors.ts';
import { startViewer } from './viewer.ts';

const MOTORS: MotorDef[] = [
  { label: 'Base', kind: 'BLDC · planetary + spur', shaft: /^Base actuator \/ Rotar$/ },
  { label: 'Shoulder', kind: 'BLDC · planetary', shaft: /^Shoulder actuator \/ Rotar$/ },
  { label: 'Elbow', kind: 'BLDC · planetary · chain', shaft: /^Elbow actuator \/ Rotar$/ },
  { label: 'Wrist roll', kind: 'NEMA 17 · spur gear', shaft: /^Wrist \/ Spur gear/ },
  { label: 'Wrist pitch', kind: 'NEMA 17 · GT2 belt', shaft: /^Wrist \/ Part 12$/ },
];

await startViewer({ data: 'arm', motion: armMotion, looks: ARM_LOOKS, areaFill: 1.15, sections: false, motors: MOTORS });
