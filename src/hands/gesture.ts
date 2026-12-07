// The pure parts of hand control: when a hand is pinching, where the pinch is, and how far a
// hand's movement turns the cube.
//
// Positions are in "frame widths": x across the camera frame from 0 to 1, y down it scaled by the
// same unit (0 to height/width), so a movement turns the cube as much up as across.

export interface Point {
  x: number;
  y: number;
}

/** A landmark as MediaPipe gives it. */
export interface Landmark {
  x: number;
  y: number;
  z: number;
}

const WRIST = 0, THUMB_TIP = 4, INDEX_KNUCKLE = 5, INDEX_DIP = 7, INDEX_TIP = 8, MIDDLE_KNUCKLE = 9, PINKY_KNUCKLE = 17;

// How closed the pinch is, from the image landmarks: the thumb tip's distance to the index tip (or
// the joint below it, which the tracker often puts nearer when the tips touch), over the hand's
// size. The hand's size is the longer of the palm's length and its width (scaled to match), so a
// palm tipped toward or away from the camera, which shortens one of them, doesn't shrink it.
// About 1 with the hand open, under 0.2 with the tips touching.
//
// The thresholds were tuned on two minutes of recorded, labelled hands (capture.html), moving
// still, fast, tilted and near and far. A blurred, fast-moving open hand can read low for a frame,
// so it grabs only after two low frames in a row. A pinch held still often reads 0.4–0.6 for a
// moment; letting go at 0.8 rode those out best (7 dropped grabs on the recording), but felt stuck
// while opening the hand, so it lets go at 0.55 and three frames in a row (15 dropped grabs).
// Against the first thresholds (0.33 to grab, 0.5 to let go, one frame each) that's 3 false grabs
// rather than 21, and 15 dropped grabs rather than 39.
export const PINCH_START = 0.2;
export const PINCH_END = 0.55;
const GRAB_FRAMES = 2; // frames in a row below PINCH_START before a pinch grabs
const RELEASE_FRAMES = 3; // frames in a row above PINCH_END before it lets go

/** How closed the pinch is, in hand sizes. `aspect` is the frame's height over width. */
export function pinchRatio(image: Landmark[], aspect: number): number {
  const d = (a: number, b: number) => Math.hypot(image[a].x - image[b].x, (image[a].y - image[b].y) * aspect);
  const size = Math.max(d(WRIST, MIDDLE_KNUCKLE), d(INDEX_KNUCKLE, PINKY_KNUCKLE) * 1.4);
  return Math.min(d(THUMB_TIP, INDEX_TIP), d(THUMB_TIP, INDEX_DIP)) / Math.max(1e-6, size);
}

/** Between the thumb and index tips, in frame widths. `aspect` is the frame's height over width. */
export function pinchPoint(image: Landmark[], aspect: number): Point {
  const a = image[THUMB_TIP], b = image[INDEX_TIP];
  return { x: (a.x + b.x) / 2, y: ((a.y + b.y) / 2) * aspect };
}

/** Whether a hand is pinching: a few frames below PINCH_START start it, a few above PINCH_END end it. */
export class Pinch {
  pinched = false;
  ratio = 1; // the latest, for the preview
  private run = 0; // frames in a row past the threshold that would change `pinched`

  /** Takes the latest pinchRatio; returns whether the hand is pinching now. */
  update(ratio: number): boolean {
    this.ratio = ratio;
    const crossing = this.pinched ? ratio > PINCH_END : ratio < PINCH_START;
    this.run = crossing ? this.run + 1 : 0;
    if (this.run >= (this.pinched ? RELEASE_FRAMES : GRAB_FRAMES)) {
      this.pinched = !this.pinched;
      this.run = 0;
    }
    return this.pinched;
  }
}

// A third of the frame's width turns the cube half a turn. OrbitCamera turns 0.006 rad per CSS
// pixel of drag, so that's π / 0.006 ≈ 524 px per third of a frame.
export const DRAG_PX_PER_FRAME = (3 * Math.PI) / 0.006;

/**
 * The mouse drag, in CSS pixels, for a hand moving dx, dy frame widths. The camera sees the hand
 * mirrored, so a hand moving to its owner's right moves left in the frame: x flips, and the cube
 * turns as under a mouse dragged right.
 */
export function handToDrag(dx: number, dy: number): Point {
  return { x: -dx * DRAG_PX_PER_FRAME, y: dy * DRAG_PX_PER_FRAME };
}

/**
 * Pairs this frame's hands with last frame's, nearest first: for each new point, the index of the
 * old one it continues, or null for a new hand. Points further than `reach` apart don't pair.
 */
export function matchHands(prev: Point[], next: Point[], reach: number): (number | null)[] {
  const pairs: { i: number; j: number; d: number }[] = [];
  next.forEach((n, j) => prev.forEach((p, i) => pairs.push({ i, j, d: Math.hypot(n.x - p.x, n.y - p.y) })));
  pairs.sort((a, b) => a.d - b.d);
  const match: (number | null)[] = next.map(() => null);
  const taken = new Set<number>();
  for (const { i, j, d } of pairs) {
    if (d > reach || taken.has(i) || match[j] !== null) continue;
    match[j] = i;
    taken.add(i);
  }
  return match;
}

