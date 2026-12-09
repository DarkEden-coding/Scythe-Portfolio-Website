import '../actuator/style.css';
import './machine.css';
import { Box3, type Matrix4, Sphere, Vector3 } from 'three';
import { type FromViewer, type ViewerArea, type ViewerLight, type ViewerWindow } from '../actuator/embed.ts';
import { AreaFit, drawFrom, viewerCamera } from '../actuator/embedCamera.ts';
import { fitDistance } from '../actuator/fit.ts';
import { loadUntilDone } from '../actuator/loadModel.ts';
import { SectionPreloader } from '../actuator/preload.ts';
import { Section } from '../actuator/section.ts';
import { Spring } from '../actuator/spring.ts';
import { Stage } from '../actuator/stage.ts';
import { Kinematics } from './kinematics.ts';
import type { LookRule } from './looks.ts';
import { Machine } from './machine.ts';
import { loadManifest, type MachineManifest } from './manifest.ts';
import { buildDock, type DockDemos } from './dock.ts';
import { buildMotorScope, type MotorDef } from './motors.ts';
import { buildPanel, type MachineViewState, type Slider } from './panel.ts';

/** What a machine's motion (its demo, and any handles) gets to work with. */
export interface MotionContext {
  manifest: MachineManifest;
  kinematics: Kinematics;
  stage: Stage;
  machine: Machine;
  /** Where each joint is heading (the springs ease the joints there), in Kinematics.joints order. */
  targets: number[];
  state: MachineViewState;
  embedded: boolean;
  /** Stop the demo, e.g. when the user takes over. */
  pause(): void;
}

/** A machine's own motion: its demo, and anything else that sets the joints' targets. */
export interface Motion {
  /** Roughly how long the joints take to catch up with their targets, seconds. */
  smoothTime: number;
  /** A line under the play button on what to try. */
  hint: string;
  /** While playing: move the targets on by `dt` seconds of the demo. */
  play(dt: number): void;
  /** Every frame, after `play`: anything else that moves the targets. */
  update?(dt: number): void;
  /** Every frame, with the joints where they have eased to (`q`) and the bodies posed. */
  posed?(q: number[], bodies: Matrix4[]): void;
  /** A joint slider moved. */
  jogged?(): void;
  /**
   * Sliders that replace the per-joint ones, e.g. the arm's target position: what they show, the
   * user moving one, and their values every frame.
   */
  controls?: { title: string; sliders: Slider[]; set(index: number, value: number): void; values(): number[] };
  /** Back to home, and the demo to its start. */
  reset(): void;
  /** Whether the joints go straight to their targets this frame, without easing (a guided demo times its own moves). */
  direct?(): boolean;
  /** Guided demos, offered in a dock at the bottom of the page, and what the dock says in free movement. */
  demos?: DockDemos;
  dockHint?: string;
  /** Where the demo takes the machine beyond its home pose, for the first view to take in. */
  reach?: Box3;
}

export interface ViewerOptions {
  /** Directory of parts.glb and machine.json, from the site's root. */
  data: string;
  motion: (context: MotionContext) => Motion;
  /**
   * Embedded, share of the page's area (its smaller side) the model's bounding sphere spans (see
   * AreaFit); the more of its sphere a model fills, the less.
   */
  areaFill: number;
  /** What its parts are made of (see looks.ts). */
  looks: LookRule[];
  /** Whether the panel offers section cuts (default true). */
  sections?: boolean;
  /** Motors to put scopes on (see motors.ts). */
  motors?: MotorDef[];
}

/** How long the camera takes to swing round to a guided demo, seconds. */
const FRAME_SECONDS = 1.2;
/** Radius of the actuator's bounding sphere, mm: the size the stage's lights and effects are tuned for. */
const ACTUATOR_RADIUS = 90;
/** The default camera looks from where the actuator's does: along (230, 170, 230). */
const VIEW_DIRECTION = new Vector3(230, 170, 230).normalize();

/** Facts shown in the intro card: the first few the manifest lists. */
const MAX_FACTS = 6;

