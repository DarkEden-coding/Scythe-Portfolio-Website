// Rewrites a cube file packed in the plain layout (x fastest over the whole cube, then y, then z: what
// `lyapunov pack` writes) into the site's coarse-to-fine layout (src/cube/coarse.ts), so it can go on screen
// at once and sharpen while it downloads. scripts/bake.mjs runs it on every cube it packs; by hand:
//
//   node scripts/coarseCube.mjs plain.cube public/cubes/0-160.cube

import { readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { gunzipSync, gzipSync } from 'node:zlib';
import { toCoarse } from '../src/cube/coarse.ts';

/** Reads a plain cube file and writes it coarse to fine; returns the new file's size in bytes. */
export function coarseCube(from, to) {
  const plain = gunzipSync(readFileSync(from));
  const n = Math.round(Math.cbrt(plain.length));
  if (n ** 3 !== plain.length) throw new Error(`${from}: ${plain.length} voxels is not a cube`);
  const packed = gzipSync(toCoarse(new Uint8Array(plain.buffer, plain.byteOffset, plain.length), n), { level: 9 });
  writeFileSync(to, packed);
  return packed.length;
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [from, to] = process.argv.slice(2);
  if (!from || !to) throw new Error('usage: node scripts/coarseCube.mjs <plain.cube> <out.cube>');
  console.log(`${to}  ${(coarseCube(from, to) / 1024).toFixed(0)} KB`);
}
