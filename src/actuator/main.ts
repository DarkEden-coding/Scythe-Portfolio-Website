import './style.css';
import { Box3, Matrix4, Quaternion, Sphere, Vector3 } from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { Actuator } from './actuator.ts';
import { SUBSYSTEMS, type Subsystem } from './assembly.ts';
import { CalloutAnchors } from './calloutAnchors.ts';
import { Callouts } from './callouts.ts';
import { download } from '../cube/download.ts';
import { describeDownload } from '../ui/loader.ts';
import { reveal } from '../ui/reveal.ts';
import { Director, type Pose } from './director.ts';
import { listen, type FromViewer, type ToViewer, type ViewerCamera, type ViewerLight, type ViewerWindow } from './embed.ts';
import { ExplodeMotion } from './explodeMotion.ts';
import { Spring, springStep } from './spring.ts';
import { PLANET_TEETH, REDUCTION, RING_TEETH, SUN_TEETH, trainAngles } from './kinematics.ts';
import { MAX_STAGES, STAGE_TURN, capTurn, outputTurn, stackOffset } from './stacking.ts';
import { SectionPreloader } from './preload.ts';
import { Section } from './section.ts';
import { Stage } from './stage.ts';
import { Tour } from './tour.ts';
import { buildPanel, type ViewState } from './ui.ts';

const DATA = `${import.meta.env.BASE_URL}actuator`;

// Initial view, overridable from the URL (e.g. ?section=top&cut=0.6&stages=2&rpm=30) for deep links.
const params = new URLSearchParams(location.search);
/** Inside the site's cube (see embed.ts): no backdrop, card or panel, and the page drives it. */
const embedded = params.has('embed');
document.documentElement.classList.toggle('embed', embedded);
const toPage = (message: FromViewer) => {
  if (embedded) parent.postMessage(message, location.origin);
};

const section = new Section();
const stage = new Stage(document.querySelector<HTMLCanvasElement>('#view')!, section.clippingPlanes, embedded);
section.uniforms.uFrontDepth.value = stage.frontDepth.depthTexture;
section.uniforms.uFrontPart.value = stage.frontDepth.texture;
// Embedded, the wheel scrolls the page, as it does over the cube, and the camera stays above the
// floor: it is the top of a voxel, with the rest of the cube below.
stage.controls.enableZoom = !embedded;
if (embedded) stage.controls.maxPolarAngle = Math.PI / 2 - 0.12;
const state: ViewState = {
  playing: params.get('play') !== '0',
  motorRpm: Number(params.get('rpm') ?? 20),
  section: (['off', 'half', 'quarter', 'top'] as const).find((m) => m === params.get('section')) ?? 'quarter',
  cutHeight: Number(params.get('cut') ?? 0.6),
  explode: Number(params.get('explode') ?? 0),
  stages: Math.min(MAX_STAGES, Math.max(1, Math.round(Number(params.get('stages') ?? 1)))),
};

/** Printed parts in the base and top, plus the seven printed parts of every stage. */
const PRINTED_PARTS = { fixed: 6, perStage: 7 };

document.querySelector('#spec-teeth')!.textContent = `${SUN_TEETH} · ${PLANET_TEETH} · ${RING_TEETH}`;
function syncSpecs() {
  const ratio = REDUCTION ** state.stages;
  document.querySelector('#spec-ratio')!.textContent = `${ratio.toFixed(ratio < 100 ? 2 : 0)} : 1`;
  document.querySelector('#spec-parts')!.textContent = String(PRINTED_PARTS.fixed + PRINTED_PARTS.perStage * state.stages);
}

// Decode on worker threads: embedded, this page shares its thread with the site's animation.
MeshoptDecoder.useWorkers(2);

