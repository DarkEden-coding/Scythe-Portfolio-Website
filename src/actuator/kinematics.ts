// Gear train of the actuator: motor -> sun gear -> 3 planets in a fixed ring -> carrier, and the
// gearbox stacks: each stage's carrier drives the next stage's sun. Tooth counts were measured
// from the CAD (module 1.2 mm).

export const SUN_TEETH = 19;
export const PLANET_TEETH = 29;
export const RING_TEETH = SUN_TEETH + 2 * PLANET_TEETH; // 77

/** Motor turns per carrier turn for one stage: 1 + ring / sun. */
export const REDUCTION = 1 + RING_TEETH / SUN_TEETH;

/** The reduction of `stages` stacked stages as shown on the page, without the ": 1". */
export function ratioText(stages: number): string {
  const ratio = REDUCTION ** stages;
  return ratio.toFixed(ratio < 100 ? 2 : 0);
}

export interface StageAngles {
  /** Ring segment, fixed but turned so its screws line up with the stage below. */
  ring: number;
  /** Sun gear, driven by the motor (first stage) or the stage below's carrier. */
  sun: number;
  carrier: number;
  /** Each planet's spin about its own pin, measured in the carrier's frame. */
  planetSpin: number;
}

export interface TrainAngles {
  /** Rotor and motor adapter. */
  motor: number;
  stages: StageAngles[];
  /** End connector: the last stage's carrier. */
  output: number;
  /** End cap, turned to line up with the last stage's ring. */
  cap: number;
}

/** Angles (radians) of one stage for a given sun angle, with its ring held still at `ring`. */
export function stageAngles(sun: number, ring = 0): StageAngles {
  // Seen from the ring the stage is an ordinary planetary: the carrier turns 1/REDUCTION of the sun.
  const carrier = ring + (sun - ring) / REDUCTION;
  // Relative to the carrier the sun turns (sun - carrier); the planets mesh with it externally.
  const planetSpin = -(SUN_TEETH / PLANET_TEETH) * (sun - carrier);
  return { ring, sun, carrier, planetSpin };
}

export interface TrainInput {
  motor: number;
  stageCount: number;
  /** How far each stage's ring is turned from the one below. */
  ringTurn: number;
  cap: number;
}

/** Angles of every moving body, each stage's carrier driving the next stage's sun. */
export function trainAngles({ motor, stageCount, ringTurn, cap }: TrainInput): TrainAngles {
  const stages: StageAngles[] = [];
  let sun = motor;
  for (let i = 0; i < stageCount; i++) {
    stages.push(stageAngles(sun, i * ringTurn));
    sun = stages[i].carrier;
  }
  return { motor, stages, output: stages[stageCount - 1].carrier, cap };
}

/**
 * Ball-cage angle relative to the inner race, given the outer race's angle relative to the inner
 * race: the balls roll without slipping, so the cage follows at (1 + d/D) / 2 of it.
 */
export function cageTurn(outerRelative: number, ballDiameter: number, pitchDiameter: number): number {
  return (outerRelative * (1 + ballDiameter / pitchDiameter)) / 2;
}
