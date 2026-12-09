import { BoxGeometry, BufferAttribute, type BufferGeometry, Color, CylinderGeometry, Matrix4, Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { ARM_LOOKS, lookFor, marker, stepper } from './looks.ts';

/** How far a geometry's drawn vertices (through its index, if any) reach along `axis` from `from`, after `placement`. */
function reach(geometry: BufferGeometry, placement: Matrix4, from: Vector3, axis: Vector3): [number, number] {
  const position = geometry.getAttribute('position');
  const index = geometry.getIndex();
  let [lo, hi] = [Infinity, -Infinity];
  for (let i = 0; i < (index ? index.count : position.count); i++) {
    const t = new Vector3().fromBufferAttribute(position, index ? index.getX(i) : i).applyMatrix4(placement).sub(from).dot(axis);
    [lo, hi] = [Math.min(lo, t), Math.max(hi, t)];
  }
  return [lo, hi];
}

describe('part looks', () => {
  it('tells apart parts of one name by their CAD colour', () => {
    const bell = lookFor(ARM_LOOKS, 'Elbow actuator / Rotar (3)', new Color('#cb9a3b'));
    const magnets = lookFor(ARM_LOOKS, 'Elbow actuator / Rotar (1)', new Color('#000000'));
    expect(typeof bell !== 'function' && bell.metalness).toBe(1);
    expect(typeof magnets !== 'function' && magnets.metalness).toBe(0);
  });

  it('draws a marker along the rod, its tip on the tool point', () => {
    // A 120 mm rod, r 4.6, tilted, scaled 2× by its placement as a quantised mesh would be.
    const rod = new CylinderGeometry(2.3, 2.3, 60, 16).rotateZ(0.7);
    const placement = new Matrix4().makeScale(2, 2, 2).setPosition(10, 20, 30);
    const axis = new Vector3(0, 1, 0).applyAxisAngle(new Vector3(0, 0, 1), 0.7);
    // The tool point a little past the rod's end and off its axis, as the CAD's is.
    const tipEnd = axis.clone().multiplyScalar(60).add(new Vector3(10, 20, 30)).addScaledVector(axis, 1).add(new Vector3(0, 0, 3));
    const pieces = marker(rod, { placement, toolPoint: tipEnd });
    // The felt tip ends on the tool point, and the pen runs the rod's length back from it, along the rod.
    const [tipLow, tipHigh] = reach(pieces[0].geometry, placement, tipEnd, axis);
    expect(tipHigh).toBeCloseTo(0, 3);
    expect(tipLow).toBeGreaterThan(-6);
    const ends = pieces.map((p) => reach(p.geometry, placement, tipEnd, axis));
    expect(Math.min(...ends.map(([lo]) => lo))).toBeCloseTo(-120, 1);
  });

  it('cuts a stepper into black caps, laminations and a bright shaft', () => {
    // A 42 × 42 × 40 mm body along z with a 5 mm shaft 24 mm out of its front.
    const body = new BoxGeometry(42, 42, 40, 4, 4, 20);
    const shaft = new CylinderGeometry(2.5, 2.5, 24, 12).rotateX(Math.PI / 2).translate(0, 0, 32);
    const positions = [...body.toNonIndexed().getAttribute('position').array, ...shaft.toNonIndexed().getAttribute('position').array];
    const geometry = new BoxGeometry();
    geometry.setIndex(null);
    geometry.setAttribute('position', new BufferAttribute(new Float32Array(positions), 3));
    const pieces = stepper(geometry, { placement: new Matrix4() });
    expect(pieces).toHaveLength(3);
    const z = new Vector3(0, 0, 1);
    const [caps, laminations, shaftPiece] = pieces.map((p) => reach(p.geometry, new Matrix4(), new Vector3(), z));
    expect(shaftPiece[0]).toBeGreaterThanOrEqual(20);
    expect(laminations[0]).toBeGreaterThan(-20);
    expect(laminations[1]).toBeLessThan(20);
    expect(caps).toEqual([-20, 20]);
  });
});
