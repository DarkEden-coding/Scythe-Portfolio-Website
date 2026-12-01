import { type Camera, Vector2, Vector3 } from 'three';
import { springStep } from './spring.ts';
import type { PartTarget } from './actuator.ts';
import type { PickImage } from './stage.ts';

/** A label on the view with a leader line to each part it names. */
export interface Callout {
  text: string;
  target: PartTarget;
}

/** What the callouts need from the rest of the viewer each frame. */
export interface CalloutScene {
  camera: Camera;
  /** World points on the parts a callout names (at most a few). */
  anchors(callout: Callout): Vector3[];
  /** Area to keep labels out of (the tour card), or null. */
  avoid: DOMRect | null;
}

const SVG = 'http://www.w3.org/2000/svg';
/** Seconds after a chapter starts before its first label shows, and between labels. */
const FIRST = 1.1;
const NEXT = 0.18;
/** Directions tried for each label, and how near and far from its parts it may sit, CSS pixels. */
const DIRECTIONS = 24;
const MIN_REACH = 28;
const MAX_REACH = 420;
const REACH_STEP = 6;
/** Gap kept between a label and the model, other labels, the card and the screen edges. */
const GAP = 8;
const MARGIN = 14;
const MAX_LINES = 4;
/**
 * Costs of a label's place, in pixels of line length: per pick cell of the model it covers, for
 * overlapping another label, the card or the screen edge, for each side past two the model hems
 * it in on, for crossing another label's line, for
 * a line through another label, for each unit it leans back towards the middle of the view, and
 * per step a shown label turns from its last direction, so it swings round gradually as its part
 * moves instead of jumping between two near-equal places.
 */
const COVER = 2;
const CLASH = 2000;
const ENCLOSED = 1000;
const CROSS = 250;
const BLOCK = 500;
const INWARD = 60;
const TURN = 40;
/** Roughly how long a label takes to catch up with its place, seconds. */
const LABEL_TIME = 0.2;
/**
 * A label whose place moves further than this, CSS pixels, fades out with its lines, moves and
 * fades back in (seconds out, and in), rather than sliding across the model.
 */
const JUMP = 80;
const FADE_OUT = 0.15;
const FADE_IN = 0.3;

interface Shown {
  callout: Callout;
  label: HTMLElement;
  lines: SVGPathElement[];
  dots: SVGCircleElement[];
  /** Label position (where its line meets it), pixels, following its place on a spring. */
  at: Vector2 | null;
  speed: Vector2;
  appearAt: number;
  on: boolean;
  /** Which of the `DIRECTIONS` it sits in from its parts (-1 not yet placed), and which way it runs. */
  direction: number;
  right: boolean;
  /** While moving a long way (see `JUMP`): when it has faded out, and when it has faded back in. */
  fadedOut: number;
  fadedIn: number;
}

/** A label placed this frame: its box and its lines (from each part to the label). */
interface Placed {
  box: DOMRect;
  lines: [Vector2, Vector2][];
}

/**
 * Labels that point at parts of the actuator: an SVG layer of leader lines and anchor dots under
 * HTML labels. They fade in one after another once a chapter's camera move has settled, follow
 * their parts as they turn or move, keep clear of each other and of the card, and report which one
 * the pointer is over.
 */
export class Callouts {
  /** The callout under the pointer, if any. */
  hovered: Callout | null = null;
  private shown: Shown[] = [];
  private time = 0;
  private readonly svg: SVGSVGElement;
  private readonly p = new Vector3();
  /** Where the model covers the screen, from the last pick, summed for quick box counts. */
  private cover: { width: number; height: number; scale: number; sums: Uint32Array } | null = null;
  /** Middle of the model on screen and roughly its radius, CSS pixels: labels lean away from it. */
  private readonly middle = new Vector2();
  private radius = 1;

  constructor(private readonly layer: HTMLElement) {
    this.svg = document.createElementNS(SVG, 'svg');
    layer.append(this.svg);
  }

  /** Replace the callouts (an empty list clears them). */
  show(callouts: Callout[]): void {
    for (const old of this.shown) {
      old.label.classList.remove('on');
      [...old.lines, ...old.dots].forEach((el) => el.classList.remove('on'));
      setTimeout(() => [old.label, ...old.lines, ...old.dots].forEach((el) => el.remove()), 400);
    }
    this.hovered = null;
    this.time = 0;
    this.shown = callouts.map((callout, i) => {
      const label = document.createElement('div');
      label.className = 'callout';
      label.textContent = callout.text;
      label.addEventListener('pointerenter', () => (this.hovered = callout));
      label.addEventListener('pointerleave', () => this.hovered === callout && (this.hovered = null));
      this.layer.append(label);
      const lines = Array.from({ length: MAX_LINES }, () => {
        const line = document.createElementNS(SVG, 'path');
        line.setAttribute('pathLength', '1');
        this.svg.append(line);
        return line;
      });
      const dots = Array.from({ length: MAX_LINES }, () => {
        const dot = document.createElementNS(SVG, 'circle');
        dot.setAttribute('r', '3.5');
        this.svg.append(dot);
        return dot;
      });
      return { callout, label, lines, dots, at: null, speed: new Vector2(), appearAt: FIRST + i * NEXT, on: false, direction: -1, right: true, fadedOut: 0, fadedIn: 0 };
    });
  }

