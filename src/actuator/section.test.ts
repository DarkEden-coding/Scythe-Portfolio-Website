import { PerspectiveCamera, Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { Section } from './section.ts';

function sectionFacing(mode: Section['mode']): Section {
  const section = new Section();
  section.mode = mode;
  section.angle = Math.PI / 4; // camera looking in from +X +Z
  section.snap();
  const camera = new PerspectiveCamera();
  camera.position.set(100, 50, 100);
  camera.lookAt(0, 0, 0);
  camera.updateMatrixWorld();
  section.update(camera);
  return section;
}

describe('section cut', () => {
  it('opens out from nothing and closes before another cut opens', () => {
    const section = sectionFacing('off');
    const camera = new PerspectiveCamera();
    const inWedge = new Vector3(10, 5, 10);
    section.mode = 'quarter';
    section.update(camera);
    expect(section.removes(inWedge)).toBe(false);
    for (let i = 0; i < 120; i++) section.animate(1 / 60);
    section.update(camera);
    expect(section.removes(inWedge)).toBe(true);

    // Switching to the top cut: the wedge shuts before the top cut comes in.
    section.mode = 'top';
    section.ceiling = 60;
    section.height = 30;
    let topSeen = false;
    for (let i = 0; i < 240; i++) {
      section.animate(1 / 60);
      section.update(camera);
      const top = section.clippingPlanes.length === 1 && section.clippingPlanes[0].normal.y < -0.99;
      if (top) topSeen = true;
      else expect(topSeen).toBe(false);
    }
    expect(section.removes(new Vector3(-20, 31, 5))).toBe(true);
  });

  it('removes the quarter facing the camera and nothing else', () => {
    const section = sectionFacing('quarter');
    expect(section.removes(new Vector3(10, 5, 10))).toBe(true);
    expect(section.removes(new Vector3(10, 5, -5))).toBe(false);
    expect(section.removes(new Vector3(-5, 5, 10))).toBe(false);
    expect(section.removes(new Vector3(-10, 5, -10))).toBe(false);
  });

  it('removes the whole half facing the camera', () => {
    const section = sectionFacing('half');
    expect(section.removes(new Vector3(10, 5, -5))).toBe(true);
    expect(section.removes(new Vector3(-10, 5, -10))).toBe(false);
  });

  it('removes everything above the top-down cut', () => {
    const section = sectionFacing('top');
    section.height = 30;
    section.update(new PerspectiveCamera());
    expect(section.removes(new Vector3(-20, 31, 5))).toBe(true);
    expect(section.removes(new Vector3(20, 29, -5))).toBe(false);
  });

  it('keeps everything when off and tells the shaders so', () => {
    const section = sectionFacing('off');
    expect(section.removes(new Vector3(10, 5, 10))).toBe(false);
    expect(section.uniforms.uSectionCount.value).toBe(0);
  });
});
