import type { Tier } from './assembly.ts';

// The gearbox stacks: every stage is 20 mm tall, and the end cap and output sit on the last one.
// When a stage is added the stack above lifts clear, the new stage slides in from the side part
// by part, and everything settles down together. Removing a stage plays the same in reverse.

export const STAGE_HEIGHT = 20;
export const MAX_STAGES = 4;
/** Printed parts in the base and top, plus the seven printed parts of every stage. */
export const PRINTED_PARTS = { fixed: 6, perStage: 7 };
/**
 * A ring segment's screw holes and its inserts are 45° apart, so each stage sits turned 45° from
 * the one below to screw into its inserts. The end cap turns with the last ring.
 */
export const STAGE_TURN = Math.PI / 4;
/** Extra spacing between stages at full explode, mm. */
export const STAGE_EXPLODE = 60;
/** How far above its place a stage slides in, so it clears the stage below. */
const HOVER = 45;
/** The stack above hovers this much higher still, leaving room for the new stage to slide under it. */
const TOP_CLEAR = 30;
const SLIDE = 220;
/** Later parts of a stage start sliding this much later, as a fraction of the animation. */
const STAGGER = 0.12;

const clamp01 = (x: number) => Math.min(1, Math.max(0, x));
const smooth = (from: number, to: number, x: number) => {
  const t = clamp01((x - from) / (to - from));
  return t * t * (3 - 2 * t);
};

/**
 * How far stage `stage` (0-based) has arrived for the animated stage count `shown`: 0 is gone,
 * 1 is in place. While `shown` goes from 1 to 2 the second stage arrives.
 */
export function arrival(stage: number, shown: number): number {
  return stage === 0 ? 1 : clamp01(shown - stage);
}

/** End cap angle for the animated stage count: it turns 45° per stage while hovering clear. */
export function capTurn(shown: number): number {
  let turn = 0;
  for (let k = 1; k < MAX_STAGES; k++) turn += STAGE_TURN * smooth(0.35, 0.7, arrival(k, shown));
  return turn;
}

/**
 * End connector angle: the last carrier's, easing over to the new last carrier while a stage is
 * added or removed. Its coupling onto the carrier repeats every half turn, so it never swings more
 * than a quarter turn.
 */
export function outputTurn(carriers: number[], shown: number): number {
  const lower = Math.max(1, Math.floor(shown));
  const upper = Math.min(carriers.length, Math.ceil(shown));
  const from = carriers[lower - 1];
  const half = Math.PI;
  const gap = ((((carriers[upper - 1] - from) % half) + half * 1.5) % half) - half / 2;
  return from + gap * smooth(0.35, 0.7, shown - lower);
}

export interface StackOffset {
  /** Along the axis. */
  lift: number;
  /** Sideways, towards the viewer's right. */
  slide: number;
}

/**
 * Offset of a part from its first-stage position. `order` (0..1) staggers the parts of a stage:
 * 0 arrives first. `explode` is 0..1.
 */
export function stackOffset(tier: Tier, stage: number, order: number, shown: number, explode: number): StackOffset {
  const pitch = STAGE_HEIGHT + STAGE_EXPLODE * explode;
  if (tier === 'base') return { lift: 0, slide: 0 };
  if (tier === 'top') {
    let lift = 0;
    for (let k = 1; k < MAX_STAGES; k++) {
      const p = arrival(k, shown);
      lift += pitch * smooth(0, 0.35, p) + (HOVER + TOP_CLEAR) * (smooth(0, 0.35, p) - smooth(0.7, 1, p));
    }
    return { lift, slide: 0 };
  }
  const p = arrival(stage, shown);
  const delay = STAGGER * order;
  return {
    lift: stage * pitch + HOVER * (1 - smooth(0.7, 1, p)),
    slide: SLIDE * (1 - smooth(0.3 + delay, 0.6 + delay, p)),
  };
}
