import { Camera, Matrix4, Plane, Vector3, Vector4, type Texture } from 'three';
import { Spring } from './spring.ts';

/** Off, a vertical cut through the axis (half or quarter), or a horizontal cut from the top down. */
export type SectionMode = 'off' | 'half' | 'quarter' | 'top';

/** How many clipping planes a cut uses. */
export function planeCount(mode: SectionMode): number {
  return mode === 'off' ? 0 : mode === 'quarter' ? 2 : 1;
}

/** Roughly how long a cut takes to open or close, seconds (see spring.ts). */
const OPEN_TIME = 0.28;
/** Below these a closing cut counts as closed: the wedge's half angle (radians), the top cut's travel. */
const CLOSED = { wedge: 0.01, lid: 0.004 };

/** A cut fully open: the wedge's half angle and how far the top-down cut has come in (0..1). */
function openCut(mode: SectionMode): [number, number] {
  return mode === 'half' ? [Math.PI / 2, 0] : mode === 'quarter' ? [Math.PI / 4, 0] : mode === 'top' ? [0, 1] : [0, 0];
}

/**
 * Section cut through the actuator axis, or across it at `height` (mode 'top'). The removed region is the intersection of the
 * negative sides of `planes` (three.js keeps the positive side), which is what
 * `clipIntersection = true` does for ordinary meshes. Toolpath beads and section caps read the
 * same planes in view space from `uniforms`.
 *
 * Cuts animate (`animate`): the half and quarter cuts open out from the axis as a wedge, 0° to 90°
 * or 180°, and the top-down cut slides in from beyond the top (`ceiling`) to its height. Changing
 * cut closes the old one before opening the new one.
 */
export class Section {
  readonly planes = [new Plane(), new Plane()];
  /** Planes handed to three.js materials; the array is mutated in place so materials see changes. */
  readonly clippingPlanes: Plane[] = [];
  readonly uniforms = {
    uSectionPlanes: { value: [new Vector4(), new Vector4()] },
    uSectionCount: { value: 0 },
    uViewToWorld: { value: new Matrix4() },
    /** Depth of the nearest front face per pixel, from Stage's pre-pass (see cadMaterial.ts). */
    uFrontDepth: { value: null as Texture | null },
    /** Which part that front face belongs to, from the same pre-pass. */
    uFrontPart: { value: null as Texture | null },
  };

  mode: SectionMode = 'quarter';
  /** Direction (radians, around the axis from +X towards +Z) the cut opens towards. */
  angle = Math.PI / 4;
  /** Height (mm along the axis) of the top-down cut; everything above it is removed. */
  height = 0;
  /** Where the top-down cut slides in from: just past the actuator's top (mm along the axis). */
  ceiling = 0;

  /** How far the cut is open: the wedge's half angle (radians), and the top cut's travel (0..1). */
  private readonly wedge = new Spring(0, OPEN_TIME);
  private readonly lid = new Spring(0, OPEN_TIME);

  private readonly viewPlane = new Plane();

  /**
   * The actuator's world matrix. The planes are set up around the actuator's axis in its own space
   * (`angle` and `height` too) and carried into the world by this.
   */
  readonly model = new Matrix4();

  /** Open the cut for `mode` and close any other, one at a time. Call every frame before `update`. */
  animate(dt: number): void {
    const [wedge, lid] = openCut(this.mode);
    // Close whichever cut isn't wanted first; open the wanted one once the other has shut.
    const wedgeShut = this.wedge.value < CLOSED.wedge;
    const lidShut = this.lid.value < CLOSED.lid;
    this.wedge.update(lidShut ? wedge : 0, dt);
    this.lid.update(wedgeShut ? lid : 0, dt);
    if (wedge === 0 && this.wedge.value < CLOSED.wedge) this.wedge.reset(0);
    if (lid === 0 && this.lid.value < CLOSED.lid) this.lid.reset(0);
  }

  /** Jump to `mode`'s cut, fully open. */
  snap(): void {
    const [wedge, lid] = openCut(this.mode);
    this.wedge.reset(wedge);
    this.lid.reset(lid);
  }