  /** Take where the model is on screen from a pick (see Stage.pick), for keeping labels off it. */
  setPick(image: PickImage): void {
    const { width, height, scale, part } = image;
    // Summed-area table, top row first like the screen (the pick's rows run bottom first).
    const sums = new Uint32Array((width + 1) * (height + 1));
    for (let y = 0; y < height; y++) {
      let row = 0;
      for (let x = 0; x < width; x++) {
        row += part[(height - 1 - y) * width + x] > 0 ? 1 : 0;
        sums[(y + 1) * (width + 1) + x + 1] = sums[y * (width + 1) + x + 1] + row;
      }
    }
    this.cover = { width, height, scale, sums };
    let [count, sx, sy] = [0, 0, 0];
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        if (part[(height - 1 - y) * width + x] === 0) continue;
        count++;
        sx += x;
        sy += y;
      }
    }
    if (!count) return;
    this.middle.set(((sx / count + 0.5) * scale), ((sy / count + 0.5) * scale));
    this.radius = Math.sqrt(count / Math.PI) * scale;
  }

  /** Whether a callout is showing yet. */
  isOn(callout: Callout): boolean {
    return this.shown.some((s) => s.callout === callout && s.on);
  }

  update(dt: number, scene: CalloutScene): void {
    this.time += dt;
    const { innerWidth: w, innerHeight: h } = window;
    const placed: Placed[] = [];
    for (const s of this.shown) {
      // One dot for parts that sit together on screen (a bearing's races and cage).
      const anchors: Vector2[] = [];
      for (const a of scene.anchors(s.callout)) {
        const point = this.toScreen(a, scene.camera, w, h, new Vector2());
        const onScreen = point.x > 0 && point.y > 0 && point.x < w && point.y < h;
        if (onScreen && anchors.length < MAX_LINES && anchors.every((b) => b.distanceTo(point) > 14)) anchors.push(point);
      }
      const visible = anchors.length > 0 && this.time >= s.appearAt;
      s.on = visible;
      const hot = this.hovered === s.callout;
      s.label.classList.toggle('on', visible);
      s.label.classList.toggle('hot', hot);
      s.lines.forEach((line, i) => line.classList.toggle('on', visible && i < anchors.length));
      s.dots.forEach((dot, i) => {
        dot.classList.toggle('on', visible && i < anchors.length);
        dot.classList.toggle('hot', hot);
      });
      if (!anchors.length) continue;

      const spot = this.place(s, anchors, placed, scene.avoid, w, h);
      placed.push({ box: spot.box, lines: anchors.map((a) => [a, spot.at]) });
      if (!s.at || s.direction < 0) s.at = spot.at.clone();
      s.direction = spot.direction;
      if (visible && !s.fadedOut && s.at.distanceTo(spot.at) > JUMP) s.fadedOut = this.time + FADE_OUT;
      if (s.fadedOut && this.time >= s.fadedOut) {
        s.at.copy(spot.at);
        s.speed.set(0, 0);
        s.fadedOut = 0;
        s.fadedIn = this.time + FADE_IN;
      }
      if (!s.fadedOut) {
        s.right = spot.right;
        [s.at.x, s.speed.x] = springStep(s.at.x, s.speed.x, spot.at.x, LABEL_TIME, dt);
        [s.at.y, s.speed.y] = springStep(s.at.y, s.speed.y, spot.at.y, LABEL_TIME, dt);
      }
      for (const el of [s.label, ...s.lines]) {
        el.classList.toggle('away', s.fadedOut > 0);
        el.classList.toggle('back', this.time < s.fadedIn);
      }

      s.label.style.transform = `translate(${s.right ? s.at.x + 6 : s.at.x - 6 - s.label.offsetWidth}px, ${s.at.y - s.label.offsetHeight / 2}px)`;
      anchors.forEach((a, i) => {
        s.lines[i].setAttribute('d', `M${a.x.toFixed(1)},${a.y.toFixed(1)} L${s.at!.x.toFixed(1)},${s.at!.y.toFixed(1)}`);
        s.dots[i].setAttribute('cx', a.x.toFixed(1));
        s.dots[i].setAttribute('cy', a.y.toFixed(1));
      });
    }
  }

  /**
   * Where a label goes: in each direction from its parts, the nearest place clear of the model,
   * the labels already placed, the card and the screen edges; of those, the one with the shortest
   * lines that cross nothing, leaning away from the middle of the view.
   */
  private place(s: Shown, anchors: Vector2[], placed: Placed[], avoid: DOMRect | null, w: number, h: number) {
    const mean = anchors.reduce((sum, a) => sum.add(a), new Vector2()).divideScalar(anchors.length);
    // Away from the model's middle; parts near the middle are free to go any way.
    const outward = mean.clone().sub(this.middle);
    outward.setLength(Math.min(1, outward.length() / (this.radius / 2)));
    let best: { cost: number; at: Vector2; box: DOMRect; right: boolean; direction: number } | null = null;
    for (let direction = 0; direction < DIRECTIONS; direction++) {
      const angle = (direction / DIRECTIONS) * 2 * Math.PI;
      const u = new Vector2(Math.cos(angle), Math.sin(angle));
      const right = u.x > -1e-6;
      let spot = { at: mean, box: new DOMRect(), clutter: Infinity };
      for (let reach = MIN_REACH; reach <= MAX_REACH; reach += REACH_STEP) {
        const at = mean.clone().addScaledVector(u, reach);
        const box = this.labelBox(s.label, at, right);
        const clutter = this.clutter(box, placed, avoid, w, h);
        if (clutter < spot.clutter) spot = { at, box, clutter };
        if (clutter === 0) break;
      }
      const steps = Math.abs(direction - s.direction);
      let cost = spot.clutter + INWARD * (1 - u.dot(outward)) + (s.on && s.direction >= 0 ? TURN * Math.min(steps, DIRECTIONS - steps) : 0);
      for (const a of anchors) {
        cost += a.distanceTo(spot.at);
        for (const other of placed) {
          if (crossesBox(a, spot.at, other.box)) cost += BLOCK;
          for (const [b, c] of other.lines) if (crosses(a, spot.at, b, c)) cost += CROSS;
        }
      }
      for (const other of placed) for (const [b, c] of other.lines) if (crossesBox(b, c, spot.box)) cost += BLOCK;
      if (!best || cost < best.cost) best = { cost, at: spot.at, box: spot.box, right, direction };
    }
    return best!;
  }

  /** How badly a label box sits: on the model, another label, the card or off screen (0: clear). */
  private clutter(box: DOMRect, placed: Placed[], avoid: DOMRect | null, w: number, h: number): number {
    const overlaps = (r: DOMRect, gap: number) =>
      box.left < r.right + gap && box.right + gap > r.left && box.top < r.bottom + gap && box.bottom + gap > r.top;
    let clutter = 0;
    if (box.left < MARGIN || box.top < MARGIN || box.right > w - MARGIN || box.bottom > h - MARGIN) clutter += CLASH;
    if (avoid && overlaps(avoid, MARGIN)) clutter += CLASH;
    if (placed.some((p) => overlaps(p.box, GAP))) clutter += CLASH;
    if (this.cover) {
      const { width, height, scale, sums } = this.cover;
      const cell = (v: number, n: number) => Math.min(n, Math.max(0, Math.round(v / scale)));
      const [x0, x1] = [cell(box.left - GAP, width), cell(box.right + GAP, width)];
      const [y0, y1] = [cell(box.top - GAP, height), cell(box.bottom + GAP, height)];
      const count = (l: number, t: number, r: number, b: number) =>
        sums[b * (width + 1) + r] - sums[b * (width + 1) + l] - sums[t * (width + 1) + r] + sums[t * (width + 1) + l];
      clutter += COVER * count(x0, y0, x1, y1);
      // A label with the model beyond it on three or four sides is in a hole or notch in it.
      const sides = [count(0, y0, x0, y1), count(x1, y0, width, y1), count(x0, 0, x1, y0), count(x0, y1, x1, height)];
      clutter += ENCLOSED * Math.max(0, sides.filter((n) => n > 0).length - 2);
    }
    return clutter;
  }

  private toScreen(p: Vector3, camera: Camera, w: number, h: number, out: Vector2): Vector2 {
    this.p.copy(p).project(camera);
    return out.set(((this.p.x + 1) / 2) * w, ((1 - this.p.y) / 2) * h);
  }

  /** The label's box if its line meets it at `at`, the label running right (or left) from there. */
  private labelBox(label: HTMLElement, at: Vector2, right: boolean): DOMRect {
    const [lw, lh] = [label.offsetWidth + 6, label.offsetHeight];
    return new DOMRect(right ? at.x : at.x - lw, at.y - lh / 2, lw, lh);
  }
}

/** Whether segments ab and cd cross (touching ends don't count). */
function crosses(a: Vector2, b: Vector2, c: Vector2, d: Vector2): boolean {
  const side = (p: Vector2, q: Vector2, r: Vector2) => (q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x);
  return side(a, b, c) * side(a, b, d) < 0 && side(c, d, a) * side(c, d, b) < 0;
}

/** Whether segment ab passes through box `r`. */
function crossesBox(a: Vector2, b: Vector2, r: DOMRect): boolean {
  const inside = (p: Vector2) => p.x > r.left && p.x < r.right && p.y > r.top && p.y < r.bottom;
  if (inside(a) || inside(b)) return true;
  const corners = [new Vector2(r.left, r.top), new Vector2(r.right, r.top), new Vector2(r.right, r.bottom), new Vector2(r.left, r.bottom)];
  return corners.some((c, i) => crosses(a, b, c, corners[(i + 1) % 4]));
}
