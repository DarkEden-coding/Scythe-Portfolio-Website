import { Box3, Matrix4, PerspectiveCamera, Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { fitDistance } from './fit.ts';

describe('fitDistance', () => {
  it('brings the box just inside the area, touching one edge', () => {
    const box = new Box3(new Vector3(-150, -40, -60), new Vector3(170, 60, 60));
    const centre = box.getCenter(new Vector3());
    const direction = new Vector3(0.3, 0.4, 1).normalize();
    const [width, height] = [900, 700];
    const camera = new PerspectiveCamera(32, width / height, 1, 5000);
    const focal = height / 2 / Math.tan((camera.fov * Math.PI) / 360);

    const distance = fitDistance(box, centre, direction, focal, width, height);
    camera.position.copy(centre).addScaledVector(direction, distance);
    camera.lookAt(centre);
    camera.updateMatrixWorld();

    // Every corner on screen, in pixels from the centre, and the widest one at the edge.
    const toScreen = new Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    let reach = 0;
    for (let i = 0; i < 8; i++) {
      const p = new Vector3(i & 1 ? box.max.x : box.min.x, i & 2 ? box.max.y : box.min.y, i & 4 ? box.max.z : box.min.z);
      p.applyMatrix4(toScreen);
      reach = Math.max(reach, Math.abs(p.x), Math.abs(p.y));
    }
    expect(reach).toBeCloseTo(1, 3);
  });
});
