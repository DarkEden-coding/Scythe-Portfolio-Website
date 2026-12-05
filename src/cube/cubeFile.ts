// Baked cube files: one chaos level per voxel, coarse to fine (see coarse.ts), gzipped.
// Level v stands for a Lyapunov exponent of v / (levels - 1) · max e-folds per second (CHAOS in
// presets.ts). scripts/bake.mjs writes them.

import { CHAOS, CUBE_VERSION } from '../presets.ts';
import { fromCoarse } from './coarse.ts';
import { download, type DownloadStatus } from './download.ts';

// Cube files are kept in Cache Storage after their first download, so a later visit, or the
// slideshow coming back round to a preset, doesn't fetch 20 MB again, whatever the host's cache
// headers say. The cache is named after the baked set (CUBE_VERSION): re-bake and the old files
// are dropped.
const CACHE_PREFIX = 'cubes:';
const CACHE = CACHE_PREFIX + CUBE_VERSION;
let cubeCache: Promise<Cache | null> | null = null;

function openCache(): Promise<Cache | null> {
  // Cache Storage is missing outside secure contexts (plain http on a LAN address). A dev server
  // simulating a slow connection skips it, so every load downloads (scripts/dev/slowCubes.ts).
  if (typeof caches === 'undefined' || import.meta.env.VITE_SLOW_CUBES) return Promise.resolve(null);
  return cubeCache ??= (async () => {
    for (const name of await caches.keys()) if (name.startsWith(CACHE_PREFIX) && name !== CACHE) await caches.delete(name);
    return caches.open(CACHE);
  })().catch(() => null);
}

/** Whether a cube file is in Cache Storage, so it loads without the network. */
export async function isCached(url: string): Promise<boolean> {
  const cache = await openCache();
  return !!(await cache?.match(url));
}

/** Chaos level to e-folds per second. */
export const levelToChaos = (level: number) => (level / (CHAOS.levels - 1)) * CHAOS.max;
export const chaosToLevel = (lambda: number) => (lambda / CHAOS.max) * (CHAOS.levels - 1);

export async function gzip(bytes: Uint8Array): Promise<Uint8Array> {
  return pipe(bytes, new CompressionStream('gzip'));
}

/** Fetches and unpacks an n³ cube file, from Cache Storage if it's there, else downloaded (see
 * download.ts) and saved for next time. `onStatus` hears the download's progress, and its waits when
 * the connection drops; `onUnpacked` hears the file unpacked so far while it downloads (coarse to
 * fine); `signal` cancels it. Resolves to the plain layout (see coarse.ts). */
export async function loadCube(
  url: string, n: number, onStatus?: (status: DownloadStatus) => void, signal?: AbortSignal, onUnpacked?: OnUnpacked,
): Promise<Uint8Array> {
  const cache = await openCache();
  const hit = await cache?.match(url);
  if (hit) {
    const unpack = unpacker(url, n);
    unpack.feed(new Uint8Array(await hit.arrayBuffer()), 0);
    return fromCoarse(await unpack.finish(), n);
  }
  const unpack = unpacker(url, n, onUnpacked);
  let packed: Uint8Array;
  try {
    packed = await download(url, onStatus, signal, unpack.feed);
  } catch (err) {
    unpack.abort();
    throw err;
  }
  // A full disk or quota only costs the saving.
  cache?.put(url, new Response(packed as BlobPart, { headers: { 'Content-Type': 'application/octet-stream' } })).catch(() => {});
  return fromCoarse(await unpack.finish(), n);
}

/** Hears a cube coming in: its n³ buffer, as the file lays it out, filled up to `filled`. The buffer
 * fills on after the call returns, so copy what's needed then. */
export type OnUnpacked = (bytes: Uint8Array, filled: number) => void;

/** Gunzips a cube file into its n³ voxels as the file's bytes are fed in, in order. */
export function unpacker(url: string, n: number, onUnpacked?: OnUnpacked) {
  const out = new Uint8Array(n ** 3);
  const stream = new DecompressionStream('gzip');
  const writer = stream.writable.getWriter();
  let fed = 0;
  const unpacked = (async () => {
    const reader = stream.readable.getReader();
    let written = 0;
    for (let read = await reader.read(); !read.done; read = await reader.read()) {
      if (written + read.value.length > out.length) throw new Error(`${url}: more than ${out.length} voxels`);
      out.set(read.value, written);
      written += read.value.length;
      onUnpacked?.(out, written);
    }
    if (written !== out.length) throw new Error(`${url}: expected ${out.length} voxels, got ${written}`);
    return out;
  })();
  unpacked.catch(() => {}); // reported by finish(), if anyone waits
  return {
    /** The file's bytes from `at` on. A download that started over sends its start again: that's skipped. */
    feed(piece: Uint8Array, at: number): void {
      if (at + piece.length <= fed) return;
      const fresh = piece.subarray(fed - at);
      fed += fresh.length;
      writer.write(fresh as Uint8Array<ArrayBuffer>).catch(() => {});
    },
    /** The voxels, once the last byte is in and through. */
    async finish(): Promise<Uint8Array> {
      await writer.close().catch(() => {}); // a broken stream says why below
      return unpacked;
    },
    abort(): void {
      writer.abort().catch(() => {});
    },
  };
}

async function pipe(bytes: Uint8Array, stream: CompressionStream | DecompressionStream): Promise<Uint8Array> {
  const out = new Response(new Blob([bytes as BlobPart]).stream().pipeThrough(stream));
  return new Uint8Array(await out.arrayBuffer());
}
