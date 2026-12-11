import { describe, expect, it } from 'vitest';
import { layoutNav } from './navLayout.ts';

// Ten tabs about the width of the site's, a 56px lane, the brand ending at 160px.
const WIDTHS = [80, 90, 60, 75, 90, 70, 95, 65, 100, 85];

describe('layoutNav', () => {
  it('climbs from the second lane into the top lane, clear of the brand, and runs on over the links', () => {
    const { placements, flat, end, height } = layoutNav(1344, 56, 160, 870, WIDTHS);
    expect(flat).toBe(false);
    expect(placements[0].y).toBeCloseTo(76); // second lane
    expect(placements.at(-1)!.y).toBeCloseTo(28); // top lane
    expect(end).toBeLessThanOrEqual(1344 - 16);
    for (const [i, p] of placements.entries()) {
      // Every tab in the top lane is right of the brand...
      if (p.y < 40) expect(p.x - WIDTHS[i] / 2).toBeGreaterThan(160);
      // ...and every tab over the links is all the way up.
      if (p.x + WIDTHS[i] / 2 > 870 - 16) expect(p.y).toBeCloseTo(28);
    }
    expect(height).toBeCloseTo(104);
  });

  it('uses the whole top lane, more than fits before the links', () => {
    const wide = [...WIDTHS, 90, 70, 80];
    expect(layoutNav(1344, 56, 160, 870, wide).flat).toBe(false);
  });

  it('turns the tabs with the curve, and only where it climbs', () => {
    const { placements } = layoutNav(1344, 56, 160, 870, WIDTHS);
    expect(placements[0].angle).toBeCloseTo(0);
    expect(placements.at(-1)!.angle).toBeCloseTo(0);
    expect(Math.min(...placements.map((p) => p.angle))).toBeLessThan(-0.1); // rising: y goes up the screen
  });

  it('lays the tabs flat in the second lane, wrapping, when they do not fit', () => {
    const { placements, flat } = layoutNav(700, 56, 160, 420, WIDTHS);
    expect(flat).toBe(true);
    expect(placements.every((p) => p.angle === 0)).toBe(true);
    expect(new Set(placements.map((p) => p.y)).size).toBeGreaterThan(1);
  });
});
