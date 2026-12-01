import { describe, expect, it } from 'vitest';
import type { ViewerCamera } from '../actuator/embed.ts';
import { diveCamera, diveReveal, diveSun, type Stand, toModel } from './diveCamera.ts';
import { orbitBasis } from './orbitCamera.ts';
import { cross, sub } from './vec.ts';

const station = orbitBasis(-0.62, 0.22, 2.3);
const lens = { focal: 1.6, shift: [0, -0.07] as [number, number] };
const stand: Stand = { top: [-0.28, -0.04, 0.3], turn: Math.PI / 2, scale: 0.001, sun: [0, 1, 0] };
const viewer: ViewerCamera = { eye: [0, 70, 120], target: [0, 30, 0], focal: 2.14, shift: [0.04, 0.02] };

describe('diveCamera', () => {
  it('moves and turns together before locking onto the actuator', () => {
    const target: Stand['top'] = [-0.28, -0.01, 0.3];
    expect(diveCamera(0, stand, viewer, station, lens)).toEqual({ basis: station, ...lens });
    for (const t of [0.025, 0.1, 0.25]) {
      const { eye, forward } = diveCamera(t, stand, viewer, station, lens).basis;
      expect(eye).not.toEqual(station.eye);
      expect(forward).not.toEqual(station.forward);
      expect(Math.hypot(...cross(sub(target, eye), forward))).toBeGreaterThan(1e-3);
    }

    for (const t of [0.5, 0.75, 0.95]) {
      const { eye, forward } = diveCamera(t, stand, viewer, station, lens).basis;
      expect(eye).not.toEqual(station.eye);
      const direction = sub(target, eye);
      expect(Math.hypot(...cross(direction, forward))).toBeLessThan(1e-10);
      expect(direction.reduce((dot, component, i) => dot + component * forward[i], 0)).toBeGreaterThan(0);
    }
  });

  it('arrives at the live camera with the same lens', () => {
    const { basis, focal, shift } = diveCamera(1, stand, viewer, station, lens);
    expect(basis.eye[0]).toBeCloseTo(-0.16);
    expect(basis.eye[1]).toBeCloseTo(0.03);
    expect(basis.eye[2]).toBeCloseTo(0.3);
    expect(focal).toBeCloseTo(viewer.focal);
    shift.forEach((value, i) => expect(value).toBeCloseTo(viewer.shift[i]));
  });

  it('takes the cube camera back into the model\'s space', () => {
    const { basis } = diveCamera(1, stand, viewer, station, lens);
    toModel(stand, sub(basis.eye, stand.top), stand.scale).forEach((value, i) => expect(value).toBeCloseTo(viewer.eye[i]));
  });

  it('turns the sun round to the stand\'s on the way down', () => {
    const usual = orbitBasis(-0.62, 0.22, 2.3).up;
    expect(diveSun(0, usual, stand)).toEqual(usual);
    expect(diveSun(1, usual, stand)).toEqual(stand.sun);
  });

  it('tightens focus during the approach and shows the model all the way down', () => {
    expect(diveCamera(0.25, stand, viewer, station, lens).focus).toBeUndefined();
    const focus = [0.5, 0.75, 1].map(t => diveCamera(t, stand, viewer, station, lens).focus!);
    expect(focus[0].distance).toBeGreaterThan(focus[1].distance);
    expect(focus[1].distance).toBeGreaterThan(focus[2].distance);
    expect(focus[0].strength).toBeLessThan(focus[1].strength);
    expect(focus[2].strength).toBe(1);
    expect(diveReveal(0)).toBe(0);
    expect(diveReveal(0.06)).toBeCloseTo(0.5);
    expect(diveReveal(0.2)).toBe(1);
  });
});
