import { PRINTER_LOOKS } from './looks.ts';
import type { MotorDef } from './motors.ts';
import { printerMotion } from './printerMotion.ts';
import { startViewer } from './viewer.ts';

const MOTORS: MotorDef[] = [
  { label: 'XY left', kind: 'NEMA 17 · CoreXY belt', shaft: /^GT2 Timing Pulley \(left\)$/ },
  { label: 'XY right', kind: 'NEMA 17 · CoreXY belt', shaft: /^GT2 Timing Pulley \(right\)$/ },
  { label: 'Z left', kind: 'NEMA 17 · lead screw', shaft: /^Lead Screw \(left\)$/ },
  { label: 'Z right', kind: 'NEMA 17 · lead screw', shaft: /^Lead Screw \(right\)$/ },
];

await startViewer({ data: 'printer', motion: printerMotion, looks: PRINTER_LOOKS, areaFill: 1.05, motors: MOTORS });