/** Downloads the model (resuming over a dropped connection, see download.ts), showing how it goes. */
async function load(): Promise<Actuator> {
  const bar = document.querySelector<HTMLElement>('#loading-bar')!;
  const label = document.querySelector('#loading p')!;
  const file = await download(`${DATA}/parts.glb`, (status) => {
    if (status.total) bar.style.width = `${(status.loaded / status.total) * 100}%`;
    label.textContent = status.retryIn === undefined ? 'Loading model' : describeDownload(status);
  });
  const cad = await new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).parseAsync(file.buffer as ArrayBuffer, `${DATA}/`);
  return new Actuator(cad, section);
}

/** Loads the model, offering to try again for as long as it fails. */
async function loadUntilDone(): Promise<Actuator> {
  const loading = document.querySelector('#loading')!;
  const label = loading.querySelector('p')!;
  const retry = loading.querySelector<HTMLButtonElement>('.retry')!;
  for (;;) {
    try {
      return await load();
    } catch (error) {
      console.error(error);
      loading.classList.add('failed');
      label.textContent = 'Could not load the model';
      reveal(retry, true);
      await new Promise((again) => { retry.onclick = again; });
      reveal(retry, false);
      loading.classList.remove('failed');
      label.textContent = 'Loading model';
    }
  }
}

const actuator = await loadUntilDone();
stage.scene.add(actuator.root);

/** Part groups the viewer has switched on in the panel. */
const shown = new Set<Subsystem>(SUBSYSTEMS.map((s) => s.id));
const changed = () => {
  sync();
  syncSpecs();
};
const sync = buildPanel(document.querySelector('#panel')!, state, {
  onChange: changed,
  onSubsystemVisible: (id, visible) => {
    if (visible) shown.add(id);
    else shown.delete(id);
    actuator.setSubsystemVisible(id, visible);
  },
  onSubsystemHover: (id) => actuator.setHighlight(id, 1),
});
sync();
syncSpecs();
// The first view opens on its cut already made; later changes of cut animate.
section.mode = state.section;
section.snap();

// The explainer: it lays the actuator on its side, runs the chapters and afterwards puts the view
// back as it was.
const director = new Director(stage);
const callouts = new Callouts(document.querySelector('#callouts')!);
const calloutAnchors = new CalloutAnchors(actuator, section);
/** Seconds between picks (see Stage.pick) while callouts are up, and until the next one. */
const PICK_INTERVAL = 0.15;
let nextPick = 0;
/** Highlighted group in the current chapter. */
let highlighted: Subsystem | null = null;
/** Each part's highlight in the explainer, faded towards what the chapter and its callouts ask for. */
const glow = new Float32Array(actuator.explodeDistances().length);
const glowSpeed = new Float32Array(glow.length);
/** Roughly how long a part's highlight takes to fade in or out, seconds. */
const GLOW_TIME = 0.25;
/** Each part's explode amount: part by part in the explainer, all together for the slider. */
const explodeMotion = new ExplodeMotion(actuator.explodeDistances());
/** The view before the explainer: state, and the camera relative to the framing then. */
let before: { state: ViewState; pose: Pose; framing: ReturnType<typeof framing> } | null = null;
const tourCard = document.querySelector<HTMLElement>('#tour')!;
const tour = new Tour(tourCard, {
  state,
  shownStages: () => shownStages,
  begin() {
    before = { state: { ...state }, pose: cameraPose(), framing: framing(shownExplode, shownStages) };
    document.body.classList.add('touring');
    toPage({ actuator: 'tour', open: true });
  },
  enter(scene) {
    for (const { id } of SUBSYSTEMS) actuator.setSubsystemVisible(id, scene.show.includes(id));
    highlighted = scene.highlight ?? null;
    callouts.show(scene.callouts ?? []);
    calloutAnchors.clear();
    director.frame(...scene.view);
  },
  end() {
    if (before) Object.assign(state, before.state);
    for (const { id } of SUBSYSTEMS) actuator.setSubsystemVisible(id, shown.has(id));
    callouts.show([]);
    glow.fill(0);
    glowSpeed.fill(0);
    actuator.setHighlight(null, 0);
    document.body.classList.remove('touring');
    toPage({ actuator: 'tour', open: false });
    director.goHome();
    changed();
    (document.querySelector('#explain') as HTMLElement).focus();
  },
  changed,
});
document.querySelector('#explain')!.addEventListener('click', () => tour.open());

