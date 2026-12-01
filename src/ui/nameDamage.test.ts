import { describe, expect, it } from 'vitest';
import { breaks, type Chunk, chunkOf, GONE, NameDamage } from './nameDamage.ts';

// A strip of chunks 200 voxels long, one every 10.
const chunks: Chunk[] = Array.from({ length: 20 }, (_, i) => ({ x: i * 10 - 95, y: 0, random: 0.5, voxels: 100 }));

describe('chunkOf', () => {
  it('gives neighbouring voxels the same chunk, with its edge between chunks', () => {
    const a = chunkOf(3.5, 3.5);
    expect(chunkOf(3.5, 4.5).key === a.key || chunkOf(3.5, 4.5).edge).toBe(true);
    expect(Math.hypot(a.x - 3.5, a.y - 3.5)).toBeLessThan(14);
  });
});

describe('NameDamage', () => {
  it('chips chunks off until three quarters are gone, then brings the rest down and repairs it', () => {
    const damage = new NameDamage(chunks, 200);
    let clicks = 0;
    while (!damage.destroyed) damage.hit([chunks[clicks % 20].x, 0], ++clicks * 2, () => 0.5);
    expect(damage.gone).toBeGreaterThanOrEqual(GONE);
    expect(clicks).toBeGreaterThan(5); // not all at once
    expect(chunks.filter(chunk => breaks(chunk, 0, 0, 400)).length).toBe(chunks.length); // the collapse takes everything

    const after = clicks * 2;
    damage.hit([0, 0], after + 0.1); // ignored while it comes down
    expect(damage.falling(after + 1)).toBe(true);
    expect(damage.repaired(after + 1)).toBe(false);
    expect(damage.repaired(after + 10)).toBe(true);
    expect(damage.gone).toBe(0);
  });

  it('shakes after each impact and settles', () => {
    const damage = new NameDamage(chunks, 200);
    expect(damage.shake(0)).toBe(0);
    damage.hit([0, 0], 1);
    expect(Math.abs(damage.shake(1.03))).toBeGreaterThan(0.1);
    expect(damage.shake(3)).toBe(0);
  });
});
