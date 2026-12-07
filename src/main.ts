import '@fontsource-variable/geist';
import '@fontsource-variable/geist-mono';
import './styles.css';
import poster720 from './assets/hero/poster-720.webp';
import poster1440 from './assets/hero/poster-1440.webp';

import { chaosToLevel, isCached, levelToChaos } from './cube/cubeFile.ts';
import { diveCamera, diveReveal, diveSun, type DiveView, type Stand, toModel } from './cube/diveCamera.ts';
import { Flight, type Pose } from './cube/flight.ts';
import { isSoftwareRenderer } from './cube/gl.ts';
import { findPedestals } from './cube/findPedestals.ts';
import type { ShowRules, Volume } from './cube/hit.ts';
import { OrbitCamera, orbitBasis, type V3 } from './cube/orbitCamera.ts';
import { clearPath, type Pedestal, sunInto } from './cube/pedestal.ts';
import { add, sub } from './cube/vec.ts';
import type { ViewerCamera, ViewerLight } from './actuator/embed.ts';
import { DEBUG_STEPS } from './cube/shaders.ts';
import { type Cube, type CubeJob, unpackCube } from './cube/unpack.ts';
import { type ColorBy, CubeView, type DebugView, type GrowingCube, type Samples, viewerSun } from './cube/view.ts';
import { CHAOS, cubeUrl, GRID, PRESETS, type Quality } from './presets.ts';
import { BORE, CENTER, FLOOR, HOME, layout as cubeLayout, MAX_DPR, type Palette, PALETTES, PLAIN_GLOW, stationPose, viewOptions } from './scene.ts';
import { PROJECTS } from './projects/content.ts';
import { LiveView } from './projects/liveView.ts';
import { ProjectStage } from './projects/stage.ts';
import { STATIONS, type Station } from './projects/stations.ts';
import { buildProjectList } from './projects/list.ts';
import { buildTabs } from './projects/tabs.ts';
import { bindHandControl } from './hands/handPanel.ts';
import { bindChoice, bindDisclosure, bindFilter, bindThreshold } from './ui/controls.ts';
import { renderContributions } from './ui/contributions.ts';
import { describeDownload, Loader, type LoaderState } from './ui/loader.ts';
import { trackNav } from './ui/navLayout.ts';
import { voxelName } from './ui/voxelName.ts';
import { reveal } from './ui/reveal.ts';

// Playback lowers the threshold, so the cube grows from its most chaotic voxels outward, holds,
// raises it again and moves to the next preset.
const SWEEP_RATE = 8; // chaos levels per real second
const HOLD_FOR = 8; // real seconds the finished cube stays up; dragging restarts the count
const RISE_FOR = 1.8; // real seconds to clear it before the next preset
const SETTLE_OVER = 8; // chaos levels before the target over which a sweep slows to a stop
const DRIFT = [0.016, 0.01, 0.0066]; // idle move, fractions of the volume per real second
const DRIFT_AFTER = 4; // real seconds after a manual move before drifting again
// A project tab flies the cube to that project's station: its preset, part of the volume, threshold
// and camera, with a bore cut towards the viewer for the project's panels.
const FLY_FOR = 1.7; // real seconds a flight takes
const DIVE_FOR = 2.6; // real seconds the camera takes down the bore at a station that dives (Station.dive)
const UNDIVE_FOR = 1.4; // and back out of it
const VOXEL_SPAN = 5; // the voxel a live view stands on is this many times the model's height
const TOUR_SWEEP_RATE = 22; // chaos levels per real second on the way to a station
const TOUR_RISE_FOR = 0.6; // real seconds to clear the cube when a station needs another preset

const COLOR_BY: Record<ColorBy, true> = { plain: true, neighbours: true, chaos: true, both: true };

const $ = <T extends HTMLElement>(sel: string) => document.querySelector<T>(sel)!;
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
const smallScreen = matchMedia('(pointer: coarse)').matches || innerWidth < 640;

// A stored choice, if it's still one of the options.
function saved<T extends string>(key: string, options: Record<T, unknown>): T | null {
  const value = localStorage.getItem(key);
  return value !== null && value in options ? (value as T) : null;
}

// ?q=low picks a quality for this visit and ?c=2.1 sets the threshold (handy for sharing and testing).
const query = new URLSearchParams(location.search);
const queryQuality = query.get('q');
const forcedQuality = queryQuality !== null && queryQuality in GRID ? (queryQuality as Quality) : null;
const savedQuality = saved('quality', GRID);
let quality: Quality = forcedQuality ?? savedQuality ?? (smallScreen ? 'low' : 'ultra'); // phones: Ultra is ~20 MB a preset
let userPickedQuality = savedQuality !== null || forcedQuality !== null;
let colorBy: ColorBy = saved('colorBy', COLOR_BY) ?? 'both';
let palette: Palette = saved('palette', PALETTES) ?? 'glacier';
type Lighting = 'studio' | 'sun';
const LIGHTING: Record<Lighting, true> = { studio: true, sun: true };
const lighting: Lighting = saved('lighting', LIGHTING) ?? 'sun';
const queryChaos = Number(query.get('c'));
let floor = chaosToLevel(query.has('c') && queryChaos >= 0 ? Math.min(queryChaos, CHAOS.max) : FLOOR);

const hero = $('.hero');
const canvas = $<HTMLCanvasElement>('.hero__canvas');
const hint = $('#sim-hint');
const statusOut = $('#sim-status');
const countOut = $('#sim-count');
const pauseBtn = $<HTMLButtonElement>('#sim-pause');
const recenterBtn = $<HTMLButtonElement>('#sim-recenter');
type DragMode = 'rotate' | 'move';

const view = CubeView.create(canvas, viewOptions(colorBy, palette, lighting === 'sun'));

// Rendering on the CPU, Ultra runs at a few frames a second; start where it can keep up.
if (view && !userPickedQuality && isSoftwareRenderer(view.gl)) quality = 'low';

const loader = new Loader($('#loader'));
if (!view) {
  // No WebGL2: show the still and drop the controls that drive it.
  $('#loader').hidden = true;
  canvas.hidden = true;
  const poster = $<HTMLImageElement>('.hero__poster');
  poster.srcset = `${poster720} 720w, ${poster1440} 1440w`;
  poster.sizes = '100vw';
  poster.hidden = false;
  $('.sim-card').hidden = true;
  hint.hidden = true;
}
// Touch has no shift key or click; two fingers move the volume (see OrbitCamera).
if (matchMedia('(pointer: coarse)').matches) hint.textContent = 'drag to turn · pinch to zoom · tap for next';

// ---------- loading cubes ----------

