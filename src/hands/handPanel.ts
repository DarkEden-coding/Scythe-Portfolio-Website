// Hand control's pop-up, opened by the camera button on the sim card. The camera only starts from
// its "Use camera" button, and nothing is remembered: every visit starts with it off. While it's on,
// the button carries a red dot, the pop-up shows the webcam with the hands the tracker sees drawn
// over it and a meter of how closed the pinch is, and a ring over the cube follows each hand.
// Opening a project hides the sim card, and with it that dot, so the camera turns off then.

import { el } from '../ui/dom.ts';
import { PINCH_START, type Landmark } from './gesture.ts';
import { HandControl, type GrabCamera, type HandCursor } from './handControl.ts';
import { HandTracker, type HandFrame, TrackerError } from './tracker.ts';

// The hand's bones, by landmark index: the palm, then each finger from its knuckle out.
const BONES = [
  [0, 1], [0, 5], [5, 9], [9, 13], [13, 17], [0, 17],
  [1, 2], [2, 3], [3, 4], [5, 6], [6, 7], [7, 8], [9, 10], [10, 11], [11, 12], [13, 14], [14, 15], [15, 16], [17, 18], [18, 19], [19, 20],
];
const THUMB_TIP = 4, INDEX_TIP = 8;
const INK = '#edece9';
const ACCENT = '#ff4044';

const byId = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

