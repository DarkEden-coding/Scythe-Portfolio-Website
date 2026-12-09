// Hidden parts dissolve away and shown ones dissolve back in (see cadMaterial.ts), where they
// stand, so nothing passes through anything else. Shared by the actuator and the machine viewer.

/**
 * Each part takes `AWAY_TIME` seconds, easing in and out on a fixed curve rather than a spring, so
 * it ends on time instead of lingering, and a group's parts start up to `AWAY_STAGGER` apart.
 */
const AWAY_TIME = 0.6;
const AWAY_STAGGER = 0.45;

/**
 * How far a part has dissolved away (0 whole, 1 gone), as its group is hidden or shown: `time` runs
 * evenly from 0 to 1, `value` eases in and out with it, and `wait` holds it until its turn.
 */
export interface Away {
  time: number;
  value: number;
  wait: number;
}

export const whole = (): Away => ({ time: 0, value: 0, wait: 0 });

/**
 * Staggers a group being hidden (`visible` false) or shown: parts go one after another, the highest
 * first, and come back the lowest first. `heights`: each part's height, in `aways`' order.
 */
export function staggerAway(aways: Away[], heights: number[], visible: boolean): void {
  const [low, high] = [Math.min(...heights), Math.max(...heights)];
  aways.forEach((away, i) => {
    const rise = (heights[i] - low) / Math.max(high - low, 1e-6);
    away.wait = AWAY_STAGGER * (visible ? rise : 1 - rise);
  });
}

/** Steps a part's dissolve on towards gone (`hidden`) or whole; false if it was already there. */
export function stepAway(away: Away, hidden: boolean, dt: number): boolean {
  const target = hidden ? 1 : 0;
  if (away.time === target) return false;
  away.wait -= dt;
  if (away.wait > 0) return false;
  const step = dt / AWAY_TIME;
  away.time = target ? Math.min(1, away.time + step) : Math.max(0, away.time - step);
  away.value = away.time * away.time * (3 - 2 * away.time);
  return true;
}
