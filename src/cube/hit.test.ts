import { describe, expect, it } from 'vitest';
import { firstShown, type ShowRules, type Volume } from './hit.ts';

const N = 16;
const RULES: ShowRules = { k: 0, threshold: 10, levels: 64, offset: [0, 0, 0], carve: [0, 0, 1, 0] };

/** An n³ volume with every voxel at `fill`, and the given cells at their own levels. */
function volume(fill: number, cells: [number, number, number, number][] = []): Volume {
  const bytes = new Uint8Array(N ** 3).fill(fill);
  for (const [x, y, z, level] of cells) bytes[x + N * (y + N * z)] = level;
  return { bytes, n: N };
}

describe('firstShown', () => {
  it('stops at the first voxel at or above the threshold', () => {
    // Looking down -z from in front of the box, through cell (8, 8, *); the voxel at z = 4 shows.
    const hit = firstShown(volume(0, [[8, 8, 4, 40]]), RULES, [0.0625, 0.0625, 3], [0, 0, -1]);
    // Its near face is at z = 5 cells, (5 / 8 - 1) box units: 3 - (-0.375) away.
    expect(hit).toBeCloseTo(3.375, 6);
  });

  it('misses voxels below the threshold, and ones the filter drops for lack of neighbours', () => {
    expect(firstShown(volume(5, [[8, 8, 4, 9]]), RULES, [0.0625, 0.0625, 3], [0, 0, -1])).toBeNull();
    expect(firstShown(volume(0, [[8, 8, 4, 40]]), { ...RULES, k: 1 }, [0.0625, 0.0625, 3], [0, 0, -1])).toBeNull();
  });

  it('goes down the bore to its round end past the centre', () => {
    // Every voxel shows; the bore runs from the centre out towards +z with radius 0.5, so a ray
    // down its axis first meets a voxel about 0.5 past the centre.
    const hit = firstShown(volume(40), { ...RULES, carve: [0, 0, 1, 0.5] }, [0.0625, 0.0625, 3], [0, 0, -1]);
    expect(hit).not.toBeNull();
    expect(3 - hit!).toBeGreaterThan(-0.5 - 0.2);
    expect(3 - hit!).toBeLessThan(-0.5 + 0.2);
  });
});
