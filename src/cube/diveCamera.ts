import type { ViewerCamera } from '../actuator/embed.ts';
import type { MacroFocus } from './macroFocus.ts';
import type { CameraBasis, V3 } from './orbitCamera.ts';
import { add, cross, normalize, scale, slerp, sub } from './vec.ts';

export interface Stand {
  top: V3; // middle of the voxel's top face, in box units
  turn: number; // rotation of the model about the vertical
  scale: number; // box units per mm of the model
  sun: V3; // unit vector towards the sun once down there, box space: through the opening above the voxel
}

type Lens = Pick<ViewerCamera, 'focal' | 'shift'>;
export type DiveView = Lens & { basis: CameraBasis; focus?: MacroFocus };

const AIM_LOCK = 0.42; // the placement point is on axis for the rest of the approach

/** Ease the turn toward the actuator during the approach, then hold it on axis. */
export function diveCamera(k: number, at: Stand, seen: ViewerCamera, from: CameraBasis, lens: Lens): DiveView {
  if (k === 0) return { basis: from, ...lens };

  const c = Math.cos(at.turn), s = Math.sin(at.turn);
  const toCube = ([x, y, z]: V3): V3 => add(at.top, scale([x * c + z * s, y, z * c - x * s], at.scale));
  const target = toCube(seen.target);
  const destination = toCube(seen.eye);
  const start = sub(from.eye, target), end = sub(destination, target);
  const dA = Math.hypot(...start), dB = Math.hypot(...end);
  let eye = destination;
  if (k < 1) {
    // Flight eases k at both ends. Temper the initial speed of the geometric approach.
    const travel = k * (0.45 + 0.55 * k);
    const way = slerp(scale(start, 1 / dA), scale(end, 1 / dB), travel);
    // Close in geometrically so the voxels grow steadily as the camera approaches.
    eye = add(target, scale(way, dA * (dB / dA) ** travel));
  }

  const toTarget = sub(target, eye);
  const distance = Math.hypot(...toTarget);
  const aim = scale(toTarget, 1 / distance);
  const forward = k < AIM_LOCK ? slerp(from.forward, aim, ramp(k, 0, AIM_LOCK)) : aim;
  const right = normalize(cross(forward, [0, 1, 0]));
  const mix = (a: number, b: number) => a + (b - a) * k;
  // Open up the aperture as the focus gets closer. Reverse the same curve when backing out.
  const strength = ramp(k, 0.25, 0.9) * Math.min(1, dB / distance);
  return {
    basis: { eye, forward, right, up: cross(right, forward) },
    focal: mix(lens.focal, seen.focal),
    shift: [mix(lens.shift[0], seen.shift[0]), mix(lens.shift[1], seen.shift[1])],
    focus: strength > 0 ? { distance, strength } : undefined,
  };
}

/** The model fades in as the camera sets off down to it, and is in sight all the way. */
export const diveReveal = (progress: number): number => ramp(progress, 0, 0.12);

/** Which way the sun shines from on the way down: from its usual place (`from`) round to the stand's. */
export const diveSun = (progress: number, from: V3, at: Stand): V3 => slerp(from, at.sun, ramp(progress, 0.05, 0.75));

/** A box-space direction or point (relative to the stand's top) in the model's own space (see ViewerCamera). */
export function toModel(at: Stand, [x, y, z]: V3, scaleBy = 1): V3 {
  const c = Math.cos(at.turn), s = Math.sin(at.turn);
  return [(x * c - z * s) / scaleBy, y / scaleBy, (x * s + z * c) / scaleBy];
}

function ramp(value: number, start: number, end: number): number {
  const t = Math.max(0, Math.min(1, (value - start) / (end - start)));
  return t * t * (3 - 2 * t);
}
