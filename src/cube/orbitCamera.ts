// Orbit camera around the origin: drag to rotate (with inertia), pinch or ctrl+wheel to zoom.
// With panMode (or shift held, which swaps), and with two fingers, drags go to onPan instead. Plain wheel is left alone so the
// page still scrolls over the canvas. The camera also leans a little toward the cursor, and a
// press that doesn't move counts as a tap.
//
// Presses can start on things laid over the canvas (the project screenshots), so a drag across
// one still turns the cube; `grabs` picks which. A press there that doesn't move stays theirs: it
// clicks them, and isn't a tap.
//
// grab, moveGrab and release drive the same one-pointer drag from elsewhere (hand tracking).

import { cross, normalize } from './vec.ts';

export type V3 = [number, number, number];

export interface CameraBasis {
  eye: V3;
  right: V3;
  up: V3;
  forward: V3;
}

export interface OrbitOptions {
  yaw: number;
  pitch: number;
  distance: number;
  minDistance: number;
  maxDistance: number;
  autoRotate: number; // radians per second while idle
}

export class OrbitCamera {
  yaw: number;
  pitch: number;
  distance: number;
  autoRotate: number;
  private readonly opts: OrbitOptions;
  private velocity = 0;
  private spin = 0; // current idle rotation, radians per second; works up to autoRotate
  private lastInput = -Infinity;
  private pointers = new Map<number, { x: number; y: number }>();
  private pinchStart = 0;
  private pinchDistance = 0;
  private lean = { x: 0, y: 0, tx: 0, ty: 0 };
  private pressMoved = 0;
  private pressTurned = false;
  private pressOnCanvas = false;
  private releasedAt = -Infinity;
  private grabbed = false; // a drag from grab() is under way
  private panVelocity = { x: 0, y: 0 }; // CSS px per second; a pan coasts on at this once let go
  private lastPan = -Infinity; // performance.now() of the last pan move
  onTap: (() => void) | null = null;
  /** Called with pointer movement in CSS pixels for pan drags. */
  onPan: ((dx: number, dy: number) => void) | null = null;
  /** One-pointer drags pan instead of rotate (shift swaps). */
  panMode = false;
  /** Hold the pose: presses, pinches and the lean toward the mouse are ignored, and a lean eases off. */
  still = false;

  constructor(opts: OrbitOptions) {
    this.opts = opts;
    this.yaw = opts.yaw;
    this.pitch = opts.pitch;
    this.distance = opts.distance;
    this.autoRotate = opts.autoRotate;
  }

  /** Listens for presses on `surface` that `grabs` says are the camera's, and leans toward the
   * mouse over `canvas`. */
  attach(canvas: HTMLElement, surface: HTMLElement, grabs: (target: Element) => boolean): void {
    surface.addEventListener('pointerdown', e => {
      if (this.still || !(e.target instanceof Element) || !grabs(e.target)) return;
      // Captured by what was pressed, so a drag off the page still ends, and a press that started
      // on a screenshot still clicks it.
      e.target.setPointerCapture(e.pointerId);
      this.pressOnCanvas = e.target === canvas;
      this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (this.pointers.size === 2) {
        this.pinchStart = this.spread();
        this.pinchDistance = this.distance;
      }
      this.press();
    });
    // The lean follows the mouse anywhere over the canvas, including over the project panels and
    // screenshots laid on top of it, which take its pointer events.
    document.addEventListener('pointermove', e => {
      if (e.pointerType !== 'mouse') return;
      const r = canvas.getBoundingClientRect();
      const x = (e.clientX - r.left) / r.width, y = (e.clientY - r.top) / r.height;
      const over = !this.still && x >= 0 && x <= 1 && y >= 0 && y <= 1;
      this.lean.tx = over ? x * 2 - 1 : 0;
      this.lean.ty = over ? y * 2 - 1 : 0;
    });
    document.documentElement.addEventListener('pointerleave', () => { this.lean.tx = 0; this.lean.ty = 0; });
    surface.addEventListener('pointermove', e => {
      const prev = this.pointers.get(e.pointerId);
      if (!prev) return;
      const dx = e.clientX - prev.x, dy = e.clientY - prev.y;
      this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (this.pointers.size === 2) {
        this.pressMoved += Math.abs(dx) + Math.abs(dy);
        this.zoomTo(this.pinchDistance * (this.pinchStart / Math.max(1, this.spread())));
        this.pan(dx / 2, dy / 2); // each finger moves the centre by half its own movement
        this.lastInput = performance.now();
      } else {
        this.drag(dx, dy, e.shiftKey);
      }
    });
    surface.addEventListener('pointerup', e => {
      if (!this.pointers.has(e.pointerId)) return;
      const wasSingle = this.pointers.size === 1;
      this.pointers.delete(e.pointerId);
      this.releasedAt = performance.now();
      if (this.pointers.size === 0) this.letPanGo();
      if (wasSingle && this.pressMoved < 6 && this.pressOnCanvas) this.onTap?.();
    });
    surface.addEventListener('pointercancel', e => this.pointers.delete(e.pointerId));
    canvas.addEventListener('wheel', e => {
      if (!e.ctrlKey || this.still) return; // trackpad pinch arrives as ctrl+wheel
      e.preventDefault();
      this.zoomTo(this.distance * Math.exp(e.deltaY * 0.01));
      this.lastInput = performance.now();
    }, { passive: false });
  }