// Cube downloads by URL: the ones the picture wants, and the next preset's, warmed so cycling
// doesn't wait.
const cubes = new Map<string, CubeJob>();

function fetchCube(preset: number, q: Quality): CubeJob {
  const url = cubeUrl(preset, GRID[q]);
  let job = cubes.get(url);
  if (!job || job.failed) {
    job = unpackCube(url, GRID[q]);
    cubes.set(url, job);
  }
  return job;
}

/** Cancels the downloads not in `keep` (URLs), so a slow connection only carries what's wanted. */
function keepOnly(keep: string[]): void {
  for (const [url, job] of cubes) {
    if (keep.includes(url)) continue;
    job.cancel();
    cubes.delete(url);
  }
}

let presetIndex = 0; // the preset on screen
let shownVolume: Volume | null = null; // its levels, for finding the voxel a dive stops at
let wantedPreset = 0; // the one asked for last, which may still be loading
let wantedGrid = 0;
let loadToken = 0;
let putToken = 0;
let loading = false; // a cube is going onto the GPU
let top = CHAOS.levels; // just above the cube's most chaotic voxel: nothing shows here
/** The download the picture is waiting on, for the readout; `why` says why it's this quality. */
let awaited: { job: CubeJob; q: Quality; preset: number; why?: string } | null = null;
/** The load that gave up on the connection, when, and how to try it again. */
let failed: { q: Quality; at: number; again: () => void } | null = null;
const RETRY_FAILED_AFTER = 30_000; // ms after a load fails before trying it again unasked
/** A download going on screen as it comes in, sharpening (see CubeView.grow): the first cube, when
 * there's nothing else to look at. `cube` is null until its first voxels are in; `step` is the
 * spacing of the pass it's on (see coarse.ts). */
let growing: { job: CubeJob; cube: GrowingCube | null; step: number } | null = null;

type ShowOptions = { keep?: number; rise?: number; why?: string };

/**
 * Loads a preset at a quality, then sweeps it in (or stays at `keep`, a threshold), clearing the
 * cube on screen first over `rise` seconds. A cube of the preset on screen keeps its threshold. The cube on screen stays up, and live, until the new
 * one has downloaded. If the quality's file isn't at hand, a stand-in goes up first (see standIn)
 * and the full cube replaces it, at the same threshold, when it arrives.
 */
async function show(preset: number, q: Quality, { keep, rise, why }: ShowOptions = {}): Promise<void> {
  if (!view) return;
  const at = station();
  if (at?.dive && at.preset === preset && q === 'low') q = 'medium';
  const token = ++loadToken;
  wantedPreset = preset;
  wantedGrid = GRID[q];
  failed = null;
  const quick = await standIn(preset, q);
  if (token !== loadToken) return;
  const steps = quick ? [quick, q] : [q];
  keepOnly(steps.map(step => cubeUrl(preset, GRID[step])));
  try {
    for (const [i, step] of steps.entries()) {
      const job = fetchCube(preset, step);
      awaited = { job, q: step, preset, why };
      if (i === 0 && !shownVolume && !job.ready) growWhileDownloading(job, GRID[step], token, keep);
      const cube = await job.cube;
      if (token !== loadToken) return;
      const grown = growing?.job === job ? growing.cube : null;
      job.onUnpacked = null;
      growing = null;
      // The full cube's download starts once the stand-in is in, not sharing the connection with it.
      if (i + 1 < steps.length) fetchCube(preset, steps[i + 1]);
      if (i === 0 && rise && shownVolume && threshold < top) {
        await riseOut(rise);
        if (token !== loadToken) return;
      }
      // A cube replacing one of the same preset keeps the threshold it's at by then.
      const level = grown || (presetIndex === preset && shownVolume) ? threshold : keep;
      if (!(await put(cube, preset, GRID[step], level, grown)) || token !== loadToken) return;
    }
  } catch (err) {
    if (token !== loadToken) return;
    console.error(err);
    failed = { q, at: performance.now(), again: () => show(preset, q, { keep, rise }) };
    return;
  } finally {
    if (token === loadToken) awaited = null;
  }
  // Warm the next one, unless a project holds this one up; errors surface when it's shown.
  if (projectIndex === null) fetchCube((preset + 1) % PRESETS.length, q);
}

/**
 * The quality of a quicker cube to show while the full one downloads: Low (Medium at a station
 * that dives), a fiftieth the size of an Ultra file. None when the full one is at hand already, or
 * this preset is on screen, which then stays up instead, or nothing is: the full one then goes up
 * sharpening as it downloads (see growWhileDownloading).
 */
async function standIn(preset: number, q: Quality): Promise<Quality | null> {
  const quick: Quality = station()?.dive ? 'medium' : 'low';
  const url = cubeUrl(preset, GRID[q]);
  if (!shownVolume || GRID[q] <= GRID[quick] || cubes.get(url)?.ready || (presetIndex === preset && shownVolume)) return null;
  return (await isCached(url)) ? null : quick;
}

/** Puts a download on screen as it comes in, coarse to fine (see coarse.ts), starting at its
 * resting threshold. */
function growWhileDownloading(job: CubeJob, n: number, token: number, keep?: number): void {
  const mine = { job, cube: null as GrowingCube | null, step: 0 };
  growing = mine;
  job.onUnpacked = (bytes, from, to, step) => {
    mine.step = step;
    if (token !== loadToken || !view) { job.onUnpacked = null; return; }
    if (!mine.cube) {
      mine.cube = view.grow(n);
      seek(reducedMotion ? target() : keep ?? target());
      view.trail.reset(threshold);
      countOut.textContent = (n ** 3).toLocaleString('en-US');
    }
    mine.cube.add(bytes, from, to);
  };
}

/** Puts a cube on the GPU and on screen (finishing `grown`, if it was growing). False if another
 * took its place on the way. */
async function put(cube: Cube, preset: number, n: number, keep?: number, grown?: GrowingCube | null): Promise<boolean> {
  const mine = ++putToken;
  loading = true;
  await (grown ? grown.finish() : view!.load(cube.bytes, n));
  if (mine !== putToken) return false;
  loading = false;
  presetIndex = preset;
  shownVolume = { bytes: cube.bytes, n };
  top = cube.top + 1;
  countOut.textContent = (n ** 3).toLocaleString('en-US');
  resetFrameStats(); // loading stalls a few frames; don't count that as slow drawing
  seek(reducedMotion ? target() : keep ?? top);
  view!.trail.reset(threshold); // a new cube isn't new voxels
  return true;
}

/** Tries a failed load again: the load bar's button, the connection coming back, and every
 * RETRY_FAILED_AFTER. */
