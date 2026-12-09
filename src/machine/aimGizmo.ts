import {
  ConeGeometry,
  CylinderGeometry,
  Group,
  MathUtils,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  Plane,
  Raycaster,
  TorusGeometry,
  Vector2,
  Vector3,
} from 'three';
import type { Stage } from '../actuator/stage.ts';

/** The rings' radius on screen, px. */
const RADIUS_PX = 70;
/** How thick the rings are drawn, and how thick they are to grab, as shares of their radius. */
const TUBE = 0.022;
const GRAB_TUBE = 0.12;
/** Below this, a ring's plane is seen too edge-on to drag across steadily (|cos| of ray to normal). */
const GRAZING = 0.08;

const COLOURS = { heading: 0x4da3ff, tilt: 0x5fd38a, arrow: 0xf4f3f0 };

/** Which way the tool points, degrees: tilt from level (down is −90), heading from forward towards the side. */
export interface Aim {
  tilt: number;
  heading: number;
}

type Ring = 'heading' | 'tilt';

/**
 * Rotation rings at the arm's goal, drawn over the scene: a level ring turns the tool's heading, an
 * upright half ring (from straight down, through the heading, to straight up) tilts it, and an
 * arrow shows where it points. Dragging a ring turns the aim by how far the pointer goes round it.
 * A press on a ring never reaches the orbit controls.
 */
export class AimGizmo {
  private readonly root = new Group();
  private readonly headingRing: Mesh;
  private readonly tiltRing: Mesh;
  private readonly arrow = new Group();
  private readonly grab: Record<Ring, Mesh>;
  private readonly materials: Record<Ring, MeshBasicMaterial>;
  private readonly raycaster = new Raycaster();
  private readonly pointer = new Vector2();
  private readonly plane = new Plane();
  private readonly hit = new Vector3();
  private readonly level = new Vector3();
  private readonly basis = new Matrix4();
  private readonly up = new Vector3(0, 1, 0);
  /** The ring being dragged, the aim when it was grabbed, and the pointer's angle round it then. */
  private drag: { ring: Ring; aim: Aim; angle: number } | null = null;

  constructor(
    private readonly stage: Stage,
    /** Level unit vectors: forward (heading 0) and side (heading 90°). */
    private readonly forward: Vector3,
    private readonly side: Vector3,
    events: { aim(): Aim; grab(): void; turn(aim: Aim): void },
  ) {
    const material = (colour: number) =>
      new MeshBasicMaterial({ color: colour, transparent: true, opacity: 0.8, depthTest: false, depthWrite: false });
    this.materials = { heading: material(COLOURS.heading), tilt: material(COLOURS.tilt) };
    // Both in the ring's own frame: x forward along the heading, y up.
    const level = (tube: number) => new TorusGeometry(1, tube, 8, 96).rotateX(Math.PI / 2);
    const upright = (tube: number) => new TorusGeometry(1, tube, 8, 48, Math.PI).rotateZ(-Math.PI / 2);
    const hidden = new MeshBasicMaterial({ colorWrite: false, depthTest: false, depthWrite: false });
    this.headingRing = new Mesh(level(TUBE), this.materials.heading);
    this.tiltRing = new Mesh(upright(TUBE), this.materials.tilt);
    this.grab = { heading: new Mesh(level(GRAB_TUBE), hidden), tilt: new Mesh(upright(GRAB_TUBE), hidden) };
    this.headingRing.add(this.grab.heading);
    this.tiltRing.add(this.grab.tilt);

    // The arrow along +y, turned to the aim.
    const white = new MeshBasicMaterial({ color: COLOURS.arrow, depthTest: false, depthWrite: false });
    const shaft = new Mesh(new CylinderGeometry(0.02, 0.02, 0.8, 8).translate(0, 0.4, 0), white);
    const head = new Mesh(new ConeGeometry(0.07, 0.22, 16).translate(0, 0.91, 0), white);
    this.arrow.add(shaft, head);
    this.root.add(this.headingRing, this.tiltRing, this.arrow);
    this.root.traverse((o) => (o.renderOrder = 10));
    stage.overlay.add(this.root);

    const canvas = stage.renderer.domElement;
    // On the canvas's parent, capturing: ahead of the orbit controls on the canvas.
    canvas.parentElement!.addEventListener(
      'pointerdown',
      (e) => {
        if (!this.root.visible || e.button !== 0) return;
        const ring = this.ringAt(e.clientX, e.clientY);
        if (!ring) return;
        e.stopPropagation();
        e.preventDefault();
        canvas.setPointerCapture(e.pointerId);
        events.grab();
        const aim = { ...events.aim() };
        const angle = this.angleAt(ring, e.clientX, e.clientY, aim);
        this.drag = angle === null ? null : { ring, aim, angle };
        this.show(ring);
      },
      { capture: true },
    );
    canvas.addEventListener('pointermove', (e) => {
      if (!this.drag) {
        this.show(this.root.visible ? this.ringAt(e.clientX, e.clientY) : null);
        return;
      }
      const { ring, aim, angle } = this.drag;
      const now = this.angleAt(ring, e.clientX, e.clientY, aim);
      if (now === null) return;
      const turn = MathUtils.radToDeg(MathUtils.euclideanModulo(now - angle + Math.PI, 2 * Math.PI) - Math.PI);
      events.turn(
        ring === 'heading'
          ? { tilt: aim.tilt, heading: MathUtils.euclideanModulo(aim.heading + turn + 180, 360) - 180 }
          : { tilt: MathUtils.clamp(aim.tilt + turn, -90, 90), heading: aim.heading },
      );
    });
    const end = () => {
      this.drag = null;
      this.show(null);
    };
    canvas.addEventListener('pointerup', end);
    canvas.addEventListener('pointercancel', end);
  }

