import { describe, expect, it } from 'vitest';
import { ExplodeMotion } from './explodeMotion.ts';

/** Explode distances of a few neighbouring parts, mm, in order along the axis. */
const DISTANCES = [-72, -26, 0, 22, 40, 56, 64, 88, 110, 133];

/** Run a staged move and check the parts' positions keep their order along the axis throughout. */
function expectNoCrossing(motion: ExplodeMotion, target: number) {
  motion.stage(target);
  for (let t = 0; t < 3; t += 1 / 60) {
    motion.update(1 / 60);
    const positions = DISTANCES.map((d, i) => d * motion.values[i]);
    for (let i = 1; i < positions.length; i++) expect(positions[i]).toBeGreaterThanOrEqual(positions[i - 1]);
  }
  for (const v of motion.values) expect(v).toBeCloseTo(target, 3);
}

describe('ExplodeMotion', () => {
  it('spreads out and closes up part by part without parts passing each other', () => {
    const motion = new ExplodeMotion(DISTANCES);
    expectNoCrossing(motion, 1);
    expectNoCrossing(motion, 0);
  });

  it('turns back midway without parts passing each other', () => {
    const motion = new ExplodeMotion(DISTANCES);
    motion.stage(1);
    for (let i = 0; i < 50; i++) motion.update(1 / 60);
    expectNoCrossing(motion, 0.2);
  });
});
