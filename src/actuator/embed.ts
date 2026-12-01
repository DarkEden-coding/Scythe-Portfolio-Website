// The viewer inside the site's cube (projects/actuator/?embed, in an iframe over the cube; see
// src/projects/liveView.ts). The page draws both views in one animation frame. Explainer and
// readiness events still use messages between the two same-origin documents.

/** Messages from the page to the viewer. */
export type ToViewer =
  | { actuator: 'explain' }
  | { actuator: 'close' };

/** The part of the frame the model should sit in, CSS pixels. */
export interface ViewerArea {
  left: number;
  top: number;
  width: number;
  height: number;
}

export interface ViewerWindow extends Window {
  /**
   * Steps the view on, draws the model (unless `draw` is false: while the view is out of sight,
   * only its camera is wanted) and returns the camera for that frame. `light` sets the key light
   * and, while the page's camera is still on its way down to the model, the camera to draw from.
   */
  drawActuator?: (elapsed: number, area?: ViewerArea, draw?: boolean, light?: ViewerLight) => ViewerCamera;
}

/**
 * The viewer's camera, for the page to draw its cube from the same place: where it is and what it
 * looks at, in mm from the floor under the model's axis (the floor is the top of the voxel the model
 * stands on), and its lens as the cube's ray-cast takes it (focal length and centre shift, in half
 * frame heights; see RENDER_FS).
 */
export interface ViewerCamera {
  eye: [number, number, number];
  target: [number, number, number];
  focal: number;
  shift: [number, number];
}

/** What the page lights and sees the model with, in the viewer's own space (as ViewerCamera's). */
export interface ViewerLight {
  sun: [number, number, number]; // unit vector towards the cube's sun: the key light comes from there
  camera?: ViewerCamera; // draw from here instead of the view's own camera, which stays where it is
}

/** Messages from the viewer to the page. */
export type FromViewer =
  /** The first frame is up. `height`: the assembled model's, mm. */
  | { actuator: 'ready'; height: number }
  | { actuator: 'tour'; open: boolean }
  /** Escape pressed outside the explainer: the page closes the project. */
  | { actuator: 'escape' };

/** Calls `handle` with each message for the viewer from this site. */
export function listen<T extends ToViewer | FromViewer>(handle: (message: T) => void): void {
  window.addEventListener('message', (e: MessageEvent) => {
    if (e.origin === location.origin && typeof e.data?.actuator === 'string') handle(e.data as T);
  });
}