/** Wires the camera button (#hand-toggle) and its pop-up (#hand-pop), drawing cursors over `host`. */
export function bindHandControl(camera: GrabCamera, host: HTMLElement): void {
  const button = byId<HTMLButtonElement>('hand-toggle');
  const pop = byId('hand-pop');
  const canvas = byId<HTMLCanvasElement>('hand-canvas');
  const idle = byId('hand-idle');
  const start = byId<HTMLButtonElement>('hand-start');
  const state = byId('hand-state');
  const stateText = byId('hand-state-text');
  const meter = byId('hand-meter');
  const bar = byId('hand-bar');
  const note = byId('hand-note');
  const usualNote = note.textContent;
  const ctx = canvas.getContext('2d')!;
  meter.style.setProperty('--pinch-mark', String(1 - PINCH_START));

  const cursors = [el('div', 'hand-cursor'), el('div', 'hand-cursor')];
  cursors.forEach(cursor => { cursor.hidden = true; cursor.setAttribute('aria-hidden', 'true'); host.append(cursor); });
  let shown: HandCursor[] = [];
  let hovered: HTMLElement[] = [];
  const drawCursors = (hands: HandCursor[]) => {
    shown = hands;
    const over = hands.map(hand => pressableAt(hand.x, hand.y)).filter((t): t is HTMLElement => t !== null);
    hovered.filter(t => !over.includes(t)).forEach(t => t.classList.remove('is-hand-hover'));
    over.forEach(t => t.classList.add('is-hand-hover'));
    hovered = over;
    cursors.forEach((cursor, i) => {
      const hand = hands[i];
      cursor.hidden = !hand;
      if (!hand) return;
      cursor.classList.toggle('is-pinched', hand.pinched);
      cursor.style.transform = `translate(${hand.x * host.clientWidth}px, ${hand.y * host.clientHeight}px)`;
    });
  };

  // The mode switch: which way a hand's drag goes, the settings' "Drag to" choice by another name.
  const modeSwitch = byId('hand-mode');
  const modeButtons = [...modeSwitch.querySelectorAll<HTMLButtonElement>('button')];
  const dragInputs = [...document.querySelectorAll<HTMLInputElement>('#drag input')];
  const showMode = () => {
    const mode = dragInputs.find(input => input.checked)?.value;
    modeButtons.forEach(b => b.setAttribute('aria-pressed', String(b.dataset.mode === mode)));
  };
  const currentMode = () => dragInputs.find(input => input.checked)?.value ?? null;
  const selectMode = (mode: string | null | undefined) => {
    const input = dragInputs.find(i => i.value === mode);
    if (!input || input.checked) return;
    input.checked = true;
    input.dispatchEvent(new Event('change'));
  };
  dragInputs.forEach(input => input.addEventListener('change', showMode));
  modeButtons.forEach(b => b.addEventListener('click', () => selectMode(b.dataset.mode)));
  // Hands start out scrolling through the cube; the mouse gets its own mode back after.
  let modeBefore: string | null = null;

  /** What a hand's cursor is over that a pinch can press, if anything. */
  const pressableAt = (x: number, y: number): HTMLElement | null => {
    const rect = host.getBoundingClientRect();
    const hit = document.elementFromPoint(rect.left + x * rect.width, rect.top + y * rect.height);
    return hit?.closest<HTMLElement>('[data-hand-press]') ?? null;
  };
  const press = (x: number, y: number) => {
    const target = pressableAt(x, y);
    if (!target) return false;
    target.click();
    target.classList.add('is-hand-press');
    setTimeout(() => target.classList.remove('is-hand-press'), 150);
    return true;
  };

  const control = new HandControl(camera, drawCursors, press);
  let tracker: HandTracker | null = null;
  let latest: HandFrame | null = null;
  let starting = false;
  let frameRequest = 0;

  const loop = () => {
    control.step();
    if (!pop.hidden && tracker) drawPreview(tracker.video);
    frameRequest = requestAnimationFrame(loop);
  };

  /** The webcam, mirrored so it moves as a mirror would, with each hand's bones over it. */
  function drawPreview(video: HTMLVideoElement): void {
    const dpr = Math.min(2, devicePixelRatio);
    const w = Math.round(canvas.clientWidth * dpr), h = Math.round(canvas.clientHeight * dpr);
    if (canvas.width !== w || canvas.height !== h) Object.assign(canvas, { width: w, height: h });
    // Cover the canvas with the video, centred, then mirror it.
    const scale = Math.max(w / video.videoWidth, h / video.videoHeight);
    const vw = video.videoWidth * scale, vh = video.videoHeight * scale;
    const ox = (w - vw) / 2, oy = (h - vh) / 2;
    ctx.setTransform(-1, 0, 0, 1, w, 0);
    ctx.drawImage(video, ox, oy, vw, vh);
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = 'rgba(22, 22, 24, 0.35)'; // dims the video so the hands read
    ctx.fillRect(0, 0, w, h);

    const at = (p: Landmark): [number, number] => [w - (ox + p.x * vw), oy + p.y * vh];
    for (const hand of latest?.hands ?? []) {
      const pts = hand.image.map(at);
      const pinched = pinchedNear(pts[THUMB_TIP], pts[INDEX_TIP], w, h);
      ctx.lineCap = 'round';
      ctx.lineWidth = 2 * dpr;
      ctx.strokeStyle = 'rgba(237, 236, 233, 0.75)';
      ctx.beginPath();
      for (const [a, b] of BONES) { ctx.moveTo(...pts[a]); ctx.lineTo(...pts[b]); }
      ctx.stroke();
      ctx.fillStyle = INK;
      for (const [x, y] of pts) { ctx.beginPath(); ctx.arc(x, y, 2.2 * dpr, 0, Math.PI * 2); ctx.fill(); }
      // The pinch: a line between thumb and index tips, solid red while it holds.
      ctx.lineWidth = (pinched ? 3 : 1.5) * dpr;
      ctx.strokeStyle = pinched ? ACCENT : INK;
      ctx.setLineDash(pinched ? [] : [4 * dpr, 4 * dpr]);
      ctx.beginPath(); ctx.moveTo(...pts[THUMB_TIP]); ctx.lineTo(...pts[INDEX_TIP]); ctx.stroke();
      ctx.setLineDash([]);
      ctx.fillStyle = pinched ? ACCENT : INK;
      for (const i of [THUMB_TIP, INDEX_TIP]) { ctx.beginPath(); ctx.arc(...pts[i], 4.5 * dpr, 0, Math.PI * 2); ctx.fill(); }
    }

    const closest = shown.reduce<HandCursor | null>((best, hand) => (!best || hand.ratio < best.ratio ? hand : best), null);
    bar.style.width = `${(closest ? Math.max(0, Math.min(1, 1 - closest.ratio)) : 0) * 100}%`;
    bar.classList.toggle('is-pinched', closest?.pinched ?? false);
    const held = shown.filter(hand => hand.pinched).length;
    stateText.textContent = held ? 'Grabbing the cube' : shown.length ? 'Pinch to grab' : 'Show a hand';
  }

  /** Whether the cursor nearest this pinch (between the tips, in canvas pixels) is pinching. */
  function pinchedNear(a: [number, number], b: [number, number], w: number, h: number): boolean {
    const x = (a[0] + b[0]) / 2 / w, y = (a[1] + b[1]) / 2 / h;
    let best: HandCursor | null = null, bestD = Infinity;
    for (const hand of shown) {
      const d = Math.hypot(hand.x - x, hand.y - y);
      if (d < bestD) { best = hand; bestD = d; }
    }
    return best?.pinched ?? false;
  }

  const showLive = (live: boolean) => {
    idle.hidden = live;
    state.hidden = !live;
    meter.hidden = !live;
    button.classList.toggle('is-live', live);
    modeSwitch.hidden = !live;
    showMode();
    if (!live) ctx.clearRect(0, 0, canvas.width, canvas.height);
  };

  const turnOff = () => {
    if (tracker) selectMode(modeBefore);
    tracker?.stop();
    tracker = null;
    latest = null;
    cancelAnimationFrame(frameRequest);
    control.clear();
    showLive(false);
  };

  const turnOn = async () => {
    if (starting || tracker) return;
    starting = true;
    note.textContent = usualNote;
    note.classList.remove('is-error');
    start.disabled = true;
    start.textContent = 'Starting camera…';
    try {
      tracker = await HandTracker.start(frame => { latest = frame; control.onFrame(frame); });
      modeBefore = currentMode();
      selectMode('move');
      showLive(true);
      frameRequest = requestAnimationFrame(loop);
    } catch (err) {
      turnOff();
      note.textContent = err instanceof TrackerError ? err.message : 'Hand control couldn’t start.';
      note.classList.add('is-error');
    } finally {
      starting = false;
      start.disabled = false;
      start.textContent = 'Use camera';
    }
  };

  const setOpen = (open: boolean) => {
    pop.hidden = !open;
    button.setAttribute('aria-expanded', String(open));
  };

  button.addEventListener('click', () => setOpen(pop.hidden));
  byId('hand-close').addEventListener('click', () => { setOpen(false); button.focus(); });
  pop.addEventListener('keydown', e => { if (e.key === 'Escape') { setOpen(false); button.focus(); } });
  start.addEventListener('click', turnOn);
  byId('hand-off').addEventListener('click', turnOff);
  // A project opening hides the sim card, and the button's dot with it.
  new MutationObserver(() => { if (host.classList.contains('is-touring') && tracker) turnOff(); })
    .observe(host, { attributes: true, attributeFilter: ['class'] });
}
