import { describe, expect, it } from 'vitest';
import { PLANET_TEETH, REDUCTION, RING_TEETH, SUN_TEETH, cageTurn, stageAngles, trainAngles } from './kinematics.ts';

const TURN = 2 * Math.PI;

describe('planetary gear train', () => {
  it('reduces 77/19 + 1 = 5.05:1', () => {
    expect(REDUCTION).toBeCloseTo(96 / 19, 10);
  });

  it('keeps the planets meshed with the fixed ring', () => {
    // Pitch-line speed at the planet/ring contact, seen from the carrier, must match:
    // ring turns -carrier relative to the carrier, the planet turns planetSpin.
    const { carrier, planetSpin } = stageAngles(3.7);
    expect(planetSpin * PLANET_TEETH).toBeCloseTo(-carrier * RING_TEETH, 10);
  });

  it('keeps the planets meshed with the sun', () => {
    const { sun, carrier, planetSpin } = stageAngles(1.3);
    expect(planetSpin * PLANET_TEETH).toBeCloseTo(-(sun - carrier) * SUN_TEETH, 10);
  });

  it('keeps a turned ring meshed with its planets', () => {
    const ring = Math.PI / 4;
    const { carrier, planetSpin } = stageAngles(2.1, ring);
    expect(planetSpin * PLANET_TEETH).toBeCloseTo(-(carrier - ring) * RING_TEETH, 10);
  });

  it('multiplies the reduction for every stacked stage', () => {
    const { stages } = trainAngles({ motor: REDUCTION ** 3 * TURN, stageCount: 3, ringTurn: 0, cap: 0 });
    expect(stages[0].carrier).toBeCloseTo(REDUCTION ** 2 * TURN, 8);
    expect(stages[1].sun).toBe(stages[0].carrier);
    expect(stages[2].carrier).toBeCloseTo(TURN, 8);
  });

  it('runs a cage with a fixed outer race a little under half the inner race speed', () => {
    // Inner race turns +1, outer race stays: relative to the inner race the outer turns -1.
    const absolute = 1 + cageTurn(-1, 5.556, 69);
    expect(absolute).toBeGreaterThan(0.45);
    expect(absolute).toBeLessThan(0.5);
  });
});