/** Embedded: where the page wants the model, in this frame's CSS pixels (the whole frame until it says). */
let area: DOMRect | null = null;
if (embedded) {
  listen<ToViewer>((message) => {
    if (message.actuator === 'explain') tour.open();
    else if (tour.active) tour.close();
  });
  // Before the explainer sees it (it listens on the way back up), so an Escape that closes the
  // explainer doesn't close the project too.
  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !tour.active) toPage({ actuator: 'escape' });
  }, true);
}

function cameraPose(): Pose {
  const direction = stage.camera.position.clone().sub(stage.controls.target);
  const distance = direction.length();
  return { target: stage.controls.target.clone(), direction: direction.normalize(), distance };
}

/** The view to return to after the explainer: the one before it, kept in step with the framing. */
function homePose(): Pose {
  if (!before) return cameraPose();
  const now = framing(shownExplode, shownStages);
  const { pose, framing: then } = before;
  return {
    target: pose.target.clone().setY(pose.target.y + now.lift - then.lift),
    direction: pose.direction,
    distance: (pose.distance * now.zoom) / then.zoom,
  };
}

/** At full explode the view centre rises this far (mm) and the camera backs off by this factor. */
const EXPLODE_LIFT = 36;
const EXPLODE_ZOOM = 1.1;
/** The camera backs off by this factor for every stage stacked on the first. */
const STAGE_ZOOM = 0.2;
/** Stages added or removed per second (the animation itself is shaped in stacking.ts). */
const STAGE_RATE = 0.6;
const bounds = new Box3();
const slideDirection = new Vector3();
let shownExplode = 0; // average explode shown (see explodeMotion), moving the camera with it
let shownStages = 1; // steps towards state.stages, so stages from the URL build up on load
let motorAngle = 0;
let last = performance.now();
/** 0 upright, 1 on its side (in the explainer); it takes about a second and a half to turn. */
const lying = new Spring(0, 0.45);
/** Radius of the actuator around its axis, for the floor when it lies on its side. */
let radius = 0;
const modelCamera = new Vector3();
const modelTarget = new Vector3();
const shownBounds = new Box3();
const movingBounds = new Box3();
/** Last frame's parts on show, but stages sliding in or out. */
const settledBounds = new Box3();
const drawnBounds = new Box3();

/** Height the view centre sits at above its starting point, and how far the camera is backed off. */
function framing(explode: number, stages: number) {
  const stack = stackOffset('top', 0, 0, stages, explode).lift;
  return {
    lift: explode * EXPLODE_LIFT + stack / 2,
    zoom: (1 + EXPLODE_ZOOM * explode) * (1 + STAGE_ZOOM * (stages - 1)),
  };
}

/**
 * Place the chapter's callouts on their parts, and highlight those parts (more under the pointer)
 * along with the chapter's part group.
 */
function showCallouts(dt: number, card: DOMRect) {
  callouts.update(dt, {
    camera: stage.camera,
    anchors: (c) => calloutAnchors.points(c.target),
    avoid: card,
  });
  const wanted = new Float32Array(glow.length);
  for (const c of tour.callouts) {
    if (!callouts.isOn(c)) continue;
    for (const i of actuator.find(c.target)) wanted[i] = Math.max(wanted[i], callouts.hovered === c ? 0.9 : 0.3);
  }
  actuator.highlight((i, part) => {
    const target = Math.max(wanted[i], part.subsystem === highlighted ? 0.45 : 0);
    [glow[i], glowSpeed[i]] = springStep(glow[i], glowSpeed[i], target, GLOW_TIME, dt);
    return Math.max(0, glow[i]);
  });
}

/** Every so often, see where the parts are on screen, for the callouts' dots and labels. */
function pickCallouts(dt: number) {
  nextPick -= dt;
  if (nextPick > 0) return;
  nextPick = PICK_INTERVAL;
  void calloutAnchors.pick(stage, tour.callouts.map((c) => c.target)).then((image) => {
    if (image && tour.active) callouts.setPick(image);
  });
}

