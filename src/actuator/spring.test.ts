import { describe, expect, it } from 'vitest';
import { Spring } from './spring.ts';

describe('Spring', () => {
  it('eases in and out: starts slowly, peaks midway, arrives without overshooting', () => {
    const spring = new Spring(0, 0.5);
    const dt = 1 / 120;
    const speeds: number[] = [];
    let last = 0;
    for (let t = 0; t < 4; t += dt) {
      const value = spring.update(1, dt);
      expect(value).toBeLessThanOrEqual(1 + 1e-9);
      speeds.push((value - last) / dt);
      last = value;
    }
    const peak = Math.max(...speeds);
    expect(speeds[0]).toBeLessThan(peak * 0.1);
    expect(speeds.indexOf(peak)).toBeGreaterThan(5);
    expect(spring.value).toBeCloseTo(1, 4);
  });
});
