import { type Box3, Vector3 } from 'three';

const Y = new Vector3(0, 1, 0);
const corner = new Vector3();
const right = new Vector3();
const up = new Vector3();

/**
 * Camera distance from `centre`, looking back along `direction` (unit, from the centre towards the
 * camera), at which every corner of `box` lands inside a `width` × `height` pixel area centred on
 * the view, for a camera with focal length `focal` pixels.
 */
export function fitDistance(box: Box3, centre: Vector3, direction: Vector3, focal: number, width: number, height: number): number {
  right.crossVectors(Y, direction).normalize();
  up.crossVectors(direction, right);
  let distance = 0;
  for (let i = 0; i < 8; i++) {
    corner.set(i & 1 ? box.max.x : box.min.x, i & 2 ? box.max.y : box.min.y, i & 4 ? box.max.z : box.min.z).sub(centre);
    // A corner `toward` closer to the camera than the centre sits at depth distance - toward.
    const toward = corner.dot(direction);
    distance = Math.max(
      distance,
      toward + (Math.abs(corner.dot(right)) * focal) / (width / 2),
      toward + (Math.abs(corner.dot(up)) * focal) / (height / 2),
    );
  }
  return distance;
}
