import { describe, expect, it } from 'vitest';
import { FASTENERS, type FastenerMount } from './assembly.ts';
import { headRadius } from './fasteners.ts';

/** Radius of a screw's head at height y in the assembly. */
const headAt = (screw: FastenerMount, y: number) => headRadius(screw.up ? screw.y - y : y - screw.y);

describe('button head screws', () => {
  it('pass the motor adapter screws without touching the carrier screws', () => {
    // Both sets of heads sit in the gap between the adapter and the carrier and turn relative to
    // each other, so they come as close as the difference of their bolt circle radii.
    const screws = FASTENERS.filter((f) => f.kind === 'screw');
    const carrier = screws.find((f) => f.body === 'carrier')!;
    const adapter = screws.find((f) => f.body === 'rotor')!;
    const closest = Math.abs(Math.hypot(...carrier.at) - Math.hypot(...adapter.at));
    for (let y = 22; y <= 27; y += 0.01) {
      expect(headAt(carrier, y) + headAt(adapter, y)).toBeLessThan(closest);
    }
  });
});
