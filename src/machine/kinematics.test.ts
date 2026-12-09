import { Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { armManifest, printerManifest } from './fixtures.ts';
import { Kinematics } from './kinematics.ts';

/** Where `point` (home) on `body` is for joint values given by label. */
function placed(kinematics: Kinematics, values: Record<string, number>, body: string, point: Vector3): Vector3 {
  const q = kinematics.joints.map((j) => values[j.label] ?? 0);
  return point.clone().applyMatrix4(kinematics.pose(q)[kinematics.bodyIndex(body)]);
}

describe('machine kinematics', () => {
  it('turns revolute joints about their axis, children with their parents', () => {
    const arm = new Kinematics(armManifest(5));
    const tip = new Vector3(0, 600, 0);
    // The shoulder lays the whole arm over to -X about its axis at 100 mm.
    expect(placed(arm, { Shoulder: Math.PI / 2 }, 'tool', tip).toArray().map((v) => Math.round(v) + 0)).toEqual([-500, 100, 0]);
    // The elbow then stands the forearm back up: it turns about where the elbow has moved to.
    expect(placed(arm, { Shoulder: Math.PI / 2, Elbow: -Math.PI / 2 }, 'tool', tip).toArray().map((v) => Math.round(v) + 0)).toEqual([-200, 400, 0]);
    // The base yaw carries it all round: -X turns to +Z.
    expect(placed(arm, { Base: Math.PI / 2, Shoulder: Math.PI / 2 }, 'tool', tip).toArray().map((v) => Math.round(v) + 0)).toEqual([0, 100, 500]);
    // A body before the joint doesn't move.
    expect(placed(arm, { Shoulder: 1 }, 'turret', new Vector3(0, 50, 0)).toArray()).toEqual([0, 50, 0]);
  });

  it('slides prismatic joints along their axis, nested, whatever order the bodies are listed in', () => {
    const printer = new Kinematics(printerManifest());
    const nozzle = new Vector3(0, 90, 0);
    expect(placed(printer, { X: 30, Z: 50, Y: -20 }, 'carriage', nozzle).toArray()).toEqual([30, 140, 0]);
    expect(placed(printer, { X: 30, Z: 50, Y: -20 }, 'bed', new Vector3()).toArray()).toEqual([0, 0, -20]);
    const z = printer.joints.findIndex((j) => j.label === 'Z');
    expect(printer.moves(z, printer.bodyIndex('carriage'))).toBe(true);
    expect(printer.moves(z, printer.bodyIndex('bed'))).toBe(false);
  });

  it('rejects a body whose parent is missing', () => {
    expect(() => new Kinematics({ bodies: [{ id: 'a', parent: 'b', joint: null }] })).toThrow(/a/);
  });
});
