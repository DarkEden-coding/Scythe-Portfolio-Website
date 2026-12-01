// The name in the id card as a voxel object: the heading's own text, traced at VOXELS_PER_EM and
// drawn as cubes (voxelNameRender.ts) on a canvas laid over it, where the text was. It sways, leans
// towards the pointer, and a click breaks it apart; once the pieces are gone it builds itself
// again. The heading's text stays in the page for screen readers and search; without WebGL2 it is
// all there is.

import { type Chunk, chunkOf, NameDamage } from './nameDamage.ts';
import { NameRenderer } from './voxelNameRender.ts';

const VOXELS_PER_EM = 40; // across the font size: about 20,000 voxels to a side at the card's size
const DEPTH_PER_EM = 0.18; // how deep the letters go
/** How far it leans back at rest, radians: enough to show the red sides under the letters. */
const REST_PITCH = -0.16;
/** Room round the heading for the letters to turn and the pieces to fly, in ems: sides, top, bottom. */
const ROOM = [1.6, 1.2, 2.4] as const;

/** Lays the voxel name over `heading`, which keeps its text. */
export function voxelName(heading: HTMLElement, reducedMotion: boolean): void {
  const canvas = document.createElement('canvas');
  canvas.className = 'voxel-name';
  canvas.setAttribute('aria-hidden', 'true');
  const gl = canvas.getContext('webgl2', { antialias: true, premultipliedAlpha: true });
  if (!gl) return;
  let renderer: NameRenderer;
  try {
    renderer = new NameRenderer(gl);
  } catch (err) {
    console.error(err);
    return;
  }
  heading.append(canvas);

  const card = heading.closest<HTMLElement>('.card') ?? heading;
  let perPx = 1; // voxels per CSS pixel
  let room = [0, 0, 0];
  let traced = false;
  const pose = { yaw: 0, pitch: REST_PITCH };
  const pointer = { x: 0, y: 0 };
  let builtAt = performance.now();
  let damage = new NameDamage([], 1);
  const impacts = damage.uniforms(0);

  async function trace(): Promise<void> {
    const style = getComputedStyle(heading);
    const fontSize = parseFloat(style.fontSize);
    await document.fonts.load(`${style.fontWeight} ${fontSize}px ${style.fontFamily}`);
    const box = heading.getBoundingClientRect();
    if (!box.width) return;
    perPx = VOXELS_PER_EM / fontSize;
    room = ROOM.map(r => r * fontSize);
    const w = Math.ceil(box.width * perPx) + 2, h = Math.ceil(box.height * perPx) + 2;
    const sheet = document.createElement('canvas');
    sheet.width = w;
    sheet.height = h;
    const g = sheet.getContext('2d', { willReadFrequently: true })!;
    g.font = `${style.fontWeight} ${fontSize * perPx}px ${style.fontFamily}`;
    g.letterSpacing = `${parseFloat(style.letterSpacing) * perPx || 0}px`;
    g.fillStyle = '#fff';
    // Each word where the heading has laid it out (on one line or two).
    const text = heading.firstChild;
    if (!(text instanceof Text)) return;
    const range = document.createRange();
    for (const word of text.data.matchAll(/\S+/g)) {
      range.setStart(text, word.index);
      range.setEnd(text, word.index + word[0].length);
      const at = range.getBoundingClientRect();
      const ascent = g.measureText(word[0]).fontBoundingBoxAscent;
      g.fillText(word[0], (at.left - box.left) * perPx, (at.top - box.top) * perPx + ascent);
    }
    const alpha = g.getImageData(0, 0, w, h).data;
    const depth = Math.max(2, Math.round(VOXELS_PER_EM * DEPTH_PER_EM));
    const cells: number[] = [];
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (alpha[(y * w + x) * 4 + 3] > 120) cells.push(x, y);
    const voxels = new Float32Array((cells.length / 2) * depth * 8);
    const middle = [(box.width * perPx) / 2, (box.height * perPx) / 2];
    const chunks = new Map<string, Chunk>();
    for (let i = 0, n = 0; i < cells.length; i += 2) {
      const x = cells[i] + 0.5 - middle[0], y = cells[i + 1] + 0.5 - middle[1], hash = hashOf(cells[i], cells[i + 1]);
      const chunk = chunkOf(x, y);
      const counted = chunks.get(chunk.key) ?? { x: chunk.x, y: chunk.y, random: chunk.random, voxels: 0 };
      counted.voxels += depth;
      chunks.set(chunk.key, counted);
      for (let z = 0; z < depth; z++, n += 8) voxels.set([x, y, z - (depth - 1) / 2, hash, chunk.x, chunk.y, chunk.random, chunk.edge ? 1 : 0], n);
    }
    damage = new NameDamage([...chunks.values()], Math.hypot(w, h)); // the furthest a voxel can be from a click
    renderer.setVoxels(voxels, [w, h]);
    Object.assign(canvas.style, {
      left: `${-room[0]}px`, top: `${-room[1]}px`, width: `${box.width + 2 * room[0]}px`, height: `${box.height + room[1] + room[2]}px`,
    });
    traced = true;
    heading.classList.add('has-voxels');
  }

  let tracing = false;
  new ResizeObserver(() => {
    if (tracing) return;
    tracing = true;
    requestAnimationFrame(() => trace().finally(() => { tracing = false; }));
  }).observe(heading);

  card.addEventListener('pointermove', e => {
    const box = heading.getBoundingClientRect();
    pointer.x = Math.max(-1, Math.min(1, (e.clientX - box.left) / box.width - 0.5));
    pointer.y = Math.max(-1, Math.min(1, (e.clientY - box.top) / box.height - 0.5));
  });
  card.addEventListener('pointerleave', () => { pointer.x = pointer.y = 0; });
  if (!reducedMotion) {
    heading.addEventListener('click', e => {
      if (!traced) return;
      const box = heading.getBoundingClientRect();
      damage.hit([(e.clientX - box.left - box.width / 2) * perPx, (e.clientY - box.top - box.height / 2) * perPx], performance.now() / 1000);
    });
  }

  function frame(now: number): void {
    requestAnimationFrame(frame);
    if (!traced || document.hidden || !card.checkVisibility({ opacityProperty: true, visibilityProperty: true })) return;
    const dpr = Math.min(devicePixelRatio || 1, 2);
    const cw = canvas.clientWidth, ch = canvas.clientHeight;
    if (!cw || !ch) return;
    if (canvas.width !== Math.round(cw * dpr) || canvas.height !== Math.round(ch * dpr)) {
      canvas.width = Math.round(cw * dpr);
      canvas.height = Math.round(ch * dpr);
    }
    // A gentle sway and lean towards the pointer, held still while pieces fall, so they fall true.
    if (!reducedMotion && !damage.falling(now / 1000)) {
      pose.yaw += (pointer.x * 0.35 + Math.sin(now / 1700) * 0.12 - pose.yaw) * 0.06;
      pose.pitch += (-pointer.y * 0.25 + REST_PITCH + Math.sin(now / 2300) * 0.03 - pose.pitch) * 0.06;
    }
    // Once the last piece is gone, build it again.
    if (damage.repaired(now / 1000)) builtAt = now;
    const shake = damage.shake(now / 1000);
    const perClip = [2 / (cw * perPx), 2 / (ch * perPx)] as [number, number];
    // The heading's middle, from the canvas's, in clip units.
    const shift: [number, number] = [0, (room[2] - room[1]) / ch];
    renderer.draw({
      yaw: pose.yaw + shake * 0.06, pitch: pose.pitch - shake * 0.05, built: reducedMotion ? 1e3 : (now - builtAt) / 1000, impacts: damage.uniforms(now / 1000, impacts), shake, scale: perClip, shift,
    });
  }
  requestAnimationFrame(frame);
}

function hashOf(x: number, y: number): number {
  let h = Math.imul(x, 73856093) ^ Math.imul(y, 19349663);
  h = Math.imul(h ^ (h >>> 13), 0x5bd1e995);
  return ((h ^ (h >>> 15)) >>> 0) / 4294967296;
}
