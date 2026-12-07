import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { OrbitCamera } from './orbitCamera.ts';

describe('OrbitCamera pan inertia', () => {
  beforeEach(() => vi.useFakeTimers({ toFake: ['performance'] }));
  afterEach(() => vi.useRealTimers());

  /** Pans right at 10 px per 16 ms, waits `pause` ms, lets go; returns how far it coasts after. */
  function throwPan(pause: number): number {
    const camera = new OrbitCamera({ yaw: 0, pitch: 0, distance: 4, minDistance: 2, maxDistance: 8, autoRotate: 0 });
    camera.panMode = true;
    let x = 0;
    camera.onPan = dx => { x += dx; };
    camera.grab();
    for (let i = 0; i < 10; i++) {
      vi.advanceTimersByTime(16);
      camera.moveGrab(10, 0);
    }
    vi.advanceTimersByTime(pause);
    camera.release();
    const thrown = x;
    for (let i = 0; i < 120; i++) camera.update(1 / 60);
    return x - thrown;
  }

  it('coasts on after a pan is let go mid-move, slowing to a stop', () => {
    const coast = throwPan(0);
    expect(coast).toBeGreaterThan(50); // about 600 px/s, fading over a second
    expect(coast).toBeLessThan(400);
  });

  it("doesn't coast once the pan had stopped before it was let go", () => {
    expect(throwPan(200)).toBe(0);
  });
});