function retryLoad(): void {
  if (!failed) return;
  failed.again();
}
addEventListener('online', retryLoad);

// On a slow connection, when the quality is left to the site: rather than minutes on one cube, the
// best quality whose file comes in within SLOW_DOWNLOAD seconds at the speed so far.
const SLOW_DOWNLOAD = 25;
const QUALITY_ORDER: Quality[] = ['low', 'medium', 'high', 'ultra'];
function checkDownloadSpeed(): void {
  // A cube going up as it downloads has something to show the while: it stays the full one.
  if (!awaited || userPickedQuality || awaited.q !== quality || growing) return;
  const { job, q } = awaited;
  const speed = job.speed;
  const total = job.status?.total;
  if (!speed || !total || (total - job.status!.loaded) / speed <= SLOW_DOWNLOAD) return;
  // Files grow with the grid's cube.
  const fits = QUALITY_ORDER.filter(o => GRID[o] < GRID[q] && (total * (GRID[o] / GRID[q]) ** 3) / speed <= SLOW_DOWNLOAD);
  const lower = fits.at(-1) ?? 'low';
  if (lower === q) return;
  selectQuality(lower);
  setQuality(lower, 'slow connection');
}

const QUALITY_NAME: Record<Quality, string> = { low: 'Low', medium: 'Medium', high: 'High', ultra: 'Ultra' };
const STALLED_AFTER = 3000; // ms without a byte before the load bar says the connection stalled
const duration = (seconds: number) => (seconds < 90 ? `${Math.ceil(seconds)} s` : `${Math.round(seconds / 60)} min`);

// A download is most of a cube's wait, so it fills most of the bar; getting it onto the GPU the rest.
const DOWNLOAD_SHARE = 0.85;
const ordinal = (step: number) => `${step}${step % 10 === 2 ? 'nd' : 'th'}`; // the steps: 2nd, 4th, ... 32nd

/** What the load bar shows (see Loader): the cube download the picture waits on, its wait to try
 * again, its failure, or getting it onto the GPU; null when there's none. */
function loaderState(): LoaderState | null {
  if (!view) return null;
  const docked = !!shownVolume || !!growing?.cube; // a cube on screen: out of its way
  if (failed) {
    const left = Math.max(1, Math.ceil((RETRY_FAILED_AFTER - (performance.now() - failed.at)) / 1000));
    return { key: 'failed', docked, title: `Couldn't load the ${QUALITY_NAME[failed.q]} cube`, detail: `trying again in ${left} s`, fraction: 0, retry: retryLoad };
  }
  const onGpu = view.loadProgress;
  if (!awaited && onGpu === null) return null;
  const key = awaited ? awaited.job.url : 'gpu';
  const what = !shownVolume ? 'the cube' : awaited && awaited.preset !== presetIndex ? 'the next cube' : `the ${QUALITY_NAME[awaited?.q ?? quality]} cube`;
  if (onGpu !== null) return { key, docked, title: `Loading ${what}`, detail: 'building the voxels', fraction: DOWNLOAD_SHARE + (1 - DOWNLOAD_SHARE) * onGpu };
  const { job, why } = awaited!;
  const status = job.status;
  const sharpening = growing?.job === job && growing.cube ? growing : null;
  const title = sharpening ? 'Loading coarse to fine' : `Loading ${what}`;
  // As a share of the bar: a cube sharpening on screen is all download.
  const fraction = status?.total ? (status.loaded / status.total) * (sharpening ? 1 : DOWNLOAD_SHARE) : 0;
  let detail: string;
  if (!status) detail = 'connecting';
  else if (status.retryIn !== undefined) detail = describeDownload(status);
  else if (performance.now() - job.heardAt > STALLED_AFTER) detail = 'connection stalled · waiting';
  else {
    const left = job.speed && status.total > status.loaded ? ` · ${duration((status.total - status.loaded) / job.speed)} left` : '';
    const sharpness = sharpening ? (sharpening.step === 1 ? 'every voxel · ' : `every ${ordinal(sharpening.step)} voxel · `) : '';
    detail = `${why && !sharpening ? `${why} · ` : ''}${sharpness}${describeDownload(status)}${left}`;
  }
  return { key, docked, title, detail, fraction };
}

// ---------- playback: sweep, hold, rise, next ----------

// The open project, as an index into PROJECTS (null: none, and the cubes play in turn).
let projectIndex: number | null = null;
const station = (): Station | null => (projectIndex === null ? null : STATIONS[PROJECTS[projectIndex].id]);
/** The threshold the cube settles at: the open project's, or the floor. */
function target(): number {
  const at = station();
  return at ? chaosToLevel(at.lambda) : floor;
}

type Phase =
  | { name: 'sweep' }
  | { name: 'hold'; left: number }
  | { name: 'rise'; left: number; over: number; from: number };
let phase: Phase = { name: 'sweep' };
let threshold = CHAOS.levels; // in levels; fractional while it moves
let paused = reducedMotion;

/** Jumps to a threshold. At the target the cube is finished and holds. */
function seek(level: number): void {
  if (!view) return;
  threshold = level;
  phase = level === target() ? { name: 'hold', left: HOLD_FOR } : { name: 'sweep' };
}

// Resolves the rise a load waits on (see riseOut).
let riseDone: (() => void) | null = null;

/** Clears the cube on screen over `over` seconds. Resolves once it's clear, or when something else
 * takes the threshold over (a station that wants this cube after all, a drag of the slider). */
function riseOut(over: number): Promise<void> {
  riseDone?.();
  if (phase.name !== 'rise') phase = { name: 'rise', left: over, over, from: threshold };
  return new Promise(resolve => { riseDone = resolve; });
}

function settleRise(): void {
  if (!riseDone || phase.name === 'rise') return;
  const done = riseDone;
  riseDone = null;
  done();
}

/** On to the next preset. Waits for a cube still sharpening, or the connection after a failed
 * load, unless asked `byHand`. */
function riseThenNext(byHand = false): void {
  if (!view || !shownVolume || phase.name === 'rise' || loading || projectIndex !== null) return;
  if (awaited && (awaited.preset !== presetIndex || !byHand)) return; // already on the way
  if (failed && !byHand) return;
  setPaused(false);
  show((presetIndex + 1) % PRESETS.length, quality, { rise: RISE_FOR });
}

