// What clicks have done to the voxel name (voxelName.ts). The name is cut into chunks a few voxels
// across (a Voronoi pattern over its face); each click is an impact that knocks off the chunks
// nearest it and cracks the ones round them. Once GONE of the name has come off, the rest comes
// down too, and when the pieces are gone the name is whole again (`repaired`). The shaders draw it
// all from the chunks and impacts (voxelNameRender.ts), by the same rule as `breaks`.

/** The chunks' size, in voxels. */
export const CHUNK = 7;
/** Impacts the shaders hold; the last always brings the name down. */
export const MAX_IMPACTS = 16;
/** Share of the name that has to come off before the rest comes down. */
export const GONE = 0.75;
/** How far a break spreads per voxel from the impact, seconds; and how long a chunk falls for. */
export const CRACK_SPEED = 0.0045;
export const CHUNK_LIFE = 1.6;
/** Radius of the chunks a click knocks off, in voxels, at least; a little more at random. */
const CHIP = 14;
/** How long the name shakes after an impact, seconds. */
const SHAKE_FOR = 0.6;
/** After the click that takes it past GONE, the rest comes down this much later, seconds. */
const COLLAPSE_AFTER = 0.35;

/** A chunk: its middle (voxels from the name's middle, y down), a random 0..1, and its voxel count. */
export interface Chunk {
  x: number;
  y: number;
  random: number;
  voxels: number;
}

/** Which chunk a voxel at x, y belongs to (its key and middle), and whether it is on the chunk's edge. */
export function chunkOf(x: number, y: number): { key: string; x: number; y: number; random: number; edge: boolean } {
  const cx = Math.floor(x / CHUNK), cy = Math.floor(y / CHUNK);
  let d1 = Infinity, d2 = Infinity;
  let best = { key: '', x: 0, y: 0, random: 0 };
  for (let j = -1; j <= 1; j++) {
    for (let i = -1; i <= 1; i++) {
      const gx = cx + i, gy = cy + j;
      const px = (gx + 0.15 + 0.7 * hash(gx, gy, 1)) * CHUNK, py = (gy + 0.15 + 0.7 * hash(gx, gy, 2)) * CHUNK;
      const d = Math.hypot(x - px, y - py);
      if (d < d1) {
        d2 = d1;
        d1 = d;
        best = { key: `${gx},${gy}`, x: px, y: py, random: hash(gx, gy, 3) };
      } else if (d < d2) d2 = d;
    }
  }
  return { ...best, edge: d2 - d1 < 1.4 };
}

/** Whether an impact of `radius` at x, y knocks off a chunk (the shaders use the same rule). */
export function breaks(chunk: Pick<Chunk, 'x' | 'y' | 'random'>, x: number, y: number, radius: number): boolean {
  return Math.hypot(chunk.x - x, chunk.y - y) < radius * (0.75 + 0.5 * chunk.random);
}

interface Impact {
  origin: [number, number];
  at: number; // seconds
  radius: number; // voxels
}

export class NameDamage {
  private impacts: Impact[] = [];
  private readonly off = new Set<Chunk>();
  private readonly total: number;

  /** `reach`: the furthest a voxel can be from an impact, in voxels. */
  constructor(private readonly chunks: Chunk[], private readonly reach: number) {
    this.total = chunks.reduce((sum, chunk) => sum + chunk.voxels, 0);
  }

  get destroyed(): boolean {
    return this.impacts.at(-1)?.radius === 2 * this.reach;
  }

  /** Share of the name knocked off so far, 0..1. */
  get gone(): number {
    let voxels = 0;
    for (const chunk of this.off) voxels += chunk.voxels;
    return this.total ? voxels / this.total : 0;
  }

  /** An impact at `origin`, `now` seconds; ignored once the name is coming down. */
  hit(origin: [number, number], now: number, random = Math.random): void {
    if (this.destroyed) return;
    const radius = CHIP + 7 * random();
    this.impacts.push({ origin, at: now, radius });
    for (const chunk of this.chunks) if (breaks(chunk, origin[0], origin[1], radius)) this.off.add(chunk);
    if (this.gone >= GONE || this.impacts.length === MAX_IMPACTS - 1) {
      this.impacts.push({ origin, at: now + COLLAPSE_AFTER, radius: 2 * this.reach });
    }
  }

  /** Whether chunks are still falling, or about to. */
  falling(now: number): boolean {
    const latest = this.impacts.at(-1);
    return !!latest && now - latest.at < latest.radius * CRACK_SPEED + CHUNK_LIFE;
  }

  /** Whether the name is whole again by `now`: if so, the impacts are gone. */
  repaired(now: number): boolean {
    if (!this.destroyed || this.falling(now)) return false;
    this.impacts = [];
    this.off.clear();
    return true;
  }

  /** The impacts for the shaders: per impact x, y, seconds since (negative: none yet) and radius. */
  uniforms(now: number, out: Float32Array<ArrayBuffer> = new Float32Array(4 * MAX_IMPACTS)): Float32Array<ArrayBuffer> {
    for (let i = 0; i < MAX_IMPACTS; i++) {
      const impact = this.impacts[i];
      out.set(impact ? [...impact.origin, now - impact.at, impact.radius] : [0, 0, -1, 0], 4 * i);
    }
    return out;
  }

  /** How far the latest impact has knocked the name back and round, as a damped wobble (-1..1). */
  shake(now: number): number {
    const latest = [...this.impacts].reverse().find(impact => impact.at <= now);
    if (!latest) return 0;
    const t = now - latest.at;
    return t < SHAKE_FOR ? Math.exp(-t * 7) * Math.sin(t * 45) : 0;
  }
}

/** A hash of a grid cell, 0..1, one per `salt`. */
function hash(x: number, y: number, salt: number): number {
  let h = Math.imul(x, 73856093) ^ Math.imul(y, 19349663) ^ Math.imul(salt, 83492791);
  h = Math.imul(h ^ (h >>> 13), 0x5bd1e995);
  return ((h ^ (h >>> 15)) >>> 0) / 4294967296;
}
