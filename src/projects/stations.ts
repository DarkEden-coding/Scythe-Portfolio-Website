// Where each project sits in the cube: which baked cube, which part of its volume, how far the
// cube has grown, and where the camera looks from. Keyed by project id (see content.ts).

export interface Station {
  preset: number; // index into PRESETS
  move: [number, number, number]; // the part of the volume in the box, as a fraction per axis
  lambda: number; // chaos threshold the cube grows to here, e-folds per second
  yaw: number;
  pitch: number;
  distance: number;
  bore?: number; // the bore's radius here, box units (default BORE, scene.ts); 0 for none
  dive?: true; // once there, the camera goes on down the bore to the project's live view, standing on a voxel (main.ts)
}

// Each looks at a different face of the box, a little off square, from close enough that the
// voxels fill the screen around the bore.
export const STATIONS: Record<string, Station> = {
  'spaghetti-detection': { preset: 0, move: [0.5, 0.5, 0.5], lambda: 1.3, yaw: 0.14, pitch: 0.1, distance: 2.3 },
  'cone-perception': { preset: 0, move: [0.82, 0.3, 0.64], lambda: 2.3, yaw: 1.68, pitch: 0.16, distance: 2.3 },
  eagleeye: { preset: 2, move: [0.2, 0.62, 0.4], lambda: 1.2, yaw: 3.26, pitch: -0.08, distance: 2.3 },
  aerie: { preset: 1, move: [0.3, 0.7, 0.2], lambda: 1.7, yaw: 2.4, pitch: 0.3, distance: 2.3 },
  mutual: { preset: 2, move: [0.6, 0.12, 0.85], lambda: 2.0, yaw: -1.44, pitch: 0.14, distance: 2.3 },
  'slop-block': { preset: 4, move: [0.38, 0.44, 0.1], lambda: 1.5, yaw: 0.5, pitch: 1.15, distance: 2.4 },
  dripstamp: { preset: 4, move: [0.7, 0.8, 0.55], lambda: 2.2, yaw: -2.5, pitch: 0.6, distance: 2.4 },
  // No bore: the actuator stands in a gap the cube leaves open by itself, found from here.
  actuator: { preset: 3, move: [0.45, 0.35, 0.7], lambda: 1.6, yaw: -0.62, pitch: 0.22, distance: 2.3, bore: 0, dive: true },
  'frc-2026-robot': { preset: 1, move: [0.72, 0.4, 0.62], lambda: 1.9, yaw: -0.95, pitch: -0.12, distance: 2.3 },
  'corexy-printer': { preset: 3, move: [0.25, 0.68, 0.3], lambda: 1.4, yaw: 1.05, pitch: 0.42, distance: 2.3 },
  arm: { preset: 4, move: [0.25, 0.65, 0.75], lambda: 1.6, yaw: 2.9, pitch: 0.3, distance: 2.3, bore: 0, dive: true },
  printer: { preset: 1, move: [0.62, 0.4, 0.55], lambda: 1.6, yaw: 0.95, pitch: 0.28, distance: 2.3, bore: 0, dive: true },
};
