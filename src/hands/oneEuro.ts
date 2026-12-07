// The One Euro filter (Casiez, Roussel and Vogel, CHI 2012): a low-pass filter whose cutoff rises
// with speed, so a still hand doesn't jitter and a moving one doesn't lag much.

export class OneEuro {
  private value: number | null = null;
  private speed = 0;
  private time = 0;

  /** `minCutoff` in Hz at rest; `beta` raises it per unit of speed (units per second). */
  constructor(private readonly minCutoff: number, private readonly beta: number, private readonly speedCutoff = 1) {}

  /** Filters `x`, sampled at `t` seconds. */
  filter(x: number, t: number): number {
    if (this.value === null || t <= this.time) {
      this.value ??= x;
      this.time = t;
      return this.value;
    }
    const dt = t - this.time;
    this.time = t;
    this.speed += alpha(this.speedCutoff, dt) * ((x - this.value) / dt - this.speed);
    const cutoff = this.minCutoff + this.beta * Math.abs(this.speed);
    this.value += alpha(cutoff, dt) * (x - this.value);
    return this.value;
  }
}

/** The smoothing factor for an exponential filter with this cutoff, `dt` seconds per sample. */
function alpha(cutoff: number, dt: number): number {
  const tau = 1 / (2 * Math.PI * cutoff);
  return 1 / (1 + tau / dt);
}