  /**
   * Set the planes for the cut as far as it has opened, or for `mode`'s cut fully open (as the
   * shader preloader needs).
   */
  update(camera: Camera, mode?: SectionMode): void {
    const [wedge, lid] = mode ? openCut(mode) : [this.wedge.value, this.lid.value];
    // The half cut's two planes coincide when fully open, so one is enough then.
    const count = lid > 0 ? 1 : wedge <= 0 ? 0 : Math.abs(wedge - Math.PI / 2) < 1e-3 ? 1 : 2;
    if (lid > 0) {
      // Keep y < height, sliding in from the ceiling.
      this.planes[0].normal.set(0, -1, 0);
      this.planes[0].constant = this.ceiling + (this.height - this.ceiling) * lid;
    } else {
      // Each kept half-space is bounded by a vertical plane through the axis at angle +-wedge.
      const edges = [this.angle - wedge, this.angle + wedge];
      for (let i = 0; i < 2; i++) {
        const a = edges[i];
        const sign = i === 0 ? 1 : -1;
        // Normal points away from the opening, i.e. into the material that stays.
        this.planes[i].normal.set(Math.sin(a) * sign, 0, -Math.cos(a) * sign);
        this.planes[i].constant = 0;
      }
    }
    for (const plane of this.planes) plane.applyMatrix4(this.model);
    this.clippingPlanes.length = 0;
    this.clippingPlanes.push(...this.planes.slice(0, count));

    this.uniforms.uSectionCount.value = count;
    this.uniforms.uViewToWorld.value.copy(camera.matrixWorld);
    for (let i = 0; i < count; i++) {
      this.viewPlane.copy(this.planes[i]).applyMatrix4(camera.matrixWorldInverse);
      const n = this.viewPlane.normal;
      this.uniforms.uSectionPlanes.value[i].set(n.x, n.y, n.z, this.viewPlane.constant);
    }
  }

  /** True if a world point is cut away. */
  removes(p: Vector3): boolean {
    return this.clippingPlanes.length > 0 && this.clippingPlanes.every((plane) => plane.distanceToPoint(p) < 0);
  }
}

/**
 * GLSL shared by section caps (and the parked toolpath beads). Everything is in view space with the
 * camera at the origin.
 */
export const SECTION_GLSL = /* glsl */ `
uniform vec4 uSectionPlanes[2];
uniform int uSectionCount;
uniform mat4 uViewToWorld;
uniform highp sampler2D uFrontDepth;
uniform sampler2D uFrontPart;

bool sectionRemoves(vec3 p) {
  if (uSectionCount == 0) return false;
  for (int i = 0; i < 2; i++) {
    if (i >= uSectionCount) break;
    if (dot(uSectionPlanes[i].xyz, p) + uSectionPlanes[i].w >= 0.0) return false;
  }
  return true;
}

// Distances along the view ray rd where it enters (x) and leaves (y) the cut-away region; empty
// when x >= y. exitNormal is the cut face it leaves through, facing the viewer.
vec2 sectionSpan(vec3 rd, out vec3 exitNormal) {
  float tIn = 0.0;
  float tOut = 1e20;
  exitNormal = vec3(0.0, 0.0, 1.0);
  for (int i = 0; i < 2; i++) {
    if (i >= uSectionCount) break;
    vec4 plane = uSectionPlanes[i];
    float dn = dot(plane.xyz, rd);
    if (abs(dn) < 1e-8) {
      if (plane.w >= 0.0) return vec2(1.0, 0.0); // runs parallel on the kept side
      continue;
    }
    float t = -plane.w / dn;
    if (dn > 0.0) {
      if (t < tOut) { tOut = t; exitNormal = -plane.xyz; }
    } else {
      tIn = max(tIn, t);
    }
  }
  if (uSectionCount == 0) return vec2(1.0, 0.0);
  return vec2(tIn, tOut);
}

// For a ray that starts inside the cut-away region: where it leaves (x) and the cut face normal (yzw).
vec4 sectionExit(vec3 rd) {
  vec3 normal;
  vec2 span = sectionSpan(rd, normal);
  return vec4(span.y, normal);
}
`;
