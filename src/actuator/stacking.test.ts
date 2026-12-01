import { describe, expect, it } from 'vitest';
import { STAGE_HEIGHT, STAGE_TURN, capTurn, outputTurn, stackOffset } from './stacking.ts';

describe('stacking stages', () => {
  it('puts every stage and the top in place once the count settles', () => {
    for (const shown of [1, 2, 3]) {
      for (let stage = 0; stage < shown; stage++) {
        expect(stackOffset('stage', stage, 0.5, shown, 0)).toEqual({ lift: stage * STAGE_HEIGHT, slide: 0 });
      }
      expect(stackOffset('top', 0, 0, shown, 0).lift).toBeCloseTo((shown - 1) * STAGE_HEIGHT, 10);
    }
  });

  it('keeps an arriving stage clear of the stage below and the top above while it slides in', () => {
    const shown = 1.45; // second stage mid-slide
    const arriving = stackOffset('stage', 1, 0, shown, 0);
    const top = stackOffset('top', 0, 0, shown, 0);
    expect(arriving.slide).toBeGreaterThan(0);
    expect(arriving.lift).toBeGreaterThan(STAGE_HEIGHT + 30);
    // Measured from where each would sit on the stage below: the gap left over the new stage.
    expect(top.lift - arriving.lift).toBeGreaterThan(20);
  });

  it('turns the end cap to line up with the last ring', () => {
    expect(capTurn(1)).toBe(0);
    expect(capTurn(3)).toBeCloseTo(2 * STAGE_TURN, 10);
  });

  it('couples the end connector to the last carrier, easing over by under a quarter turn', () => {
    const carriers = [10, 3.3];
    expect(outputTurn(carriers, 1)).toBe(10);
    expect(outputTurn(carriers, 2)).toBe(3.3);
    const settled = outputTurn(carriers, 1.99);
    expect(Math.abs(settled - 10)).toBeLessThanOrEqual(Math.PI / 2);
    // Lands on the new carrier's angle, give or take whole half turns of the coupling.
    const halfTurns = (settled - 3.3) / Math.PI;
    expect(halfTurns).toBeCloseTo(Math.round(halfTurns), 10);
  });

  it('never moves the motor end', () => {
    expect(stackOffset('base', 0, 0, 2.5, 1)).toEqual({ lift: 0, slide: 0 });
  });
});
