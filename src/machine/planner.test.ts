import { describe, expect, it } from 'vitest';
import { optimize, pace, pathLength, type Pose, poseAlong, round, rrtConnect, seeded, segmentValid, shortcut } from './planner.ts';
import { PROFILES } from './profiles.ts';

describe('joint-space planning', () => {
  // A wall across the middle of a square, with a gap at the top.
  const valid = (q: Pose) => q.every((v) => v >= 0 && v <= 10) && !(q[0] > 4 && q[0] < 6 && q[1] < 8);
  const options = { valid, lower: [0, 0], upper: [10, 10], step: 0.5, random: seeded(3) };

  it('finds a clear path round an obstacle, and shortcutting keeps it clear', () => {
    const { path, explored } = rrtConnect([1, 1], [9, 1], options);
    expect(path).not.toBeNull();
    expect(path![0]).toEqual([1, 1]);
    expect(path![path!.length - 1]).toEqual([9, 1]);
    expect(explored.length).toBeGreaterThan(0);
    const short = shortcut(path!, valid, 0.5, seeded(4));
    expect(short.length).toBeLessThanOrEqual(path!.length);
    for (let i = 1; i < short.length; i++) expect(segmentValid(short[i - 1], short[i], valid, 0.5)).toBe(true);
    // It has to go over the wall's top.
    expect(Math.max(...short.map((q) => q[1]))).toBeGreaterThanOrEqual(8);
  });

  it('pulls the path tight round the obstacle', () => {
    // Planned with a little room to spare, as the arm's zone is padded by its links' radius, so a
    // path pulled tight against a corner can't slip between the points a move is checked at.
    const padded = (q: Pose) => q.every((v) => v >= 0 && v <= 10) && !(q[0] > 3.9 && q[0] < 6.1 && q[1] < 8.1);
    const { path } = rrtConnect([1, 1], [9, 1], { ...options, valid: padded });
    const tight = optimize(path!, padded, 0.5, seeded(5));
    for (let i = 1; i < tight.length; i++) expect(segmentValid(tight[i - 1], tight[i], valid, 0.5)).toBe(true);
    // The shortest way: up to the wall's top corner, across it, and down.
    const best = 2 * Math.hypot(3, 7) + 2;
    expect(pathLength(tight)).toBeLessThan(best * 1.06);
    expect(pathLength(tight)).toBeLessThanOrEqual(pathLength(shortcut(path!, padded, 0.5, seeded(4))));
  });

  it('rounds the corners of a path pulled tight with clearance, staying clear', () => {
    const roomy = (q: Pose) => q.every((v) => v >= 0 && v <= 10) && !(q[0] > 3.5 && q[0] < 6.5 && q[1] < 8.5);
    const { path } = rrtConnect([1, 1], [9, 1], { ...options, valid: roomy });
    const tight = optimize(path!, roomy, 0.5, seeded(5));
    const smooth = round(tight, valid, 0.5);
    expect(smooth[0]).toEqual([1, 1]);
    expect(smooth[smooth.length - 1]).toEqual([9, 1]);
    for (let i = 1; i < smooth.length; i++) expect(segmentValid(smooth[i - 1], smooth[i], valid, 0.5)).toBe(true);
    // No sharp turn anywhere: neighbouring segments within a few degrees of each other.
    const heading = (i: number) => Math.atan2(smooth[i][1] - smooth[i - 1][1], smooth[i][0] - smooth[i - 1][0]);
    for (let i = 2; i < smooth.length; i++) expect(Math.abs(heading(i) - heading(i - 1))).toBeLessThan((10 * Math.PI) / 180);
  });

  it('goes straight when nothing is in the way', () => {
    expect(rrtConnect([1, 1], [3, 9], options).path).toEqual([[1, 1], [3, 9]]);
  });
});

describe('pacing a move', () => {
  const limits = { speed: 2, accel: 4, lateral: 4, window: 0.05 };
  const line = (points: Pose[], spacing = 0.01) => {
    const total = pathLength(points);
    return Array.from({ length: Math.round(total / spacing) + 1 }, (_, i) => poseAlong(points, (i * total) / Math.round(total / spacing)));
  };

  it('speeds up, cruises and slows down along a straight line (a trapezoid)', () => {
    const { duration, along } = pace(line([[0, 0], [4, 0]]), limits);
    // 0.5 s up to 2/s over 0.5, 1.5 s cruising 3, 0.5 s down over 0.5.
    expect(duration).toBeCloseTo(2.5, 1);
    expect(along(duration)).toBeCloseTo(4, 6);
    expect(along(0.25)).toBeCloseTo(0.125, 1);
    expect((along(1.26) - along(1.24)) / 0.02).toBeCloseTo(2, 1);
  });

  it('slows for a sharp corner, and takes longer than without one', () => {
    const corner = pace(line([[0, 0], [2, 0], [2, 2]]), limits);
    const straight = pace(line([[0, 0], [4, 0]]), limits);
    expect(corner.duration).toBeGreaterThan(straight.duration + 0.3);
    // Passing the corner (2 along) slowly.
    let t = 0;
    while (corner.along(t) < 2) t += 0.001;
    expect((corner.along(t + 0.01) - corner.along(t - 0.01)) / 0.02).toBeLessThan(0.5);
  });
});

describe('velocity profiles', () => {
  it.each(PROFILES.map((p) => [p.id, p] as const))('%s runs the whole move, its speed averaging 1', (_, profile) => {
    expect(profile.position(0)).toBeCloseTo(0, 9);
    expect(profile.position(1)).toBeCloseTo(1, 9);
    // Speed is the position's slope.
    for (const t of [0.1, 0.3, 0.5, 0.8]) expect((profile.position(t + 1e-6) - profile.position(t - 1e-6)) / 2e-6).toBeCloseTo(profile.velocity(t), 3);
  });
});
