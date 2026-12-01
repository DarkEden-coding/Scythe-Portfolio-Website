import { describe, expect, it } from 'vitest';
import type { ShowRules, Volume } from './hit.ts';
import { clearPath, findPedestals, type PedestalSearch } from './pedestal.ts';

const N = 16;
const RULES: ShowRules = { k: 0, threshold: 10, levels: 64, offset: [0, 0, 0], carve: [0, 0, 1, 0] };

/** An empty n³ volume with the given cells showing. */
function volume(cells: [number, number, number][]): Volume {
  const bytes = new Uint8Array(N ** 3);
  for (const [x, y, z] of cells) bytes[x + N * (y + N * z)] = 40;
  return { bytes, n: N };
}

/** Looking down -z at the box from in front, a little above. */
const SEARCH: PedestalSearch = {
  rules: RULES, eye: [0, 0.5, 3], forward: [0, -0.16, -0.987], right: [1, 0, 0], up: [0, 0.987, -0.16],
  focal: 1.6, reach: [0.6, 0.6], rays: 40, pocket: 2,
};

describe('findPedestals', () => {
  it('finds a lone voxel, with the middle of its top face', () => {
    const [found] = findPedestals(volume([[8, 7, 8]]), SEARCH);
    expect(found.cell).toEqual([8, 7, 8]);
    expect(found.clutter).toBe(0);
    expect(found.top).toEqual([0.0625, 0, 0.0625]);
  });

  it('passes over a voxel with another in the pocket above it', () => {
    const found = findPedestals(volume([[8, 7, 8], [9, 9, 8]]), SEARCH);
    expect(found.map(p => p.cell)).not.toContainEqual([8, 7, 8]);
  });

  it('prefers a voxel nearer the centre, and counts its neighbours against it', () => {
    const found = findPedestals(volume([[8, 7, 8], [11, 7, 8], [3, 7, 8], [4, 7, 8]]), SEARCH);
    expect(found[0].cell).toEqual([8, 7, 8]);
    expect(found.find(p => p.cell[0] === 3)?.clutter).toBe(1);
  });
});

describe('clearPath', () => {
  it('is blocked by a voxel between the points and clear past it', () => {
    const v = volume([[8, 8, 8]]);
    expect(clearPath(v, RULES, [[0.0625, 0.0625, 3], [0.0625, 0.0625, -0.5]])).toBe(false);
    expect(clearPath(v, RULES, [[0.0625, 0.0625, 3], [0.0625, 0.0625, 0.2]])).toBe(true);
  });
});
