// Turns the hands the tracker sees into camera drags. A pinch grabs the cube, moving the pinched
// hand turns it, and letting go leaves it spinning as a mouse drag would.
//
// The tracker sends 20–30 frames a second, slower than the page draws. Each hand's pinch point is
// smoothed (One Euro), then eased from where it was drawn to the new point over one tracker frame,
// and the camera is moved every animation frame, as a mouse moves it, so the drag and the spin it
// leaves match a mouse drag's.

import { handToDrag, matchHands, Pinch, pinchPoint, pinchRatio, type Point } from './gesture.ts';
import { OneEuro } from './oneEuro.ts';
import type { HandFrame } from './tracker.ts';

/** The part of OrbitCamera hands drive. */
export interface GrabCamera {
  grab(): boolean;
  moveGrab(dx: number, dy: number): void;
  release(): void;
}

/** A hand to draw: where it is over the view (0–1, as the user sees it), and whether it pinches. */
export interface HandCursor {
  x: number;
  y: number;
  pinched: boolean;
  ratio: number; // how closed the pinch is (see pinchRatio)
}

const LOST_AFTER = 250; // ms a hand can go unseen (a missed frame) before it lets go
const REACH = 0.25; // frame widths a hand can move between tracker frames and still be the same one
// One Euro settings, positions in frame widths: steady at rest, little lag at arm speed.
const MIN_CUTOFF = 1.5; // Hz
const BETA = 5;

interface Hand {
  pinch: Pinch;
  smoothX: OneEuro;
  smoothY: OneEuro;
  from: Point; // eased from here to `to` over one tracker frame, starting at `at`
  to: Point;
  at: number;
  shown: Point;
  seen: number; // when the tracker last saw it
}

export class HandControl {
  private hands: Hand[] = [];
  private readonly holding = new Set<Hand>(); // hands whose pinch has the camera
  private period = 40; // ms between tracker frames, averaged
  private lastFrame = -Infinity;
  private aspect = 0.75;

  /** `press` is offered each new pinch first, where it is over the view (as a HandCursor's x and
   * y); returning true, it has used it (as a click), and the pinch doesn't grab the cube. */
  constructor(
    private readonly camera: GrabCamera,
    private readonly draw: (cursors: HandCursor[]) => void,
    private readonly press: (x: number, y: number) => boolean = () => false,
  ) {}

  /** Takes the tracker's latest hands, which arrived at `now` (performance.now()). */
  onFrame(frame: HandFrame, now = performance.now()): void {
    if (this.lastFrame > -Infinity) this.period = clamp(this.period * 0.8 + (now - this.lastFrame) * 0.2, 16, 100);
    this.lastFrame = now;
    this.aspect = frame.aspect;
    const t = frame.time / 1000;
    const points = frame.hands.map(hand => pinchPoint(hand.image, frame.aspect));
    const match = matchHands(this.hands.map(hand => hand.to), points, REACH);
    const seen = frame.hands.map((tracked, j) => {
      const i = match[j];
      const hand = i === null ? newHand(points[j], now) : this.hands[i];
      const to = { x: hand.smoothX.filter(points[j].x, t), y: hand.smoothY.filter(points[j].y, t) };
      Object.assign(hand, { from: hand.shown, to, at: now, seen: now });
      this.pinch(hand, pinchRatio(tracked.image, frame.aspect));
      return hand;
    });
    const missing = this.hands.filter(hand => !seen.includes(hand));
    for (const hand of missing.filter(hand => now - hand.seen >= LOST_AFTER)) this.letGo(hand);
    this.hands = [...seen, ...missing.filter(hand => now - hand.seen < LOST_AFTER)];
  }

  /** Moves the eased points on and drives the camera with them. Call every animation frame. */
  step(now = performance.now()): void {
    const moved = new Map<Hand, Point>();
    for (const hand of this.hands) {
      const k = clamp((now - hand.at) / this.period, 0, 1);
      const shown = { x: hand.from.x + (hand.to.x - hand.from.x) * k, y: hand.from.y + (hand.to.y - hand.from.y) * k };
      moved.set(hand, { x: shown.x - hand.shown.x, y: shown.y - hand.shown.y });
      hand.shown = shown;
    }
    const holding = [...this.holding];
    if (holding.length === 1) {
      const delta = moved.get(holding[0])!;
      const drag = handToDrag(delta.x, delta.y);
      if (drag.x !== 0 || drag.y !== 0) this.camera.moveGrab(drag.x, drag.y); // as a mouse sends no move standing still
    }
    this.draw(this.hands.map(hand => ({ x: 1 - hand.shown.x, y: hand.shown.y / this.aspect, pinched: hand.pinch.pinched, ratio: hand.pinch.ratio })));
  }

  /** Lets go of everything, as when the camera is turned off. */
  clear(): void {
    for (const hand of this.hands) this.letGo(hand);
    this.hands = [];
    this.lastFrame = -Infinity;
    this.draw([]);
  }

  private pinch(hand: Hand, ratio: number): void {
    const was = hand.pinch.pinched;
    const pinched = hand.pinch.update(ratio);
    if (pinched && !was) {
      // A pinch over something pressable presses it. Otherwise it grabs the camera, unless that's
      // holding still (a pointer press is ignored then too, until it's let go).
      if (this.press(1 - hand.to.x, hand.to.y / this.aspect)) return;
      if (this.holding.size === 0 && this.camera.grab()) this.holding.add(hand);
    } else if (!pinched && was) {
      this.letGo(hand);
    }
  }

  private letGo(hand: Hand): void {
    if (!this.holding.delete(hand)) return;
    if (this.holding.size === 0) this.camera.release();
  }
}

function newHand(point: Point, now: number): Hand {
  return {
    pinch: new Pinch(),
    smoothX: new OneEuro(MIN_CUTOFF, BETA),
    smoothY: new OneEuro(MIN_CUTOFF, BETA),
    from: point, to: point, at: now, shown: point, seen: now,
  };
}

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