function advance(dt: number): void {
  if (!view || paused || loading) return;
  if (camera.dragging) {
    // Nothing animates under the pointer, and the finished cube waits for the drag to end.
    if (phase.name === 'hold') phase.left = HOLD_FOR;
    return;
  }
  if (phase.name === 'sweep') {
    // Down to the target as the cube grows; up to it when a station shows less than is on screen.
    // Full speed at first, then an even deceleration over the last SETTLE_OVER levels.
    const rate = projectIndex === null ? SWEEP_RATE : TOUR_SWEEP_RATE;
    const goal = target();
    const left = Math.abs(goal - threshold);
    const speed = Math.min(rate, rate * Math.sqrt(left / SETTLE_OVER));
    threshold = speed * dt >= left ? goal : threshold + Math.sign(goal - threshold) * speed * dt;
    if (threshold === goal) phase = { name: 'hold', left: HOLD_FOR };
  } else if (phase.name === 'hold') {
    if (!reducedMotion && projectIndex === null && (phase.left -= dt) <= 0) riseThenNext();
  } else {
    phase.left -= dt;
    const k = 1 - Math.max(0, phase.left / phase.over); // 0 to 1 over the rise
    threshold = phase.from + (top - phase.from) * k * k; // slow start, fast finish
    if (phase.left <= 0) phase = { name: 'sweep' }; // clear: the load waiting on it goes on (settleRise)
  }
}

// ---------- controls ----------

function setPaused(value: boolean): void {
  paused = value;
  pauseBtn.setAttribute('aria-pressed', String(value));
  pauseBtn.setAttribute('aria-label', `${value ? 'Play' : 'Pause'} simulation`);
}
setPaused(paused);
pauseBtn.addEventListener('click', () => setPaused(!paused));
$('#sim-regrow').addEventListener('click', () => riseThenNext(true));

// Dragging the threshold pauses there and makes it where later sweeps stop.
const setThreshold = bindThreshold(CHAOS.max, lambda => {
  if (!view || loading) return;
  setPaused(true);
  floor = chaosToLevel(lambda);
  seek(floor);
});

const selectQuality = bindChoice<Quality>('quality', quality, q => {
  userPickedQuality = true;
  localStorage.setItem('quality', q);
  setQuality(q);
});

function setQuality(q: Quality, why?: string): void {
  quality = q;
  if (rays === 'auto') samplesCap = autoRays(); // a different grid costs differently; let adapt() judge again
  // The preset on its way in, if one is, or this one at the threshold it's at (see show).
  show(wantedPreset, q, wantedPreset === presetIndex ? { why } : { rise: RISE_FOR, why });
}

function applyColors(): void {
  paletteField.disabled = colorBy === 'plain';
  if (!view) return;
  view.opts.colorBy = colorBy;
  view.opts.ramp = PALETTES[palette].ramp;
  view.opts.accent = colorBy === 'plain' ? PLAIN_GLOW : PALETTES[palette].glow;
}
const paletteField = $<HTMLFieldSetElement>('#palette');
bindChoice<ColorBy>('color-by', colorBy, c => { colorBy = c; localStorage.setItem('colorBy', c); applyColors(); });
bindChoice<Palette>('palette', palette, p => { palette = p; localStorage.setItem('palette', p); applyColors(); });
applyColors();

bindChoice<Lighting>('lighting', lighting, l => {
  localStorage.setItem('lighting', l);
  if (view) view.opts.sun = l === 'sun';
});

bindFilter(k => view?.setFilter(k));

// Debug views: what the ray-cast does instead of the picture. Not kept between visits.
const DEBUG_LEGENDS: Record<DebugView, [kind: 'none' | 'heat' | 'reach', text: string]> = {
  off: ['none', ''],
  steps: ['heat', `Camera-ray cells and bricks visited, per ray: 0 to ${DEBUG_STEPS.camera}+.`],
  shadow: ['heat', `Shadow-ray cells and bricks visited, per ray: 0 to ${DEBUG_STEPS.shadow}+. Sun lighting only.`],
  skips: ['heat', 'Average jump out of empty space, per camera ray: 1 brick to a 9³-brick cube. Grey: none. Pink: crossed the bore.'],
  bricks: ['none', 'First surface coloured by its 4³ brick. Dark lines are brick edges.'],
  normals: ['none', "First surface's normal, xyz as rgb."],
  depth: ['none', 'Distance to the first surface, nearer brighter.'],
  ao: ['none', 'Ambient occlusion alone.'],
  empty: ['reach', 'Empty space the brick reach knows about, as aligned blocks 1, 2, 4 and 8 bricks wide (4 to 32 voxels), in front of the surface. Ignores the bore.'],
};
const debugLegend = $('#debug-legend');
bindChoice<DebugView>('debug-view', 'off', d => {
  if (view) view.debugView = d;
  reveal(debugLegend, d !== 'off');
  if (d === 'off') return; // the legend keeps its words while it closes
  const [kind, text] = DEBUG_LEGENDS[d];
  $('#debug-legend-bar').dataset.kind = kind;
  $('#debug-legend-text').textContent = text;
});

// Whether voxels glow as they appear.
const glowSwitch = $<HTMLInputElement>('#glow');
glowSwitch.checked = localStorage.getItem('glow') === 'true';
if (view) view.opts.glow = glowSwitch.checked;
glowSwitch.addEventListener('change', () => {
  if (view) view.opts.glow = glowSwitch.checked;
  localStorage.setItem('glow', String(glowSwitch.checked));
});

// The frame rate, in the readout, when switched on in the settings.
const fpsWrap = $('#sim-fps-wrap');
const fpsOut = $('#sim-fps');
const showFps = $<HTMLInputElement>('#show-fps');
showFps.checked = localStorage.getItem('showFps') === 'true';
fpsWrap.hidden = !showFps.checked;
showFps.addEventListener('change', () => {
  reveal(fpsWrap, showFps.checked, 'inline');
  localStorage.setItem('showFps', String(showFps.checked));
});
bindDisclosure('sim-settings-toggle', 'settings');

const homeDistance = smallScreen ? HOME.phoneDistance : HOME.distance;
const camera = new OrbitCamera({
  yaw: HOME.yaw, pitch: HOME.pitch, distance: homeDistance,
  minDistance: 2, maxDistance: 8, autoRotate: reducedMotion ? 0 : HOME.autoRotate,
});
// Drags on the canvas, and on the screenshots in the bore, turn the cube; a drag across a screenshot
// doesn't also click it.
camera.attach(canvas, hero, target => target === canvas || target.closest('.shot') !== null);
hero.addEventListener('click', e => { if (camera.justDragged) e.stopPropagation(); }, true);
camera.onTap = () => { if (!reducedMotion) riseThenNext(); };
bindHandControl(camera, hero); // pinch in front of the webcam to drag, once switched on

