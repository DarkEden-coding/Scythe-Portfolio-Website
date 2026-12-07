import { describe, expect, it } from 'vitest';
import { DRAG_PX_PER_FRAME, handToDrag, matchHands, Pinch, PINCH_END, PINCH_START, pinchRatio, type Landmark } from './gesture.ts';
import { HandControl, type GrabCamera } from './handControl.ts';
import type { TrackedHand } from './tracker.worker.ts';

describe('Pinch', () => {
  it('starts below one threshold and ends only above the other', () => {
    const pinch = new Pinch();
    const between = (PINCH_START + PINCH_END) / 2;
    expect(pinch.update(between)).toBe(false); // not yet closed enough to start
    expect(pinch.update(PINCH_START - 0.01)).toBe(false); // one low frame might be a blurred open hand
    expect(pinch.update(PINCH_START - 0.01)).toBe(true);
    expect(pinch.update(between)).toBe(true); // jitter around the start line doesn't let go
    expect(pinch.update(PINCH_END + 0.01)).toBe(true); // nor do a couple of open frames
    expect(pinch.update(PINCH_END + 0.01)).toBe(true);
    expect(pinch.update(PINCH_END + 0.01)).toBe(false);
    expect(pinch.update(between)).toBe(false);
  });

  it('measures the pinch in hand sizes, so a nearer hand reads the same', () => {
    const near = hand({ x: 0.5, y: 0.5 }, 0.2, 0.2);
    const far = hand({ x: 0.5, y: 0.5 }, 0.2, 0.1);
    expect(pinchRatio(near.image, 1)).toBeCloseTo(0.2);
    expect(pinchRatio(far.image, 1)).toBeCloseTo(0.2);
  });
});

describe('handToDrag', () => {
  it('turns half a turn for a third of the frame, mirrored across', () => {
    const drag = handToDrag(-1 / 3, 0); // the hand moves to its owner's right
    expect(drag.x).toBeGreaterThan(0); // a mouse drag to the right
    expect(drag.x * 0.006).toBeCloseTo(Math.PI); // OrbitCamera's radians per pixel
    expect(handToDrag(0, 0.1).y).toBeCloseTo(0.1 * DRAG_PX_PER_FRAME); // down drags down
  });
});

describe('matchHands', () => {
  it('pairs each hand with the nearest one from the last frame', () => {
    const prev = [{ x: 0.2, y: 0.3 }, { x: 0.8, y: 0.3 }];
    expect(matchHands(prev, [{ x: 0.78, y: 0.31 }, { x: 0.22, y: 0.3 }], 0.25)).toEqual([1, 0]);
    expect(matchHands(prev, [{ x: 0.5, y: 0.7 }], 0.25)).toEqual([null]);
  });
});

describe('HandControl', () => {
  it('grabs on a pinch, drags as the hand moves, and releases when it opens', () => {
    const camera = new FakeCamera();
    const control = new HandControl(camera, () => {});
    let now = 0;
    const send = (point: { x: number; y: number }, pinch: number) => {
      now += 40;
      control.onFrame({ hands: [hand(point, pinch)], aspect: 1, time: now, ms: 0 }, now);
      for (let i = 0; i < 3; i++) control.step((now += 16)); // a few animation frames
    };

    send({ x: 0.5, y: 0.5 }, 1);
    expect(camera.log).toEqual([]);
    send({ x: 0.5, y: 0.5 }, 0.1);
    send({ x: 0.5, y: 0.5 }, 0.1);
    expect(camera.log).toEqual(['grab']);
    for (let i = 1; i <= 20; i++) send({ x: 0.5 - i * 0.02, y: 0.5 }, 0.1); // to the owner's right
    expect(camera.dx).toBeGreaterThan(0);
    for (let i = 0; i < 3; i++) send({ x: 0.1, y: 0.5 }, 1);
    expect(camera.log.at(-1)).toBe('release');
  });

  it('presses what a pinch starts over, instead of grabbing', () => {
    const camera = new FakeCamera();
    const pressed: number[][] = [];
    const control = new HandControl(camera, () => {}, (x, y) => (pressed.push([x, y]), true));
    for (const t of [40, 80]) control.onFrame({ hands: [hand({ x: 0.7, y: 0.2 }, 0.1)], aspect: 1, time: t, ms: 0 }, t);
    expect(camera.log).toEqual([]);
    expect(pressed).toHaveLength(1);
    expect(pressed[0][0]).toBeCloseTo(0.3); // mirrored, as the user sees it
    expect(pressed[0][1]).toBeCloseTo(0.2);
  });

  it('ignores a pinch while the camera holds still, until it is let go', () => {
    const camera = new FakeCamera();
    camera.still = true;
    const control = new HandControl(camera, () => {});
    for (const t of [40, 80]) control.onFrame({ hands: [hand({ x: 0.5, y: 0.5 }, 0.1)], aspect: 1, time: t, ms: 0 }, t);
    camera.still = false;
    control.onFrame({ hands: [hand({ x: 0.4, y: 0.5 }, 0.1)], aspect: 1, time: 120, ms: 0 }, 120);
    control.step(160);
    expect(camera.log).toEqual([]);
  });
});

class FakeCamera implements GrabCamera {
  log: string[] = [];
  still = false;
  dx = 0;
  grab() {
    if (this.still) return false;
    this.log.push('grab');
    return true;
  }
  moveGrab(dx: number) { this.dx += dx; }
  release() { this.log.push('release'); }
}

/** A hand whose pinch point is at `at`, with the tips `pinch` hand sizes apart. */
function hand(at: { x: number; y: number }, pinch: number, size = 0.1): TrackedHand {
  const points = (scale: number, origin: { x: number; y: number }): Landmark[] => {
    const lm = Array.from({ length: 21 }, () => ({ x: origin.x, y: origin.y + scale, z: 0 }));
    lm[0] = { x: origin.x, y: origin.y + scale, z: 0 }; // wrist, a hand size below the knuckle
    lm[9] = { x: origin.x, y: origin.y, z: 0 };
    lm[4] = { x: origin.x - (pinch * scale) / 2, y: origin.y, z: 0 };
    lm[8] = { x: origin.x + (pinch * scale) / 2, y: origin.y, z: 0 };
    return lm;
  };
  return { image: points(size, at), world: points(size, { x: 0, y: 0 }) };
}