  /** Places the rings at `position` for `aim`, sized to stay the same on screen. */
  update(position: Vector3, aim: Aim, visible: boolean): void {
    this.root.visible = visible;
    if (!visible) return;
    const { camera, renderer } = this.stage;
    const distance = camera.position.distanceTo(position);
    const size = (2 * RADIUS_PX * distance * Math.tan(MathUtils.degToRad(camera.fov / 2))) / renderer.domElement.clientHeight;
    this.root.position.copy(position);
    this.root.scale.setScalar(size);
    const heading = MathUtils.degToRad(aim.heading);
    const tilt = MathUtils.degToRad(aim.tilt);
    // The heading as a level direction, and the ring frames: x along it, y up.
    this.level.set(0, 0, 0).addScaledVector(this.forward, Math.cos(heading)).addScaledVector(this.side, Math.sin(heading));
    const across = new Vector3().crossVectors(this.level, this.up);
    this.tiltRing.quaternion.setFromRotationMatrix(this.basis.makeBasis(this.level, this.up, across));
    const pointing = this.level.clone().multiplyScalar(Math.cos(tilt)).setY(Math.sin(tilt));
    this.arrow.quaternion.setFromUnitVectors(this.up, pointing);
  }

  private show(ring: Ring | null): void {
    if (this.drag) ring = this.drag.ring;
    for (const key of ['heading', 'tilt'] as const) this.materials[key].opacity = key === ring ? 1 : 0.8;
    this.stage.renderer.domElement.style.cursor = ring ? (this.drag ? 'grabbing' : 'grab') : '';
  }

  private rayAt(x: number, y: number) {
    const rect = this.stage.renderer.domElement.getBoundingClientRect();
    this.pointer.set(((x - rect.left) / rect.width) * 2 - 1, -((y - rect.top) / rect.height) * 2 + 1);
    this.raycaster.setFromCamera(this.pointer, this.stage.camera);
    return this.raycaster.ray;
  }

  /** The ring under a client position, nearest first. */
  private ringAt(x: number, y: number): Ring | null {
    this.rayAt(x, y);
    this.root.updateMatrixWorld();
    const hits = this.raycaster.intersectObjects([this.grab.heading, this.grab.tilt], false);
    if (!hits.length) return null;
    return hits[0].object === this.grab.heading ? 'heading' : 'tilt';
  }

  /**
   * The pointer's angle round `ring`, radians, in the ring's plane as it was at `aim`: round the
   * level ring from forward towards the side, or up the upright one from level; null if the plane
   * is seen edge-on.
   */
  private angleAt(ring: Ring, x: number, y: number, aim: Aim): number | null {
    const ray = this.rayAt(x, y);
    const centre = this.root.position;
    const heading = MathUtils.degToRad(aim.heading);
    const level = new Vector3().addScaledVector(this.forward, Math.cos(heading)).addScaledVector(this.side, Math.sin(heading));
    const normal = ring === 'heading' ? this.up : new Vector3().crossVectors(level, this.up);
    if (Math.abs(ray.direction.dot(normal)) < GRAZING) return null;
    this.plane.setFromNormalAndCoplanarPoint(normal, centre);
    if (!ray.intersectPlane(this.plane, this.hit)) return null;
    this.hit.sub(centre);
    return ring === 'heading'
      ? Math.atan2(this.hit.dot(this.side), this.hit.dot(this.forward))
      : Math.atan2(this.hit.y, this.hit.dot(level));
  }
}
