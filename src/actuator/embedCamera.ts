import { type Box3, Matrix4, Quaternion, Sphere, Vector3 } from 'three';
import type { ViewerArea, ViewerCamera } from './embed.ts';
import { Spring } from './spring.ts';
import type { Stage } from './stage.ts';

// The embedded view's camera and the site's (see embed.ts): reporting it, drawing from the site's,
// and keeping the model inside the page's area. Shared by the actuator and the machine viewer.

/** The view's camera as the page takes it (see ViewerCamera), with the floor at `floorY`. */
export function viewerCamera(stage: Stage, floorY: number): ViewerCamera {
  const { camera, controls } = stage;
  const p = camera.projectionMatrix.elements;
  const aspect = p[5] / p[0];
  return {
    eye: [camera.position.x, camera.position.y - floorY, camera.position.z],
    target: [controls.target.x, controls.target.y - floorY, controls.target.z],
    focal: p[5],
    shift: [-p[8] * aspect, -p[9]],
  };
}

const keptPosition = new Vector3();
const keptQuaternion = new Quaternion();
const keptProjection = new Matrix4();
const lookAt = new Vector3();
const sphere = new Sphere();

/**
 * Runs `render` with the camera at `from` (see ViewerCamera; the floor at `floorY`, the model
 * within `bounds`), then puts the camera back.
 */
export function drawFrom(stage: Stage, from: ViewerCamera, floorY: number, bounds: Box3, render: () => void): void {
  const { camera } = stage;
  keptPosition.copy(camera.position);
  keptQuaternion.copy(camera.quaternion);
  keptProjection.copy(camera.projectionMatrix);
  camera.position.set(from.eye[0], from.eye[1] + floorY, from.eye[2]);
  camera.lookAt(lookAt.set(from.target[0], from.target[1] + floorY, from.target[2]));
  camera.updateMatrixWorld();
  // From far off the model is a speck: the depth range only needs to hold it.
  bounds.getBoundingSphere(sphere);
  const distance = camera.position.distanceTo(sphere.center);
  const near = Math.max(1, distance - 2 * sphere.radius), far = distance + 4 * sphere.radius;
  // The inverse of viewerCamera's lens.
  const aspect = camera.projectionMatrix.elements[5] / camera.projectionMatrix.elements[0];
  camera.projectionMatrix.set(
    from.focal / aspect, 0, -from.shift[0] / aspect, 0,
    0, from.focal, -from.shift[1], 0,
    0, 0, -(far + near) / (far - near), (-2 * far * near) / (far - near),
    0, 0, -1, 0,
  );
  camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert();
  render();
  camera.position.copy(keptPosition);
  camera.quaternion.copy(keptQuaternion);
  camera.projectionMatrix.copy(keptProjection);
  camera.projectionMatrixInverse.copy(keptProjection).invert();
  camera.updateMatrixWorld();
}

/**
 * Embedded, the model keeps to the page's area whichever way it is turned: the camera's distance
 * fits the model's bounding sphere into it, easing when the area changes. `fill`: share of the
 * area (its smaller side) the sphere spans.
 */
export class AreaFit {
  private readonly fitted = new Spring(0, 0.5);
  private fittedYet = false;
  private readonly sphere = new Sphere();

  constructor(private readonly fill: number) {}

  /** Fit afresh next time: jump to the fit and centre the view on the model. */
  restart(): void {
    this.fittedYet = false;
  }

  /** Carry on easing from the camera's current distance. */
  reset(distance: number): void {
    this.fitted.reset(distance);
  }

  /** Moves the camera to fit `bounds` (last frame's) into `area` (null: the whole frame). */
  update(stage: Stage, bounds: Box3, area: ViewerArea | null, dt: number): void {
    bounds.getBoundingSphere(this.sphere);
    const half = (Math.min(area?.width ?? innerWidth, area?.height ?? innerHeight) * this.fill) / 2;
    // A sphere of radius r at distance d spans focal · r / √(d² − r²) pixels from the centre.
    const goal = (this.sphere.radius * Math.hypot(stage.focalLength, half)) / half;
    const { camera, controls } = stage;
    if (!this.fittedYet) {
      this.fittedYet = true;
      this.fitted.reset(goal);
      controls.target.copy(this.sphere.center);
    }
    const offset = camera.position.clone().sub(controls.target).normalize();
    camera.position.copy(controls.target).addScaledVector(offset, this.fitted.update(goal, dt));
  }
}