/** Steps the view on by `elapsed` seconds, and draws it unless `draw` is false (only its camera is wanted). */
function renderFrame(elapsed: number, draw = true, light?: ViewerLight): void {
  const dt = Math.min(0.1, elapsed);
  if (elapsed > 0) stage.adaptResolution(elapsed * 1000);
  if (light) stage.keyDirection.fromArray(light.sun);

  if (state.playing) motorAngle += ((state.motorRpm * 2 * Math.PI) / 60) * dt;

  // Ease the explode so slider jumps glide (in the explainer, and on the way back from it, part by
  // part), step the stage count, and keep the camera aimed at the middle of the stack (unless the
  // explainer is moving it).
  const from = framing(shownExplode, shownStages);
  if (tour.active || director.mode === 'home') explodeMotion.stage(state.explode);
  else explodeMotion.follow(state.explode);
  explodeMotion.update(dt);
  shownExplode = explodeMotion.mean;
  actuator.animate(dt);
  const step = STAGE_RATE * dt;
  shownStages += Math.max(-step, Math.min(step, state.stages - shownStages));
  const to = framing(shownExplode, shownStages);
  if (director.mode === 'off') {
    stage.controls.target.y += to.lift - from.lift;
    stage.camera.position.y += to.lift - from.lift;
    stage.camera.position.sub(stage.controls.target).multiplyScalar(to.zoom / from.zoom).add(stage.controls.target);
  }

  // In the explainer the actuator lies on its side, output end to the right.
  const tilt = (Math.PI / 2) * Math.min(1, Math.max(0, lying.update(tour.active ? 1 : 0, dt)));
  actuator.root.rotation.z = -tilt;
  actuator.root.updateMatrixWorld();
  section.model.copy(actuator.root.matrixWorld);

  const angles = trainAngles({
    motor: motorAngle,
    stageCount: MAX_STAGES,
    ringTurn: STAGE_TURN,
    cap: capTurn(shownStages),
  });
  // The end connector follows the last stage present, easing over while a stage comes or goes.
  angles.output = outputTurn(angles.stages.map((s) => s.carrier), shownStages);

  // The explainer frames the parts both where they are and where they are heading, once the
  // chapter's stages are all in, so nothing leaves the picture and the camera holds still while
  // stages come and go: pose them both ways for a moment to measure.
  if (tour.active) {
    actuator.update(angles, state.explode, tour.framedStages, slideDirection);
    actuator.visibleBounds(shownBounds);
    actuator.update(angles, explodeMotion, tour.framedStages, slideDirection);
    shownBounds.union(actuator.visibleBounds(movingBounds)).union(settledBounds);
  }
  // The card's resting place (its layout box, not where its slide-in animation has it now).
  const card = tour.active ? new DOMRect(tourCard.offsetLeft, tourCard.offsetTop, tourCard.offsetWidth, tourCard.offsetHeight) : null;
  const directing = director.mode !== 'off';
  director.update(dt, shownBounds, card, homePose(), area);
  if (embedded && director.mode === 'off' && !bounds.isEmpty()) {
    if (directing) fitted.reset(stage.camera.position.distanceTo(stage.controls.target));
    fitToArea(dt);
  }
  stage.updateControls(dt);
  tour.update(dt);

  // The cut always opens towards the camera (worked out in the actuator's own space).
  actuator.root.worldToLocal(modelCamera.copy(stage.camera.position));
  actuator.root.worldToLocal(modelTarget.copy(stage.controls.target));
  section.mode = state.section;
  section.angle = Math.atan2(modelCamera.z - modelTarget.z, modelCamera.x - modelTarget.x);
  const low = actuator.lowestPoint(explodeMotion);
  const high = actuator.highestPoint(explodeMotion, shownStages);
  section.height = low + state.cutHeight * (high - low);
  section.ceiling = high + 2;
  section.animate(dt);
  stage.camera.updateMatrixWorld();
  section.update(stage.camera);

  // New stages slide in from the viewer's right, or drop in from above when the actuator lies down.
  if (tilt > Math.PI / 4) slideDirection.set(-1, 0, 0);
  else slideDirection.set(Math.sin(section.angle), 0, -Math.cos(section.angle));
  actuator.update(angles, explodeMotion, shownStages, slideDirection);
  actuator.showCutFaces(section.clippingPlanes);
  actuator.visibleBounds(settledBounds, true);
  if (tour.active) showCallouts(dt, card!);
  stage.fitShadow(actuator.visibleBounds(bounds));
  if (!radius) radius = Math.max(bounds.max.x, -bounds.min.x, bounds.max.z, -bounds.min.z);
  // Lowest point of the actuator's outline (its radius around the axis, its length along it).
  floorY = actuator.lowestPoint(explodeMotion) * Math.cos(tilt) - radius * Math.sin(tilt);
  stage.setFloor(floorY);
  if (!draw) return;
  if (tour.active && tour.callouts.length) pickCallouts(dt);
  if (light?.camera) drawFrom(light.camera, () => stage.render(actuator.drawnBounds(drawnBounds)));
  else stage.render(actuator.drawnBounds(drawnBounds));
}