// Moving the volume: in Move mode a drag slides it in the screen plane (shift swaps modes, two
// fingers always move), coasting on when let go mid-move (OrbitCamera). It wraps around, and drifts
// slowly while nobody touches it.
let move: [number, number, number] = [...CENTER]; // fraction of the volume per axis
let lastMove = -Infinity; // performance.now() of the last manual move
camera.onPan = (dx, dy) => {
  const { right, up } = camera.basis();
  const { focal } = layout(canvas.clientWidth, canvas.clientHeight);
  const perPx = (2 * camera.distance) / (canvas.clientHeight * focal); // world units at the cube's centre
  // The box spans 2 world units; the data under it moves the opposite way to the content.
  move = move.map((m, i) => m - ((right[i] * dx - up[i] * dy) * perPx) / 2) as typeof move;
  lastMove = performance.now();
};
recenterBtn.addEventListener('click', () => { move = [...CENTER]; lastMove = performance.now(); });

function drift(dt: number): void {
  if (projectIndex !== null || flight) return; // a station is one part of the volume, so it stays put
  if (reducedMotion || paused || camera.dragging || performance.now() - lastMove < DRIFT_AFTER * 1000) return;
  move = move.map((m, i) => m + DRIFT[i] * dt) as typeof move;
}

// The cursor shows what a drag will do; holding shift swaps it.
let dragMode: DragMode = 'rotate';
const showDragMode = (shift: boolean) => canvas.classList.toggle('is-move', (dragMode === 'move') !== shift);
bindChoice<DragMode>('drag', dragMode, m => {
  dragMode = m;
  camera.panMode = m === 'move';
  showDragMode(false);
});
addEventListener('keydown', e => { if (e.key === 'Shift') showDragMode(true); });
addEventListener('keyup', e => { if (e.key === 'Shift') showDragMode(false); });
addEventListener('blur', () => showDragMode(false));

// ---------- projects ----------

let flight: Flight | null = null;
let tour = 0; // 0 at home, 1 parked at a station; in between while flying
let boreAxis: V3 = [0, 0, 1];
let bore = BORE; // the bore's radius at a station
let onward: Pose | null = null; // where to fly once the current flight (back out of a dive) ends

function currentPose(): Pose {
  return { yaw: camera.yaw, pitch: camera.pitch, distance: camera.distance, move, axis: boreAxis, bore, tour, dive };
}

function applyPose(pose: Pose): void {
  camera.yaw = pose.yaw;
  camera.pitch = pose.pitch;
  camera.distance = pose.distance;
  move = pose.move;
  boreAxis = pose.axis;
  bore = pose.bore;
  tour = pose.tour;
  dive = pose.dive;
}

/** Back out to the whole cube, facing the way the camera already does. */
function homePose(): Pose {
  return { ...currentPose(), pitch: HOME.pitch, distance: homeDistance, tour: 0, dive: 0 };
}

// ---------- the dive ----------

// At a station that dives (Station.dive), the project's live view stands on a voxel: one near the
// cube's centre with room around it (pedestal.ts), VOXEL_SPAN times the model's height. Once the
// camera reaches the station it goes on down the bore to the live view's own camera, and from then
// on the cube is drawn from that camera, so turning the model turns the cube around it too. `dive`
// runs from 0 at the station to 1 at the bottom.
let dive = 0;
/** Voxels to stand on at the open station, best first (null while searching), and the search they came from. */
let pedestals: Pedestal[] | null = null;
let pedestalsFor = '';
/** Where the live view stands, and the search it was picked from. */
let stand: Stand | null = null;
let standFor = '';
let departureCamera: ViewerCamera | null = null;
const POCKET = 3; // cells of empty space a pedestal needs above it (pedestal.ts)

/** The open project's live view slot, if it has one (see ProjectContent.viewer). */
const liveSlot = (): HTMLElement | null => (projectIndex === null ? null : stage.liveSlot(projectIndex));

/** What decides which voxels show at a station, once the cube there has grown (see hit.ts). */
function stationRules(at: Station, n: number): ShowRules {
  const { forward } = orbitBasis(at.yaw, at.pitch, at.distance);
  return {
    k: view!.filterK, threshold: chaosToLevel(at.lambda), levels: CHAOS.levels, offset: at.move.map(m => m * n) as V3,
    carve: [-forward[0], -forward[1], -forward[2], at.bore ?? BORE],
  };
}

/** Looks for pedestals on a worker once the station's cube is on screen (again if its grid changes). */
function searchPedestals(at: Station): void {
  if (!view || !shownVolume || loading || presetIndex !== at.preset || shownVolume.n !== view.size) return;
  const key = JSON.stringify([projectIndex, shownVolume.n, view.filterK]);
  if (key === pedestalsFor) return;
  pedestalsFor = key;
  pedestals = null;
  const { eye, forward, right, up } = orbitBasis(at.yaw, at.pitch, at.distance);
  const { focal } = cubeLayout(canvas.clientWidth, canvas.clientHeight, stacked.matches, 1);
  findPedestals(shownVolume, {
    rules: stationRules(at, shownVolume.n), eye, forward, right, up, focal, reach: [0.9, 0.6], rays: 64, pocket: POCKET,
  }).then(found => { if (key === pedestalsFor) pedestals = found; }, err => console.error(err));
}

/** Draw the cube from the orbit camera, transitioning to the live view's camera during the dive. */
function viewCamera(w: number, h: number): DiveView {
  if (sharedView) return sharedView;
  const lens = layout(w, h);
  const basis = camera.basis();
  const seen = departureCamera ?? liveView.camera;
  if (dive <= 0 || !stand || !seen) return { basis, ...lens };
  return diveCamera(dive, stand, seen, basis, lens);
}

/** The camera the cube and the live view are both drawn from this frame, on the way down (see liveLight). */
let sharedView: DiveView | null = null;

/** Where the sun is this frame (null: in its usual place, relative to the viewer). */
function sunNow(): V3 | null {
  return dive > 0 && stand ? diveSun(dive, viewerSun(camera.basis()), stand) : null;
}

/**
 * What the live view is lit and drawn with: the cube's sun, and on the way down the cube's camera,
 * so the model is in sight all the way and sits still on its voxel.
 */
function liveLight(): ViewerLight | undefined {
  const sun = sunNow();
  if (!stand || !sun) return undefined;
  const light: ViewerLight = { sun: toModel(stand, sun) };
  if (dive < 1 && liveView.camera) {
    sharedView = viewCamera(canvas.width, canvas.height);
    const { eye, forward } = sharedView.basis;
    const model = (p: V3) => toModel(stand!, sub(p, stand!.top), stand!.scale);
    light.camera = { eye: model(eye), target: model(add(eye, forward.map(f => f * 0.01) as V3)), focal: sharedView.focal, shift: sharedView.shift };
  }
  return light;
}

