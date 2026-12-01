import { type BufferGeometry, LatheGeometry, Path, Shape, ShapeGeometry, Vector2 } from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

// M3 button head screws and M3 heat-set inserts, built procedurally. Sizes in mm.
// Local frame: axis +Y. A screw's head sits on y = 0 and its shank runs down to y = -length; an
// insert runs from y = 0 up to y = length.

// Button head: ISO 7380 height, but 5.2 mm across rather than 5.7 so it fits the 5.65 mm
// counterbores in the ring segment and end cap.
const HEAD_RADIUS = 2.6;
const HEAD_HEIGHT = 1.65;
/** Height of the short straight rim below the dome. */
const HEAD_RIM = 0.3;
/** Radius of the flat ring around the socket on top of the dome. */
const HEAD_TOP = 1.5;
const SOCKET_ACROSS_FLATS = 2;
const SOCKET_DEPTH = 1;
const THREAD_PITCH = 0.5;
// Kept just inside the 3 mm insert bore so the two never share a surface.
const THREAD_CREST = 1.45;
const THREAD_ROOT = 1.2;
/** Inserts sit in 5.05 mm holes; slightly smaller here so the surfaces don't touch. */
const INSERT_RADIUS = 2.45;
const INSERT_BORE = 1.5;
const SEGMENTS = 24;
const DOME_STEPS = 6;

const screwCache = new Map<number, BufferGeometry>();
const insertCache = new Map<number, BufferGeometry>();

/** Radius of the button head at height y above its underside (0 above the head). */
export function headRadius(y: number): number {
  if (y < 0 || y > HEAD_HEIGHT) return 0;
  if (y <= HEAD_RIM) return HEAD_RADIUS;
  const t = Math.asin((y - HEAD_RIM) / (HEAD_HEIGHT - HEAD_RIM));
  return HEAD_TOP + (HEAD_RADIUS - HEAD_TOP) * Math.cos(t);
}

export function screwGeometry(length: number): BufferGeometry {
  let geometry = screwCache.get(length);
  if (geometry) return geometry;
  // Shank (thread crests and roots as rings), then out under the head and over the dome.
  const profile = [new Vector2(0, -length), new Vector2(THREAD_ROOT - 0.2, -length)];
  for (let y = -length + 0.2; y < -THREAD_PITCH / 2; y += THREAD_PITCH) {
    profile.push(new Vector2(THREAD_ROOT, y), new Vector2(THREAD_CREST, y + THREAD_PITCH / 2));
  }
  profile.push(new Vector2(THREAD_ROOT, 0), new Vector2(HEAD_RADIUS, 0));
  for (let i = 0; i <= DOME_STEPS; i++) {
    const y = HEAD_RIM + ((HEAD_HEIGHT - HEAD_RIM) * Math.sin((i / DOME_STEPS) * (Math.PI / 2)));
    profile.push(new Vector2(headRadius(y), y));
  }
  const dome = new LatheGeometry(profile, SEGMENTS);
  // Flat ring on top with the hex socket opening, then the socket itself: a six-sided lathe
  // with its corners on the opening's corners.
  const corner = SOCKET_ACROSS_FLATS / Math.sqrt(3);
  const ring = new Shape().absarc(0, 0, HEAD_TOP, 0, Math.PI * 2, false);
  const hex = new Path();
  for (let i = 0; i <= 6; i++) {
    // Lathe vertices sit at (sin a, cos a) in x, z; the shape's y becomes -z when laid flat.
    const a = (i * Math.PI) / 3;
    if (i === 0) hex.moveTo(corner * Math.sin(a), -corner * Math.cos(a));
    else hex.lineTo(corner * Math.sin(a), -corner * Math.cos(a));
  }
  ring.holes.push(hex);
  const top = new ShapeGeometry(ring, SEGMENTS / 2);
  top.rotateX(-Math.PI / 2).translate(0, HEAD_HEIGHT, 0);
  const socket = new LatheGeometry(
    [
      new Vector2(corner, HEAD_HEIGHT),
      new Vector2(corner, HEAD_HEIGHT - SOCKET_DEPTH),
      new Vector2(0, HEAD_HEIGHT - SOCKET_DEPTH - 0.3),
    ],
    6,
  );
  geometry = mergeGeometries([dome.toNonIndexed(), top.toNonIndexed(), socket.toNonIndexed()]);
  screwCache.set(length, geometry);
  return geometry;
}

export function insertGeometry(length: number): BufferGeometry {
  let geometry = insertCache.get(length);
  if (geometry) return geometry;
  // A hollow brass sleeve with two bands and a groove between them.
  const groove = INSERT_RADIUS - 0.25;
  const profile = [
    new Vector2(INSERT_BORE, 0),
    new Vector2(INSERT_RADIUS - 0.15, 0),
    new Vector2(INSERT_RADIUS, 0.15),
    new Vector2(INSERT_RADIUS, length * 0.4),
    new Vector2(groove, length * 0.45),
    new Vector2(groove, length * 0.55),
    new Vector2(INSERT_RADIUS, length * 0.6),
    new Vector2(INSERT_RADIUS, length - 0.15),
    new Vector2(INSERT_RADIUS - 0.15, length),
    new Vector2(INSERT_BORE, length),
    new Vector2(INSERT_BORE, 0),
  ];
  geometry = new LatheGeometry(profile, 32);
  insertCache.set(length, geometry);
  return geometry;
}
