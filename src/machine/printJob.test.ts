import { describe, expect, it } from 'vitest';
import type { Pose } from './planner.ts';
import { PrintJob, type Sliced } from './printJob.ts';

describe('print job', () => {
  // Two layers of a 10 mm square and a line across it, the bed's middle at x 5, y -3; Z rises 1 per mm.
  const square = [1, -5, -5, 5, -5, 5, 5, -5, 5, -5, -5];
  const sliced: Sliced = { layer: 0.5, width: 0.4, size: [10, 10, 1], layers: [[square, [1, -5, 0, 5, 0]], [square]] };
  const place = { x: 5, y: -3, z: (h: number) => h };
  const limits = { speed: 100, accel: 2000, lateral: 2000, window: 1 };
  const job = new PrintJob(sliced, place, { print: limits, travel: limits, z: { ...limits, speed: 20 } });

  it('lays every line, layer by layer, the nozzle a layer up for each', () => {
    expect(job.beads.length).toBe(4 + 1 + 4);
    job.restart([0, 0, 20]);
    const at: Pose = [0, 0, 0];
    let laid = 0;
    const heights = new Set<number>();
    for (let t = 0; t < 20 && laid < job.beads.length; t += 0.002) {
      const now = job.advance(0.002, at);
      expect(now).toBeGreaterThanOrEqual(laid);
      if (now > laid) heights.add(Math.round(at[2] * 100) / 100);
      laid = now;
      // Over the bed's square (and the way there).
      if (now > 0) expect(Math.abs(at[0] - 5)).toBeLessThanOrEqual(5 + 1e-6);
    }
    expect(laid).toBe(job.beads.length);
    expect([...heights]).toEqual([0.5, 1]);
  });

  it('starts over once the print is done, with nothing laid', () => {
    job.restart([0, 0, 20]);
    const at: Pose = [0, 0, 0];
    let peak = 0;
    let after = -1;
    for (let t = 0; t < 30; t += 0.01) {
      const laid = job.advance(0.01, at);
      if (laid === job.beads.length) peak = laid;
      else if (peak) after = laid;
      if (after >= 0) break;
    }
    expect(peak).toBe(job.beads.length);
    expect(after).toBe(0);
  });
});
