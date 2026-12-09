import { Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { armManifest } from './fixtures.ts';
import { IkSolver } from './ik.ts';
import { Kinematics } from './kinematics.ts';

/** Deterministic pseudo-random numbers in [0, 1). */
function random(seed: number): () => number {
  return () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646;
}

function arm(joints: 3 | 5 | 6) {
  const manifest = armManifest(joints);
  const kinematics = new Kinematics(manifest);
  const { body, point } = manifest.endEffector!;
  return { kinematics, solver: new IkSolver(kinematics, body, new Vector3(...point)) };
}

const withinLimits = (kinematics: Kinematics, q: number[]) =>
  kinematics.joints.every((j, i) => q[i] >= j.min - 1e-9 && q[i] <= j.max + 1e-9);

describe('arm inverse kinematics', () => {
  it.each([3, 5, 6] as const)('reaches reachable targets with %i joints, within the limits', (joints) => {
    const { kinematics, solver } = arm(joints);
    const next = random(joints);
    for (let trial = 0; trial < 40; trial++) {
      // A target the arm can reach, above the floor: where some pose within the limits puts the tool.
      const pose = kinematics.joints.map((j) => j.min + (j.max - j.min) * next());
      const target = solver.toolPoint(pose);
      if (target.y < 30) {
        trial--;
        continue;
      }
      const q = kinematics.joints.map(() => 0);
      const miss = solver.solve(q, { position: target }, 300, 6);
      expect(miss).toBeLessThan(1);
      expect(withinLimits(kinematics, q)).toBe(true);
    }
  });

  it('keeps to the joint limits, making up with the other joints', () => {
    const { kinematics, solver } = arm(5);
    const elbow = kinematics.joints.find((j) => j.label === 'Elbow')!;
    elbow.min = -0.4;
    elbow.max = 0.4;
    // Somewhere the arm can only reach with the elbow nearly at its limit.
    const target = solver.toolPoint([0.5, 0.9, 0.38, 1.2, 0]);
    const q = kinematics.joints.map(() => 0);
    const miss = solver.solve(q, { position: target }, 300, 6);
    expect(withinLimits(kinematics, q)).toBe(true);
    expect(miss).toBeLessThan(1);
  });

  it('reaches as far as it can towards a target out of reach', () => {
    const { kinematics, solver } = arm(5);
    const q = kinematics.joints.map(() => 0);
    const target = new Vector3(900, 300, 400);
    solver.solve(q, { position: target }, 300);
    expect(q.every(Number.isFinite)).toBe(true);
    expect(withinLimits(kinematics, q)).toBe(true);
    // Stretched out from the shoulder straight at the target.
    const shoulder = new Vector3(0, 100, 0);
    const tool = solver.toolPoint(q);
    expect(tool.distanceTo(shoulder)).toBeGreaterThan(495);
    const towards = target.clone().sub(shoulder).normalize();
    expect(tool.clone().sub(shoulder).normalize().dot(towards)).toBeGreaterThan(0.999);
  });

  it('points the tool as asked when it has the joints to', () => {
    const { kinematics, solver } = arm(6);
    const q = kinematics.joints.map(() => 0);
    const down = new Vector3(0, -1, 0);
    // The tool's own axis: from the wrist out to the tool point.
    const axis = new Vector3(0, 1, 0);
    const position = new Vector3(250, 120, 150);
    const miss = solver.solve(q, { position, approach: { axis, direction: down } }, 400, 6);
    expect(miss).toBeLessThan(1);
    expect(solver.toolDirection(q, axis).dot(down)).toBeGreaterThan(0.99);
  });

  it('reaches the point even when it cannot also point the tool as asked', () => {
    const { kinematics, solver } = arm(5);
    const q = kinematics.joints.map(() => 0);
    const position = new Vector3(250, 120, 150);
    for (const direction of [new Vector3(0, 1, 0), new Vector3(-1, 0, 0), new Vector3(0.3, -0.5, 0.8).normalize()]) {
      const miss = solver.solve(q, { position, approach: { axis: new Vector3(0, 1, 0), direction } }, 400, 6);
      expect(miss).toBeLessThan(1);
    }
  });

  it('with restarts, points the tool every way the arm can, from home', () => {
    const { kinematics, solver } = arm(6);
    const axis = new Vector3(0, 1, 0);
    const next = random(11);
    for (let trial = 0; trial < 40; trial++) {
      const pose = kinematics.joints.map((j) => j.min + (j.max - j.min) * next());
      const position = solver.toolPoint(pose);
      const direction = solver.toolDirection(pose, axis);
      const q = kinematics.joints.map(() => 0);
      // A second of frames, as the viewer runs it.
      for (let frame = 0; frame < 60; frame++) solver.solve(q, { position, approach: { axis, direction } }, 10, 2);
      expect(solver.toolPoint(q).distanceTo(position)).toBeLessThan(2);
      expect(solver.toolDirection(q, axis).dot(direction)).toBeGreaterThan(0.99);
    }
  });
});
