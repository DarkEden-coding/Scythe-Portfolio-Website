import { describe, expect, it } from 'vitest';
import { fromCoarse, Refiner, toCoarse } from './coarse';

// 40 doesn't divide by the coarsest steps, so the last cells along each axis are cut short.
const n = 40;
const cube = Uint8Array.from({ length: n ** 3 }, (_, i) => (i * 37) % 64);

describe('coarse-to-fine cube files', () => {
  it('round-trips, with every voxel once', () => {
    expect(fromCoarse(toCoarse(cube, n), n)).toEqual(cube);
  });

  it('starts as the coarsest voxels filling their cells, and ends as the cube', () => {
    const file = toCoarse(cube, n);
    const refiner = new Refiner(n);
    // The first pass is every 32nd voxel per axis: 2³ of them at n = 40.
    expect(refiner.feed(file, 8)).toEqual([0, n]);
    expect(refiner.cube[(31 * n + 31) * n + 31]).toBe(cube[0]);
    expect(refiner.cube[(39 * n + 39) * n + 39]).toBe(cube[((32 * n + 32) * n + 32)]);
    // The next pass's first row is the one voxel between those at (0, 0); its second, three voxels,
    // waits until all three are in. The rest, fed in pieces, sharpens it to the cube.
    expect(refiner.feed(file, 9)).toEqual([0, 16]);
    expect(refiner.feed(file, 11)).toBeNull();
    expect(refiner.feed(file, 12)).toEqual([0, 16]);
    for (let filled = 1000; filled < file.length; filled += 1000) refiner.feed(file, filled);
    refiner.feed(file, file.length);
    expect(refiner.cube).toEqual(cube);
  });
});
