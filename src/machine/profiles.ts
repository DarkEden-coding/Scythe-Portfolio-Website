// Velocity profiles for a move: how far along it the machine is (0..1) at a share of its time
// (0..1), and how fast it's going then, in moves per move-time.

export interface Profile {
  id: string;
  label: string;
  /** Share of the move done at share `t` of its time. */
  position(t: number): number;
  /** Speed at `t`, in moves per move-time (its average is 1). */
  velocity(t: number): number;
}

/** Trapezoid: share of the time spent speeding up, and again slowing down. */
const RAMP = 0.25;

const clamp = (t: number) => Math.min(1, Math.max(0, t));

export const LINEAR: Profile = {
  id: 'linear',
  label: 'Constant speed',
  position: (t) => clamp(t),
  velocity: (t) => (t >= 0 && t <= 1 ? 1 : 0),
};

/** Constant acceleration up to a cruise speed, then constant deceleration. */
export const TRAPEZOID: Profile = {
  id: 'trapezoid',
  label: 'Trapezoid',
  position(t) {
    t = clamp(t);
    const top = 1 / (1 - RAMP);
    if (t < RAMP) return (top * t * t) / (2 * RAMP);
    if (t > 1 - RAMP) return 1 - (top * (1 - t) ** 2) / (2 * RAMP);
    return top * (t - RAMP / 2);
  },
  velocity(t) {
    if (t < 0 || t > 1) return 0;
    const top = 1 / (1 - RAMP);
    return top * Math.min(1, t / RAMP, (1 - t) / RAMP);
  },
};

/** Minimum jerk: the quintic whose speed and acceleration are both zero at either end. */
export const S_CURVE: Profile = {
  id: 's-curve',
  label: 'S-curve',
  position(t) {
    t = clamp(t);
    return t * t * t * (10 + t * (-15 + 6 * t));
  },
  velocity(t) {
    if (t < 0 || t > 1) return 0;
    return 30 * t * t * (1 - t) * (1 - t);
  },
};

export const PROFILES = [LINEAR, TRAPEZOID, S_CURVE];