const keptPosition = new Vector3();
const keptQuaternion = new Quaternion();
const keptProjection = new Matrix4();
const lookAt = new Vector3();
/** Runs `render` with the camera at `from` (see ViewerCamera), then puts the camera back. */
function drawFrom(from: ViewerCamera, render: () => void): void {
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

/** Height of the floor the model stands on (see Stage.setFloor), mm. */
let floorY = 0;
function viewerCamera(): ViewerCamera {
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

/** Embedded, share of the page's area (its smaller side) the model's bounding sphere spans: more than
 * all of it, as the squat actuator fills only about 60% of its sphere. */
const AREA_FILL = 1.3;
const sphere = new Sphere();
const fitted = new Spring(0, 0.5);
let fittedYet = false;
/**
 * Embedded, the model keeps to the page's area whichever way it is turned: the camera's distance
 * fits the model's bounding sphere (last frame's bounds) into it, easing when the area changes.
 */
function fitToArea(dt: number): void {
  bounds.getBoundingSphere(sphere);
  const half = (Math.min(area?.width ?? innerWidth, area?.height ?? innerHeight) * AREA_FILL) / 2;
  // A sphere of radius r at distance d spans focal · r / √(d² − r²) pixels from the centre.
  const goal = (sphere.radius * Math.hypot(stage.focalLength, half)) / half;
  const { camera, controls } = stage;
  if (!fittedYet) {
    fittedYet = true;
    fitted.reset(goal);
    controls.target.copy(sphere.center);
  }
  const offset = camera.position.clone().sub(controls.target).normalize();
  camera.position.copy(controls.target).addScaledVector(offset, fitted.update(goal, dt));
}
const preloader = new SectionPreloader(stage, section);
// Build the model's shaders on the driver's own threads where the browser can (parallel shader
// compile) instead of stalling the page on the first frame: the site loads this view in a frame
// of its own while its cube is on screen.
await preloader.prepareCurrent();
requestAnimationFrame((now) => {
  last = now;
  document.querySelector('#loading')!.classList.add('done');
  renderFrame(0);
  if (embedded) {
    (window as ViewerWindow).drawActuator = (elapsed, nextArea, draw, light) => {
      if (nextArea) {
        if (!area) {
          fittedYet = false;
          director.jumpShift = true;
        }
        area = new DOMRect(nextArea.left, nextArea.top, nextArea.width, nextArea.height);
      }
      renderFrame(elapsed, draw, light);
      return viewerCamera();
    };
    toPage({ actuator: 'ready', height: bounds.max.y - bounds.min.y });
  } else requestAnimationFrame(standaloneFrame);
  // Once the first frame is up, build the other cuts' shaders in the background.
  void preloader.start();
});

function standaloneFrame(now: number): void {
  renderFrame((now - last) / 1000);
  last = now;
  requestAnimationFrame(standaloneFrame);
}