/**
 * Picks where the live view stands: the best pedestal the camera can get down to from the station
 * without passing through a voxel, nor losing sight of the model on the way, turned so the camera
 * comes down on the station's side of it. The sun then shines down onto it through the gap it is
 * seen through, or another one above it.
 */
function chooseStand(at: Station): boolean {
  const seen = liveView.camera;
  if (!pedestals || !seen || !shownVolume || !liveView.height) return false;
  const volume = shownVolume;
  const scaleBy = 2 / volume.n / (VOXEL_SPAN * liveView.height);
  const from = camera.basis();
  const lens = cubeLayout(canvas.clientWidth, canvas.clientHeight, stacked.matches, 1);
  const rules = stationRules(at, volume.n);
  const usualSun = viewerSun(from);
  let fallback: Stand | null = null;
  for (const pedestal of pedestals) {
    const target = add(pedestal.top, [0, seen.target[1] * scaleBy, 0]);
    const turn = Math.atan2(from.eye[0] - target[0], from.eye[2] - target[2]) - Math.atan2(seen.eye[0] - seen.target[0], seen.eye[2] - seen.target[2]);
    const candidate = { top: pedestal.top, turn, scale: scaleBy, sun: usualSun };
    const path = Array.from({ length: 41 }, (_, i) => diveCamera(i / 40, candidate, seen, from, lens).basis.eye);
    if (!clearPath(volume, rules, path) || !path.every(eye => clearPath(volume, rules, [eye, target]))) continue;
    const sun = sunInto(volume, rules, pedestal.top, usualSun);
    if (sun) {
      stand = { ...candidate, sun };
      return true;
    }
    fallback ??= candidate;
  }
  stand = fallback;
  return stand !== null;
}

/**
 * At a station that dives: runs the live view once the camera arrives, so it frames itself, then
 * picks where it stands and starts down; shows it at the bottom. With nowhere to stand (no pedestal
 * found, or no clear way down), it shows the live view at the station instead.
 */
function stepDive(elapsed: number): void {
  const at = station();
  liveView.reveal(diveReveal(dive));
  if (dive === 0) departureCamera = null;
  if (!at?.dive || !view) {
    if (dive === 0) {
      camera.still = false;
      if (projectIndex === null) hero.classList.remove('is-touring');
    }
    liveView.set('stopped');
    liveView.draw(elapsed, liveLight()); // on the way back up, it stays in sight on its voxel
    hero.classList.remove('is-deep');
    return;
  }
  searchPedestals(at);
  const arrived = !flight || dive > 0;
  const deep = !flight && dive === 1;
  const viewer = projectIndex === null ? undefined : PROJECTS[projectIndex].viewer;
  // The iframe shares the renderer thread. Start it at rest between the flight and dive.
  if (viewer && !flight && phase.name === 'hold' && !loading) liveView.load(viewer);
  liveView.set(deep ? 'shown' : arrived ? 'running' : 'stopped');
  const slot = liveSlot();
  if (arrived && slot) liveView.place(slot.getBoundingClientRect());
  liveView.draw(elapsed, liveLight());
  const ready = phase.name === 'hold' && pedestals !== null && liveView.framed;
  if (!flight && dive === 0 && ready) {
    standFor = pedestalsFor;
    const to = { ...currentPose(), dive: 1 };
    if (!chooseStand(at)) stand = null;
    if (reducedMotion || !stand) applyPose(to);
    else flight = new Flight(currentPose(), to, DIVE_FOR);
  } else if (deep && stand && ready && standFor !== pedestalsFor) {
    // The cube changed under it (the grid size adapting, say): stand on a voxel of the new one.
    standFor = pedestalsFor;
    if (!chooseStand(at)) stand = null;
  }
  hero.classList.toggle('is-deep', !flight && dive === 1);
}

const stage = new ProjectStage($('#stage'), PROJECTS, STATIONS, () => openProject(null),
  step => { if (projectIndex !== null) openProject((projectIndex + step + PROJECTS.length) % PROJECTS.length); },
  () => liveView.explain());
// A live view's explainer takes the screen: the project's panels make way while it's open.
const liveView = new LiveView($('#live'), {
  tour: open => hero.classList.toggle('is-explaining', open),
  escape: () => openProject(null),
});
// The logo and the header's "Main menu" button both go back to the whole cube.
const mainMenu = $<HTMLButtonElement>('#main-menu');
function goHome(): void {
  openProject(null);
  scrollTo({ top: 0, behavior: reducedMotion ? 'auto' : 'smooth' });
}
mainMenu.addEventListener('click', goHome);
$('.nav__brand').addEventListener('click', e => { e.preventDefault(); goHome(); });
const selectTab = buildTabs($('#project-tabs'), PROJECTS, index => openProject(index));
trackNav($('#nav-card')); // after the tabs are in
voxelName($('.id-card h1'), reducedMotion);
renderContributions($('#contributions'));
// The list below the cube; its buttons go back up and fly there.
const viewInCube = view ? (index: number) => {
  hero.scrollIntoView({ behavior: reducedMotion ? 'auto' : 'smooth' });
  openProject(index);
} : null;
buildProjectList($('#project-list'), PROJECTS, project => !project.mechanical, viewInCube);
buildProjectList($('#mechanical-list'), PROJECTS, project => !!project.mechanical, viewInCube);

/** Opens a project (null: back to the whole cube): flies there, or jumps with `instant`. */
function openProject(index: number | null, instant = false): void {
  if (index === projectIndex) return;
  projectIndex = index;
  selectTab(index);
  mainMenu.hidden = index === null; // it fades in and out by itself (see .nav__menu)
  $('#nav-source').hidden = index !== null; // the whole cube's view only
  // "Main menu" takes the place of the link to the list while a project is open.
  reveal($('#nav-projects'), index === null, 'inline');
  stage.show(index);
  // On phones the tour fills the viewport. Keep it that size until the reverse dive reaches the station.
  hero.classList.toggle('is-touring', index !== null || (dive > 0 && !reducedMotion));
  if (index !== null) hero.classList.add('has-toured'); // see .hero__inner in styles.css
  history.replaceState(null, '', index === null ? location.pathname + location.search : `#${PROJECTS[index].id}`);
  if (!view) return;

  const at = station();
  camera.stop();
  camera.still = dive > 0 || !!at?.dive;
  camera.autoRotate = 0;
  lastMove = performance.now();
  const to = at ? stationPose(at) : homePose();
  onward = null;
  if (instant || reducedMotion) { applyPose(to); flight = null; }
  // Out of a dive first, straight back up the bore, then on.
  else if (dive > 0) {
    departureCamera ??= liveView.camera;
    flight = new Flight(currentPose(), { ...currentPose(), dive: 0 }, UNDIVE_FOR * dive);
    onward = to;
  }
  else flight = new Flight(currentPose(), to, FLY_FOR);
  if (!instant && !onward) startProjectPlayback(at);
}

