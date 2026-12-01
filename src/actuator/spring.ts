import { Vector3 } from 'three';

/**
 * One step of a critically damped spring from `value` (moving at `velocity`) towards `target`: it
 * picks up speed gradually, slows down into the target and doesn't overshoot, and if the target
 * moves it carries its speed over instead of jerking. `smoothTime` is roughly how long it takes to
 * arrive, seconds. Returns the new value and velocity.
 */
export function springStep(value: number, velocity: number, target: number, smoothTime: number, dt: number): [number, number] {
  const omega = 2 / smoothTime;
  const x = omega * dt;
  // Exact enough approximation of exp(-x) for the decay over one step (as Unity's SmoothDamp).
  const decay = 1 / (1 + x + 0.48 * x * x + 0.235 * x * x * x);
  const offset = value - target;
  const temp = (velocity + omega * offset) * dt;
  return [target + (offset + temp) * decay, (velocity - omega * temp) * decay];
}

/** A number following its target on a spring (see `springStep`). */
export class Spring {
  velocity = 0;

  constructor(
    public value: number,
    public smoothTime: number,
  ) {}

  update(target: number, dt: number): number {
    [this.value, this.velocity] = springStep(this.value, this.velocity, target, this.smoothTime, dt);
    return this.value;
  }

  /** Jump to `value`, at rest. */
  reset(value: number): void {
    this.value = value;
    this.velocity = 0;
  }
}

/** A vector following its target on a spring, each component on its own. */
export class SpringVector {
  readonly value = new Vector3();
  readonly velocity = new Vector3();

  constructor(public smoothTime: number) {}

  update(target: Vector3, dt: number): Vector3 {
    for (const axis of ['x', 'y', 'z'] as const) {
      [this.value[axis], this.velocity[axis]] = springStep(this.value[axis], this.velocity[axis], target[axis], this.smoothTime, dt);
    }
    return this.value;
  }

  /** Jump to `value`, at rest. */
  reset(value: Vector3): void {
    this.value.copy(value);
    this.velocity.set(0, 0, 0);
  }
}