  /** Starts a drag from outside the pointer events. Like a press, it stops the spin and pauses
   * the idle one. Returns false, and the drag is ignored, while the camera holds still. */
  grab(): boolean {
    if (this.still) return false;
    this.grabbed = true;
    this.press();
    return true;
  }

  /** Moves a drag from grab() by dx, dy CSS pixels, as a one-pointer drag would. */
  moveGrab(dx: number, dy: number): void {
    if (this.grabbed) this.drag(dx, dy, false);
  }

  /** Ends a drag from grab(), leaving its spin to fade as a pointer drag's does. */
  release(): void {
    this.grabbed = false;
    this.letPanGo();
  }

  /** Whether a press just ended in a drag, so the click that follows it isn't one. */
  get justDragged(): boolean {
    return this.pressMoved >= 6 && performance.now() - this.releasedAt < 300;
  }

  get dragging(): boolean {
    return this.pointers.size > 0 || this.grabbed;
  }

  /** A drag is turning the camera, or it is still spinning from one. Auto-rotate doesn't count. */
  get turning(): boolean {
    return (this.dragging && this.pressTurned) || Math.abs(this.velocity) > 0.0005;
  }

  update(dt: number): void {
    const k = 1 - Math.pow(0.02, dt); // ease toward the cursor over about a second
    this.lean.x = settle(this.lean.x + (this.lean.tx - this.lean.x) * k, this.lean.tx, LEAN_EPSILON);
    this.lean.y = settle(this.lean.y + (this.lean.ty - this.lean.y) * k, this.lean.ty, LEAN_EPSILON);
    if (this.dragging) return;
    this.coast(dt);
    this.yaw += this.velocity;
    this.velocity = settle(this.velocity * Math.pow(0.04, dt), 0, SPIN_EPSILON); // inertia fades in about a second
    // Idle, the spin builds up to autoRotate over about two seconds instead of starting at full speed.
    const idle = performance.now() - this.lastInput > 1500;
    this.spin = idle ? Math.min(this.autoRotate, this.spin + (this.autoRotate / 2) * dt) : 0;
    this.yaw += this.spin * dt;
  }

  basis(): CameraBasis {
    return orbitBasis(this.yaw - this.lean.x * 0.18, clamp(this.pitch + this.lean.y * 0.12, -1.35, 1.35), this.distance);
  }

  /** Drops any spin left over from the last drag, and the idle spin, which builds up again. */
  stop(): void {
    this.velocity = 0;
    this.panVelocity = { x: 0, y: 0 };
    this.spin = 0;
  }