/** Run the next station's cube after leaving the voxel and starting the next flight. */
function startProjectPlayback(at: Station | null): void {
  const needsCube = at !== null && (at.preset !== wantedPreset || (at.dive && wantedGrid < GRID.medium));
  if (reducedMotion) {
    if (needsCube) show(at.preset, quality);
    else if (!loading) seek(target());
    return;
  }
  setPaused(false);
  if (needsCube) show(at.preset, quality, { rise: TOUR_RISE_FOR });
  // Sweep to the new target. A cube clearing for the next preset keeps clearing on the way home,
  // but stays for a station that wants it.
  else if (!loading && (phase.name !== 'rise' || at)) phase = { name: 'sweep' };
}

addEventListener('keydown', e => {
  if (projectIndex === null || e.altKey || e.ctrlKey || e.metaKey) return;
  if (liveView.explaining) {
    if (e.key === 'Escape') liveView.closeTour();
    return; // the explainer has the arrow keys
  }
  if (e.key === 'Escape') openProject(null);
  const step = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
  if (step && !(e.target instanceof HTMLInputElement)) openProject((projectIndex + step + PROJECTS.length) % PROJECTS.length);
});

// ---------- drawing ----------

// Where the cube sits (see scene.ts); narrow screens stack the canvas above the cards.
const stacked = matchMedia('(max-width: 720px)');
const layout = (w: number, h: number) => cubeLayout(w, h, stacked.matches, tour);

type Rays = 'auto' | '1' | '2' | '4';
type Resolution = 'auto' | '50' | '75' | '100';
let rays: Rays = saved<Rays>('rays', { auto: true, 1: true, 2: true, 4: true }) ?? 'auto';
let resolution: Resolution = saved<Resolution>('resolution', { auto: true, 50: true, 75: true, 100: true }) ?? 'auto';
let renderScale = resolution === 'auto' ? 1 : Number(resolution) / 100;
// With temporal AA on, a lower render resolution casts the rays at it and upscales them in the
// history (temporal upscaling, see accumulate.ts), at full resolution on screen; without it, the
// canvas itself is smaller and the browser stretches it. On Auto, a moving picture casts its rays
// at MOVING_SCALE (bench/ab.mjs at 67%: orbit, drag, sweep and flight in 0.55-0.76 of the time, and
// the quality gate passes; 50% failed it narrowly while orbiting), and a still one at the adapted
// resolution, full unless frames run long. ?taau=67 pins the rays' resolution while the picture
// moves, in %, for this visit, over the setting (handy for comparing); still pictures then get a
// ray per pixel, for their shadow noise. A picked resolution is for still pictures too, as on a
// weak GPU they are slow as well.
const MOVING_SCALE = 0.67;
const queryTaau = Number(query.get('taau'));
const taauScale = query.has('taau') && queryTaau >= 25 && queryTaau <= 100 ? queryTaau / 100 : null;
// Several rays per pixel stop pixel-sized voxels flashing as the volume drifts, but each costs
// another full trace. Only the finished (or paused) cube gets them: while the threshold sweeps,
// voxels change every frame anyway, and few showing makes rays long.
//
// The cube also accumulates its rays over frames (Temporal AA, see accumulate.ts), at about a
// tenth more than the cost of its rays. Measured against a 64-ray image, one ray accumulated comes
// out about as close as four rays without it, and two accumulated a little closer, so Auto starts
// there. While the threshold sweeps or the camera flies to a station it still accumulates, over a
// short history, so the single ray's shadow noise averages out instead of crawling.
const temporalSwitch = $<HTMLInputElement>('#temporal-aa');
temporalSwitch.checked = localStorage.getItem('temporalAA') !== 'false';
temporalSwitch.disabled = !view?.canAccumulate;
const temporal = () => temporalSwitch.checked && !!view?.canAccumulate;
const autoRays = (): Samples => (temporal() ? 2 : 4);
let samplesCap: Samples = rays === 'auto' ? autoRays() : (Number(rays) as Samples);
temporalSwitch.addEventListener('change', () => {
  localStorage.setItem('temporalAA', String(temporalSwitch.checked));
  if (rays === 'auto') samplesCap = autoRays();
  resetFrameStats();
});

// Frame times since the ray count last changed, judged in windows by their median, so a single
// stall doesn't count. `skip` is in seconds.
const frameStats = { samples: 0, skip: 0, times: [] as number[], slowWindows: 0 };
function resetFrameStats(): void { frameStats.samples = 0; }

// Rays per pixel and render resolution: fixed, or left to adapt().
bindChoice<Rays>('rays', rays, r => {
  rays = r;
  localStorage.setItem('rays', r);
  samplesCap = r === 'auto' ? autoRays() : (Number(r) as Samples);
  resetFrameStats();
});
bindChoice<Resolution>('resolution', resolution, r => {
  resolution = r;
  localStorage.setItem('resolution', r);
  renderScale = r === 'auto' ? 1 : Number(r) / 100;
  resetFrameStats();
});

