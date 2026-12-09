import { describe, expect, it } from 'vitest';
import { type Circle, loopPath, pointAt } from './loops.ts';

/** The path's points `step` apart, end to end. */
function walk(circles: Circle[], closed: boolean, step = 0.05) {
  const path = loopPath(circles, closed);
  const points: number[][] = [];
  for (let s = 0; s <= path.length; s += step) points.push(pointAt(path, s));
  return { path, points };
}

describe('belt and chain paths', () => {
  it('measures an endless belt round two equal pulleys', () => {
    const { length } = loopPath([{ x: 0, y: 0, s: 10 }, { x: 100, y: 0, s: 10 }], true);
    expect(length).toBeCloseTo(200 + 2 * Math.PI * 10, 6);
  });

  it('measures a crossed belt round two pulleys', () => {
    // Wrapped opposite ways: the runs cross between them.
    const [r, d] = [10, 100];
    const { length } = loopPath([{ x: 0, y: 0, s: r }, { x: d, y: 0, s: -r }], true);
    const beta = Math.asin((2 * r) / d);
    expect(length).toBeCloseTo(2 * Math.sqrt(d * d - 4 * r * r) + 2 * r * (Math.PI + 2 * beta), 6);
  });

  it.each([true, false])('runs smoothly, touching each pulley tangentially (closed: %s)', (closed) => {
    // A CoreXY-like route: clamp, idler on the back, pulley, pulley, clamp (or endless without clamps).
    const circles: Circle[] = closed
      ? [{ x: 0, y: 0, s: 8 }, { x: 200, y: 10, s: 6 }, { x: 150, y: 120, s: -5 }, { x: 40, y: 150, s: 12 }]
      : [{ x: 0, y: 0, s: 0 }, { x: 200, y: 10, s: 6 }, { x: 150, y: 120, s: -5 }, { x: 40, y: 150, s: 12 }, { x: 10, y: 60, s: 0 }];
    const { path, points } = walk(circles, closed);
    for (let i = 1; i < points.length; i++) {
      const [a, b] = [points[i - 1], points[i]];
      // No jumps, and the direction turns smoothly.
      expect(Math.hypot(b[0] - a[0], b[1] - a[1])).toBeLessThan(0.0501);
      expect(a[2] * b[2] + a[3] * b[3]).toBeGreaterThan(0.99);
    }
    // Each wrap is round its own pulley, on the side its wrap says: centre on the left (+) or right (−).
    for (const piece of path.pieces) {
      if (piece.line) continue;
      const circle = circles.find((c) => c.x === piece.x && c.y === piece.y)!;
      expect(piece.r).toBeCloseTo(Math.abs(circle.s), 9);
      expect(Math.sign(piece.sweep)).toBe(Math.sign(circle.s));
    }
    if (closed) {
      const [first, last] = [points[0], pointAt(path, path.length)];
      expect(Math.hypot(last[0] - first[0], last[1] - first[1])).toBeLessThan(1e-6);
    } else {
      expect(points[0].slice(0, 2)).toEqual([0, 0]);
      const end = pointAt(path, path.length);
      expect(end[0]).toBeCloseTo(10, 6);
      expect(end[1]).toBeCloseTo(60, 6);
    }
  });
});