  private press(): void {
    this.velocity = 0;
    this.panVelocity = { x: 0, y: 0 };
    this.pressMoved = 0;
    this.pressTurned = false;
    this.lastInput = performance.now();
  }

  /** One pointer's drag: pans in pan mode (shift swaps), turns otherwise. */
  private drag(dx: number, dy: number, shift: boolean): void {
    this.pressMoved += Math.abs(dx) + Math.abs(dy);
    if (this.onPan && shift !== this.panMode) {
      this.pan(dx, dy);
    } else {
      this.yaw -= dx * 0.006;
      this.velocity = -dx * 0.006;
      this.pitch = clamp(this.pitch + dy * 0.006, -1.35, 1.35);
      this.pressTurned = true;
    }
    this.lastInput = performance.now();
  }

  /** Pans, and keeps a smoothed speed for the pan to coast on at once let go. */
  private pan(dx: number, dy: number): void {
    const now = performance.now();
    const dt = (now - this.lastPan) / 1000;
    if (dt > PAN_STALE) this.panVelocity = { x: 0, y: 0 }; // a pan starting again, from rest
    if (dt > 0.001) {
      // Averaged over the last few moves: one move's speed jumps about with the events' timing.
      const k = Math.min(1, dt / 0.05);
      this.panVelocity.x += (clamp(dx / dt, -PAN_MAX, PAN_MAX) - this.panVelocity.x) * k;
      this.panVelocity.y += (clamp(dy / dt, -PAN_MAX, PAN_MAX) - this.panVelocity.y) * k;
    }
    this.lastPan = now;
    this.onPan?.(dx, dy);
  }

  /** At the end of a pan: one that had stopped before it was let go doesn't coast. */
  private letPanGo(): void {
    if ((performance.now() - this.lastPan) / 1000 > PAN_STALE) this.panVelocity = { x: 0, y: 0 };
  }

  /** Moves a let-go pan on, slowing to a stop over about a second as a let-go spin does. */
  private coast(dt: number): void {
    const v = this.panVelocity;
    if (v.x === 0 && v.y === 0) return;
    this.onPan?.(v.x * dt, v.y * dt);
    const fade = Math.pow(0.04, dt);
    v.x = settle(v.x * fade, 0, PAN_EPSILON);
    v.y = settle(v.y * fade, 0, PAN_EPSILON);
  }

  private zoomTo(d: number): void {
    this.distance = clamp(d, this.opts.minDistance, this.opts.maxDistance);
  }

  private spread(): number {
    const [a, b] = [...this.pointers.values()];
    return Math.hypot(a.x - b.x, a.y - b.y);
  }
}

/** The camera looking at the origin from a yaw and pitch, a distance away. */
export function orbitBasis(yaw: number, pitch: number, distance: number): CameraBasis {
  const cp = Math.cos(pitch);
  const eye: V3 = [distance * cp * Math.sin(yaw), distance * Math.sin(pitch), distance * cp * Math.cos(yaw)];
  const forward = normalize([-eye[0], -eye[1], -eye[2]]);
  const right = normalize(cross(forward, [0, 1, 0]));
  const up = cross(right, forward);
  return { eye, right, up, forward };
}

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

// Easing never quite arrives, so the camera would keep moving by invisible amounts for seconds,
// and the cube only stops casting rays once nothing moves (see freeze.ts). Within
// these the lean and the leftover spin snap to where they're heading: a lean of 1e-4 is 2e-5 rad of
// camera turn, a few hundredths of a pixel.
const LEAN_EPSILON = 1e-4;
const SPIN_EPSILON = 1e-6; // radians per frame
const PAN_EPSILON = 2; // CSS px per second: a pan coasting slower than this has stopped
const PAN_STALE = 0.08; // s without a pan move before letting go: it had stopped, so it doesn't coast
const PAN_MAX = 4000; // CSS px per second, so a hand tracker's jump can't fling the volume away
const settle = (v: number, goal: number, epsilon: number) => (Math.abs(v - goal) < epsilon ? goal : v);
