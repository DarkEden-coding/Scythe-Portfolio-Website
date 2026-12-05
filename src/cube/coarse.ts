// Cube files hold their voxels coarse to fine, like an interlaced image, so a cube can go on screen
// as soon as its download starts, as a few big voxels, and sharpen as the rest comes in. Pass k
// holds the voxels on a grid of spacing STEPS[k] that no earlier pass had (every 32nd voxel along
// each axis first, every voxel by the last), row by row: z, then y, with x fastest. Until a finer
// pass reaches it, a voxel stands in for its whole cell, the step³ voxels from it on. Everything
// past the download works on the plain layout (x fastest over the whole cube, then y, then z).
// scripts/coarseCube.mjs writes the files with toCoarse. Changing the layout changes the files:
// bump BAKE_REVISION (presets.ts).

export const STEPS = [32, 16, 8, 4, 2, 1];

/** A row of a pass: `count` voxels at x = x0, x0 + stride, ... of row (y, z), each standing in for
 * the step³ cell from it. */
export interface Row {
  step: number;
  z: number;
  y: number;
  x0: number;
  stride: number;
  count: number;
}

/** The rows of an n³ cube's file, in order. */
export function* coarseRows(n: number): Generator<Row> {
  for (const [pass, step] of STEPS.entries()) {
    const across = Math.ceil(n / step); // grid points along a row
    for (let z = 0; z < n; z += step) {
      for (let y = 0; y < n; y += step) {
        // Where z and y are on the last pass's grid, so are every other x: those came in already.
        const seen = pass > 0 && z % (2 * step) === 0 && y % (2 * step) === 0;
        yield seen
          ? { step, z, y, x0: step, stride: 2 * step, count: Math.floor(across / 2) }
          : { step, z, y, x0: 0, stride: step, count: across };
      }
    }
  }
}

/** The plain layout to the coarse-to-fine one. */
export function toCoarse(cube: Uint8Array, n: number): Uint8Array {
  const out = new Uint8Array(cube.length);
  let at = 0;
  for (const { z, y, x0, stride, count } of coarseRows(n)) {
    const row = (z * n + y) * n;
    for (let i = 0; i < count; i++) out[at++] = cube[row + x0 + i * stride];
  }
  return out;
}

/** The coarse-to-fine layout back to the plain one. */
export function fromCoarse(file: Uint8Array, n: number): Uint8Array {
  const out = new Uint8Array(file.length);
  let at = 0;
  for (const { z, y, x0, stride, count } of coarseRows(n)) {
    const row = (z * n + y) * n;
    for (let i = 0; i < count; i++) out[row + x0 + i * stride] = file[at++];
  }
  return out;
}

/** Builds the cube as its file comes in: each voxel fills its cell, so `cube` is always a whole
 * cube, as sharp as the passes in so far make it. */
export class Refiner {
  readonly n: number;
  readonly cube: Uint8Array;
  private readonly rows: Generator<Row>;
  private row: IteratorResult<Row>;
  private read = 0; // bytes of the file used

  constructor(n: number) {
    this.n = n;
    this.cube = new Uint8Array(n ** 3);
    this.rows = coarseRows(n);
    this.row = this.rows.next();
  }

  /** The spacing of the pass it's on: every `step`th voxel per axis (1 once it's all in). */
  get step(): number {
    return this.row.done ? 1 : this.row.value.step;
  }

  /** Takes in the file's bytes up to `filled` (whole rows of it; the rest waits for more). Returns
   * the z-slices of `cube` that changed, [from, to), or null if none did. */
  feed(file: Uint8Array, filled: number): [number, number] | null {
    const { n, cube } = this;
    let from = n, to = 0;
    while (!this.row.done && filled - this.read >= this.row.value.count) {
      const { step, z, y, x0, stride, count } = this.row.value;
      const zEnd = Math.min(z + step, n), yEnd = Math.min(y + step, n);
      for (let i = 0; i < count; i++) {
        const v = file[this.read + i];
        const x = x0 + i * stride;
        if (step === 1) { cube[(z * n + y) * n + x] = v; continue; }
        const xEnd = Math.min(x + step, n);
        for (let cz = z; cz < zEnd; cz++) {
          for (let cy = y; cy < yEnd; cy++) cube.fill(v, (cz * n + cy) * n + x, (cz * n + cy) * n + xEnd);
        }
      }
      this.read += count;
      from = Math.min(from, z);
      to = Math.max(to, zEnd);
      this.row = this.rows.next();
    }
    return from < to ? [from, to] : null;
  }
}