// When frames run long: fewer rays per pixel first, then lower render resolution, then the grid,
// each only where the settings leave it on Auto. Smooth motion matters more than the extra rays, so those go as soon
// as a third of a second runs below 50 fps, and all at once below 25 fps: at a station, where the
// rays are long, extra rays can take frames past 100 ms, and going down one step per 20 of those
// frames lagged for seconds. The rest wait for two windows of 1.5 s below 40 fps, so the GPU
// clocking up when the cube settles doesn't count, or one window below 15 fps.
function adapt(dt: number): void {
  if (!view || loading || growing) return;
  if (view.samples !== frameStats.samples) {
    // The frame the ray count changes on, and the next tenth of a second while the GPU clocks up,
    // don't count.
    Object.assign(frameStats, { samples: view.samples, skip: 0.1, times: [], slowWindows: 0 });
    return;
  }
  if (frameStats.skip > 0) { frameStats.skip -= dt; return; }
  const supersampling = view.samples > 1;
  frameStats.times.push(dt);
  const count = frameStats.times.length;
  // Extra rays are judged over 20 frames or a third of a second, the rest over 90 frames or 1.5 s,
  // whichever comes first (at least 3 frames). Counting time too matters on a weak GPU: at 4 fps,
  // 90 frames alone took over 20 s per window.
  const elapsed = frameStats.times.reduce((sum, t) => sum + t, 0);
  const windowDone = supersampling
    ? count >= 20 || (count >= 3 && elapsed >= 1 / 3)
    : count >= 90 || (count >= 3 && elapsed >= 1.5);
  if (!windowDone) return;
  const median = frameStats.times.sort((a, b) => a - b)[frameStats.times.length >> 1];
  frameStats.times = [];
  if (supersampling) {
    if (rays !== 'auto') return; // picked in the settings: keep it
    if (median > 1 / 25) samplesCap = 1;
    else if (median > 1 / 50) samplesCap = view.samples === 4 ? 2 : 1;
    return;
  }
  if (dive > 0 || station()?.dive) return; // keep the actuator's resolution and grid fixed
  if (median <= 1 / 40) { frameStats.slowWindows = 0; return; }
  // Below 15 fps it can't be the GPU clocking up: step down after one window, not two.
  if (++frameStats.slowWindows < 2 && median <= 1 / 15) return;
  frameStats.slowWindows = 0;
  // 75%, then 50%: with temporal upscaling the history keeps most of the sharpness.
  if (resolution === 'auto' && taauScale === null && renderScale > 0.5) {
    renderScale = renderScale > 0.75 ? 0.75 : 0.5;
  } else if (!userPickedQuality && quality !== 'low') {
    const order: Quality[] = ['low', 'medium', 'high', 'ultra'];
    const lower = order[order.indexOf(quality) - 1];
    selectQuality(lower);
    setQuality(lower);
    if (resolution === 'auto') renderScale = 1;
  }
}

function draw(): void {
  if (!view) return;
  const upscale = temporal();
  const deviceRatio = Math.min(window.devicePixelRatio || 1, MAX_DPR);
  const liveScene = dive > 0 || station()?.dive;
  const automatic = resolution === 'auto' && taauScale === null;
  const preferredScale = taauScale ?? renderScale;
  const movingScale = automatic ? Math.min(MOVING_SCALE, renderScale) : preferredScale;
  // Keep at least 75% of the backing resolution and one ray pixel per CSS pixel where possible.
  const liveFloor = Math.min(1, Math.max(0.75, 1 / deviceRatio));
  const scale = liveScene ? Math.max(liveFloor, automatic ? 1 : preferredScale) : preferredScale;
  const moving = liveScene ? Math.max(liveFloor, movingScale) : movingScale;
  const dpr = deviceRatio * (upscale ? 1 : scale);
  const w = Math.round(canvas.clientWidth * dpr), h = Math.round(canvas.clientHeight * dpr);
  if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
  const { basis, shift, focal, focus } = viewCamera(w, h);
  sharedView = null;
  const lens = JSON.stringify([basis, shift, focal]);
  const cameraMoved = lens !== lastLens; // at a live view, its camera moves the cube's
  lastLens = lens;
  view.threshold = threshold;
  const still = (paused || phase.name === 'hold') && !flight && !(dive > 0 && cameraMoved);
  view.samples = still ? samplesCap : 1;
  view.accumulate = upscale;
  view.renderScale = upscale ? moving : 1;
  view.stillScale = upscale && taauScale === null ? scale : 1;
  view.settled = still;
  view.offset = move.map(m => m * view.size) as typeof move;
  view.carve = [...boreAxis, bore * tour];
  view.sunDir = sunNow();
  view.draw(basis, w, h, shift, focal, focus);
}
let lastLens = '';

/** Puts the project panels where this frame's camera sees them. */
function placeStage(): void {
  const w = canvas.clientWidth, h = canvas.clientHeight;
  const { shift, focal } = layout(w, h);
  stage.flat = !view;
  stage.place(camera.basis(), camera.distance, {
    centreX: w / 2 + (shift[0] * h) / 2, centreY: h / 2 - (shift[1] * h) / 2, perspective: (focal * h) / 2, width: w, height: h,
  }, camera.turning);
}

/** The readout under the voxel count: the threshold (where it's heading before there's a cube; the
 * load bar has the loading). */
function statusText(): string {
  const level = shownVolume || growing?.cube ? Math.min(threshold, CHAOS.levels - 1) : target();
  return `λ ≥ ${levelToChaos(level).toFixed(2)}/s`;
}

let heroVisible = true;
new IntersectionObserver(([e]) => { heroVisible = e.isIntersecting; }).observe(hero);

let last = performance.now();
let readoutClock = 0;
const fpsCount = { frames: 0, since: performance.now() };
function frame(now: number): void {
  const elapsed = (now - last) / 1000;
  const dt = Math.min(0.1, elapsed);
  last = now;
  // Averaged over half a second, so the number is readable.
  fpsCount.frames++;
  if (now - fpsCount.since >= 500) {
    if (!fpsWrap.hidden) fpsOut.textContent = String(Math.round((fpsCount.frames * 1000) / (now - fpsCount.since)));
    fpsCount.frames = 0;
    fpsCount.since = now;
  }
  if (view && heroVisible && !document.hidden) {
    camera.update(dt);
    if (flight) {
      applyPose(flight.step(dt));
      if (flight.done) {
        flight = onward ? new Flight(currentPose(), onward, FLY_FOR) : null;
        onward = null;
        if (flight) startProjectPlayback(station());
        else if (projectIndex === null && !reducedMotion) camera.autoRotate = HOME.autoRotate;
      }
    }
    stepDive(elapsed);
    if (!onward) advance(dt);
    settleRise();
    view.trail.record(threshold, dt);
    loader.update(loaderState());
    drift(dt);
    draw();
    placeStage();
    if (!reducedMotion) adapt(dt);
    setThreshold(levelToChaos(Math.min(threshold, CHAOS.levels - 1)));
    if ((readoutClock += dt) > 0.1) {
      readoutClock = 0;
      statusOut.textContent = statusText();
      checkDownloadSpeed();
      if (failed && now - failed.at > RETRY_FAILED_AFTER) retryLoad();
    }
  }
  requestAnimationFrame(frame);
}

// A link to #<project id> opens on that project.
const linkedProject = () => PROJECTS.findIndex(project => `#${project.id}` === location.hash);
const linked = linkedProject();
if (linked >= 0) openProject(linked, true);
addEventListener('hashchange', () => { if (linkedProject() >= 0) openProject(linkedProject()); });
placeStage();

if (view) {
  show(station()?.preset ?? 0, quality, { keep: query.has('c') && linked < 0 ? floor : undefined });
  requestAnimationFrame(frame);
}
