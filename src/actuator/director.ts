import { Box3, Vector3 } from 'three';
import { fitDistance } from './fit.ts';
import { Spring, SpringVector } from './spring.ts';
import type { Stage } from './stage.ts';

/** A camera pose: where it looks, the direction back to the camera (unit) and the distance. */
export interface Pose {
  target: Vector3;
  direction: Vector3;
  distance: number;
}

/** Roughly how long the camera takes to reach a new pose, and to make room for the card, seconds. */
const MOVE_TIME = 0.55;
const SHIFT_TIME = 0.5;
/** Share of the free area the parts may fill, across and up. */
const FILL = [0.84, 0.78];
/** Gap kept between the card and the parts, CSS pixels. */
const GAP = 24;

/**
 * Moves the camera for the explainer: it fits the parts on show into the space beside the tour
 * card, from each chapter's direction, and afterwards flies back to the normal view. Dragging or
 * zooming hands the camera back to the viewer until the next chapter.
 */
export class Director {
  /** 'tour' frames the parts, 'home' returns to the normal view, 'off' leaves the camera alone. */
  mode: 'off' | 'tour' | 'home' = 'off';
  /** Set to move the view's centre straight to where the next update wants it, without easing. */
  jumpShift = false;
  private held = false;
  /** The camera's pose, each part on a spring so moves ease in and out. */
  private readonly target = new SpringVector(MOVE_TIME);
  private readonly direction = new SpringVector(MOVE_TIME);
  private readonly distance = new Spring(0, MOVE_TIME);
  private readonly wanted: Pose = { target: new Vector3(), direction: new Vector3(), distance: 0 };
  private readonly shift = { x: new Spring(0, SHIFT_TIME), y: new Spring(0, SHIFT_TIME) };
  private readonly centre = new Vector3();
  private readonly scratch = new Vector3();

  constructor(private readonly stage: Stage) {
    stage.controls.addEventListener('start', () => {
      this.held = true;
      if (this.mode === 'home') this.mode = 'off';
    });
  }

  /** Frame the parts on show from `azimuth` (degrees, from the front towards the right) and `elevation`. */
  frame(azimuth: number, elevation: number): void {
    const a = (azimuth * Math.PI) / 180;
    const e = (elevation * Math.PI) / 180;
    this.wanted.direction.set(Math.cos(e) * Math.sin(a), Math.sin(e), Math.cos(e) * Math.cos(a));
    this.start('tour');
  }

  /** Fly back to the normal view (see `update`'s `home`). */
  goHome(): void {
    this.start('home');
  }

  /**
   * Call every frame. `shown` bounds the parts on show, `card` is the tour card (or null when it is
   * closed), `home` the normal view's pose and `area` where the model goes outside the explainer
   * (null: the middle of the window).
   */
  update(dt: number, shown: Box3, card: DOMRect | null, home: Pose, area: DOMRect | null = null): void {
    const { innerWidth: w, innerHeight: h } = window;
    // Free area beside the card: to its right on wide screens, above it on narrow ones.
    let wantShift = { x: 0, y: 0 };
    let [freeW, freeH] = [w, h];
    if (!card && area) {
      wantShift = { x: area.x + area.width / 2 - w / 2, y: area.y + area.height / 2 - h / 2 };
      [freeW, freeH] = [area.width, area.height];
    } else if (card) {
      if (card.width < w * 0.6) {
        wantShift = { x: card.right / 2, y: 0 };
        freeW = w - card.right - GAP;
      } else {
        wantShift = { x: 0, y: (card.top - h) / 2 };
        freeH = card.top - GAP;
      }
    }
    if (this.jumpShift) {
      this.jumpShift = false;
      this.shift.x.reset(wantShift.x);
      this.shift.y.reset(wantShift.y);
    }
    this.stage.setViewShift(this.shift.x.update(wantShift.x, dt), this.shift.y.update(wantShift.y, dt));

    if (this.mode === 'off' || this.held) return;
    if (this.mode === 'tour') {
      shown.getCenter(this.centre);
      this.wanted.target.copy(this.centre);
      const focal = this.stage.focalLength;
      this.wanted.distance = fitDistance(shown, this.centre, this.wanted.direction, focal, freeW * FILL[0], freeH * FILL[1]);
    } else {
      this.wanted.target.copy(home.target);
      this.wanted.direction.copy(home.direction);
      this.wanted.distance = home.distance;
    }
    const { wanted } = this;
    const target = this.target.update(wanted.target, dt);
    const direction = this.direction.update(wanted.direction, dt);
    const distance = this.distance.update(wanted.distance, dt);
    const { camera, controls } = this.stage;
    controls.target.copy(target);
    camera.position.copy(target).addScaledVector(this.scratch.copy(direction).normalize(), distance);

    const settled =
      target.distanceTo(wanted.target) < 0.5 &&
      direction.distanceTo(wanted.direction) < 0.002 &&
      Math.abs(distance - wanted.distance) < 0.5 &&
      this.target.velocity.length() + Math.abs(this.distance.velocity) < 1 &&
      Math.abs(this.shift.x.value - wantShift.x) + Math.abs(this.shift.y.value - wantShift.y) < 0.5;
    if (this.mode === 'home' && settled) this.mode = 'off';
  }

  /**
   * Head for a new pose. Mid-move the camera keeps its speed into the next one; after the viewer
   * has moved it (or when it was idle) it starts from where it is, at rest.
   */
  private start(mode: 'tour' | 'home'): void {
    const moving = this.mode !== 'off' && !this.held;
    this.mode = mode;
    this.held = false;
    if (moving) return;
    const { camera, controls } = this.stage;
    const offset = this.scratch.copy(camera.position).sub(controls.target);
    this.target.reset(controls.target);
    this.distance.reset(offset.length());
    this.direction.reset(offset.normalize());
  }
}