/** A fact's key as a label: 'buildVolume' as 'Build volume'; keys with spaces as they are. */
function factLabel(key: string): string {
  if (/\s/.test(key)) return key;
  const words = key.replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/** Runs a machine viewer page: loads the machine, builds the panel and draws every frame. */
export async function startViewer(options: ViewerOptions): Promise<void> {
  const params = new URLSearchParams(location.search);
  /** Inside the site's cube (see src/actuator/embed.ts): no backdrop, card or panel, and the page drives it. */
  const embedded = params.has('embed');
  document.documentElement.classList.toggle('embed', embedded);
  const toPage = (message: FromViewer) => {
    if (embedded) parent.postMessage(message, location.origin);
  };
  // In development, ?data= points the page at another machine (e.g. the fixtures, see scripts/machineFixture.ts).
  const data = (import.meta.env.DEV && params.get('data')) || `${import.meta.env.BASE_URL}${options.data}`;

  const section = new Section();
  const manifest = await loadManifest(`${data}/machine.json`);
  const kinematics = new Kinematics(manifest);
  const home = kinematics.joints.map(() => 0);

  // The stage's lights and effects are sized to the model (the GLB is at the home pose).
  let scale = 1;
  const machine = await loadUntilDone(`${data}/parts.glb`, (gltf) => {
    scale = Math.max(new Box3().setFromObject(gltf.scene).getBoundingSphere(new Sphere()).radius, 1) / ACTUATOR_RADIUS;
    return new Machine(gltf, manifest, kinematics, section, scale, options.looks);
  });
  const view = new Stage(document.querySelector<HTMLCanvasElement>('#view')!, section.clippingPlanes, embedded, scale, true);
  section.uniforms.uFrontDepth.value = view.frontDepth.depthTexture;
  section.uniforms.uFrontPart.value = view.frontDepth.texture;
  view.scene.add(machine.root);
  // Embedded, the wheel scrolls the page, as it does over the cube, and the camera stays above the
  // floor: it is the top of a voxel, with the rest of the cube below.
  view.controls.enableZoom = !embedded;
  if (embedded) view.controls.maxPolarAngle = Math.PI / 2 - 0.12;

  const state: MachineViewState = {
    playing: params.get('play') !== '0',
    section: (options.sections !== false && (['off', 'half', 'quarter', 'top'] as const).find((m) => m === params.get('section'))) || 'off',
    cutHeight: Number(params.get('cut') ?? 0.6),
    explode: Number(params.get('explode') ?? 0),
  };
  const targets = [...home];
  const context: MotionContext = {
    manifest, kinematics, stage: view, machine, targets, state, embedded,
    pause() {
      if (!state.playing) return;
      state.playing = false;
      panel.sync();
    },
  };
  const motion = options.motion(context);
  const springs = targets.map((q) => new Spring(q, motion.smoothTime));
  const q = [...home];
  const explode = new Spring(state.explode, 0.4);
  const bodies = kinematics.pose(q);
  machine.update(bodies, 0, q);

  // The manifest's first few facts in the intro card.
  const specs = document.querySelector('#specs');
  if (specs) {
    specs.replaceChildren(...Object.entries(manifest.facts).slice(0, MAX_FACTS).map(([key, value]) => {
      const term = factLabel(key);
      const item = document.createElement('div');
      item.append(Object.assign(document.createElement('dt'), { textContent: term }), Object.assign(document.createElement('dd'), { textContent: String(value) }));
      return item;
    }));
  }

  const toSlider = (i: number, value: number) => (kinematics.joints[i].type === 'revolute' ? (value * 180) / Math.PI : value);
  // The machine's own sliders if it has them, or one per joint.
  const controls = motion.controls ?? {
    title: 'Joints',
    sliders: kinematics.joints.map((j, i) => ({ label: j.label, min: toSlider(i, j.min), max: toSlider(i, j.max), unit: j.type === 'revolute' ? '°' as const : 'mm' as const })),
    set(i: number, value: number) {
      targets[i] = kinematics.joints[i].type === 'revolute' ? (value * Math.PI) / 180 : value;
      context.pause();
      motion.jogged?.();
    },
    values: () => q.map((value, i) => toSlider(i, value)),
  };
  // The controls panel stays out of the way until asked for.
  const panelToggle = document.querySelector<HTMLButtonElement>('#panel-toggle');
  const panelElement = document.querySelector<HTMLElement>('#panel')!;
  const showPanel = (open: boolean) => {
    if (open) scope?.close();
    panelElement.hidden = !open;
    panelToggle?.setAttribute('aria-expanded', String(open));
    document.body.classList.toggle('panel-open', open);
  };
  panelToggle?.addEventListener('click', () => showPanel(panelElement.hidden));
  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !panelElement.hidden) showPanel(false);
    else if (e.key === 'Escape') scope?.close();
  });
  // A pin on each motor, opening a scope on it; the scope and the panel take turns at the right.
  const scope = !embedded && options.motors ? buildMotorScope(options.motors, machine, kinematics, view.renderer.domElement, view.camera, () => showPanel(false)) : null;
  // Free movement or a guided demo, in a dock at the bottom.
  const updateDock = !embedded && motion.demos ? buildDock(motion.demos, motion.dockHint ?? '', view.renderer.domElement, view.camera) : null;
  const dock = document.querySelector<HTMLElement>('.dock');
  /** A guided demo's view: the camera easing from where it was (`from`) to it over FRAME_SECONDS, until the user takes the view. */
  let shownDemo: string | null = null;
  let swing: { from: [Vector3, Vector3]; to: [Vector3, Vector3]; t: number } | null = null;
  view.controls.addEventListener('start', () => (swing = null));
  function frameDemo(dt: number) {
    const { clientWidth: w, clientHeight: h } = view.renderer.domElement;
    // The view's middle sits in the space the cards leave: above the dock, right of the intro card
    // (or below it, where it runs across the top), and left of the panel or scope when one's open.
    const free = { left: 0, right: 0, top: 0, bottom: dock!.getBoundingClientRect().height + 20 };
    const intro = document.querySelector('.intro')?.getBoundingClientRect();
    if (intro && intro.width > 0) {
      if (intro.width < 0.5 * w) free.left = intro.right;
      else free.top = intro.bottom;
    }
    // The panel or a motor scope, whichever is open at the right.
    const right = [panelElement, document.querySelector<HTMLElement>('.scope')].find((card) => card && !card.hidden);
    if (right && w > 820) free.right = w - right.getBoundingClientRect().left;
    view.setViewShift((free.left - free.right) / 2, (free.top - free.bottom) / 2);
    const active = motion.demos!.active();
    if (active !== shownDemo) {
      shownDemo = active;
      const look = motion.demos!.view();
      if (look) {
        const distance = fitDistance(look.box, look.target, look.direction, view.focalLength, 0.85 * (w - free.left - free.right), 0.85 * (h - free.top - free.bottom));
        swing = {
          from: [view.controls.target.clone(), view.camera.position.clone()],
          to: [look.target, look.target.clone().addScaledVector(look.direction, distance)],
          t: 0,
        };
      }
    }
    if (!swing) return;
    swing.t = Math.min(1, swing.t + dt / FRAME_SECONDS);
    const eased = swing.t * swing.t * (3 - 2 * swing.t);
    view.controls.target.lerpVectors(swing.from[0], swing.to[0], eased);
    view.camera.position.lerpVectors(swing.from[1], swing.to[1], eased);
    if (swing.t >= 1) swing = null;
  }
  const panel = buildPanel(
    document.querySelector('#panel')!,
    state,
    {
      slidersTitle: controls.title,
      sliders: controls.sliders,
      groups: manifest.groups,
      hint: motion.hint,
      sections: options.sections !== false,
    },
    {
      onChange: () => panel.sync(),
      onSlider: (i, value) => controls.set(i, value),
      onReset() {
        targets.splice(0, targets.length, ...home);
        state.explode = 0;
        state.playing = false;
        motion.reset();
        panel.sync();
      },
      onGroupVisible: (id, visible) => machine.setGroupVisible(id, visible),
      onGroupHover: (id) => machine.setHighlight(id, 1),
    },
  );
  panel.sync();
  // The first view opens on its cut already made; later changes of cut animate.
  section.mode = state.section;
  section.snap();

  // Frame the machine at home: centred, from the actuator's angle, with room for the cards.
  const homeBounds = machine.bounds(new Box3());
  const centre = homeBounds.getCenter(new Vector3());
  const size = homeBounds.getSize(new Vector3());
  const framed = homeBounds.clone();
  if (motion.reach) framed.union(motion.reach);
  if (!embedded) {
    const { clientWidth: w, clientHeight: h } = view.renderer.domElement;
    const middle = framed.getCenter(new Vector3());
    const distance = fitDistance(framed, middle, VIEW_DIRECTION, view.focalLength, w * 0.62, h * 0.8);
    view.controls.target.copy(middle);
    view.camera.position.copy(middle).addScaledVector(VIEW_DIRECTION, distance);
  }
  // As it explodes, the view centre follows the parts' middle and the camera backs off with their spread.
  machine.update(bodies, 1, q);
  const exploded = machine.bounds(new Box3()).getBoundingSphere(new Sphere());
  machine.update(bodies, 0, q);
  const homeSphere = homeBounds.getBoundingSphere(new Sphere());
  const framing = (amount: number) => ({
    lift: (exploded.center.y - homeSphere.center.y) * amount,
    zoom: 1 + (exploded.radius / homeSphere.radius - 1) * amount,
  });
  let shownExplode = 0; // the camera is framed for the machine assembled
  // The section's vertical cuts go through the middle of the machine's footprint.
  section.model.makeTranslation(centre.x, 0, centre.z);

  const bounds = new Box3();
  const drawnBounds = new Box3();
  /** Embedded, what the camera fits in the page's area: steady as the machine moves, so it doesn't zoom with it. */
  const fitBounds = new Box3();
  const modelCamera = new Vector3();
  const modelTarget = new Vector3();
  const areaFit = new AreaFit(options.areaFill);
  /** Embedded: where the page wants the model, in this frame's CSS pixels (the whole frame until it says). */
  let area: ViewerArea | null = null;
  /** Embedded: how far the view's centre is moved to the middle of `area` (see Stage.setViewShift), easing as it changes, as the actuator's. */
  const shift = { x: new Spring(0, 0.5), y: new Spring(0, 0.5) };
  let floorY = homeBounds.min.y;

  /** Steps the view on by `elapsed` seconds, and draws it unless `draw` is false (only its camera is wanted). */
  function renderFrame(elapsed: number, draw = true, light?: ViewerLight): void {
    const dt = Math.min(0.1, elapsed);
    if (elapsed > 0) view.adaptResolution(elapsed * 1000);
    if (light) view.keyDirection.fromArray(light.sun);

    if (state.playing) motion.play(dt);
    motion.update?.(dt);
    if (motion.direct?.()) {
      springs.forEach((spring, i) => spring.reset((q[i] = targets[i])));
    } else springs.forEach((spring, i) => (q[i] = spring.update(targets[i], dt)));
    kinematics.pose(q, bodies);
    machine.animate(dt);
    const from = framing(shownExplode);
    shownExplode = explode.update(state.explode, dt);
    machine.update(bodies, shownExplode, q);
    if (!embedded) {
      const to = framing(shownExplode);
      view.controls.target.y += to.lift - from.lift;
      view.camera.position.y += to.lift - from.lift;
      view.camera.position.sub(view.controls.target).multiplyScalar(to.zoom / from.zoom).add(view.controls.target);
    }
    panel.showSliders(controls.values());

    if (embedded && area) {
      const { clientWidth: w, clientHeight: h } = view.renderer.domElement;
      view.setViewShift(shift.x.update(area.left + area.width / 2 - w / 2, dt), shift.y.update(area.top + area.height / 2 - h / 2, dt));
    }
    if (embedded && !bounds.isEmpty()) areaFit.update(view, fitBounds.copy(framed).union(bounds), area, dt);
    if (dock) frameDemo(dt);
    view.updateControls(dt);

    // The cut always opens towards the camera.
    modelCamera.copy(view.camera.position).sub(centre);
    modelTarget.copy(view.controls.target).sub(centre);
    section.mode = state.section;
    section.angle = Math.atan2(modelCamera.z - modelTarget.z, modelCamera.x - modelTarget.x);
    machine.bounds(bounds);
    const [low, high] = bounds.isEmpty() ? [homeBounds.min.y, homeBounds.max.y] : [bounds.min.y, bounds.max.y];
    section.height = low + state.cutHeight * (high - low);
    section.ceiling = high + 2 * scale;
    section.animate(dt);
    view.camera.updateMatrixWorld();
    section.update(view.camera);
    machine.showCutFaces(section.clippingPlanes);

    view.fitShadow(bounds.isEmpty() ? homeBounds : bounds);
    floorY = Math.min(homeBounds.min.y, bounds.isEmpty() ? Infinity : bounds.min.y);
    view.setFloor(floorY);
    motion.posed?.(q, bodies);
    updateDock?.();
    scope?.update(dt, targets, q);
    if (!draw) return;
    machine.bounds(drawnBounds, true);
    if (light?.camera) drawFrom(view, light.camera, floorY, bounds, () => view.render(drawnBounds));
    else view.render(drawnBounds);
  }

  if (embedded) {
    window.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') toPage({ actuator: 'escape' });
    }, true);
  }

  const preloader = new SectionPreloader(view, section);
  // Build the shaders on the driver's own threads before the first frame (see the actuator).
  await preloader.prepareCurrent();
  let last = performance.now();
  requestAnimationFrame((now) => {
    last = now;
    document.querySelector('#loading')!.classList.add('done');
    renderFrame(0);
    if (embedded) {
      (window as ViewerWindow).drawActuator = (elapsed, nextArea, draw, light) => {
        if (nextArea) {
          if (!area) {
            areaFit.restart();
            shift.x.reset(nextArea.left + nextArea.width / 2 - view.renderer.domElement.clientWidth / 2);
            shift.y.reset(nextArea.top + nextArea.height / 2 - view.renderer.domElement.clientHeight / 2);
          }
          area = nextArea;
        }
        renderFrame(elapsed, draw, light);
        return viewerCamera(view, floorY);
      };
      toPage({ actuator: 'ready', height: size.y });
    } else requestAnimationFrame(standaloneFrame);
    // Once the first frame is up, build the other cuts' shaders in the background.
    void preloader.start();
  });

  function standaloneFrame(now: number): void {
    renderFrame((now - last) / 1000);
    last = now;
    requestAnimationFrame(standaloneFrame);
  }
}
