// Baked cube files: one chaos level per voxel, x fastest, then y, then z, gzipped.
// Level v stands for a Lyapunov exponent of v / (levels - 1) · max e-folds per second (CHAOS in
// presets.ts). scripts/bake.mjs writes them.

import { CHAOS, CUBE_VERSION } from '../presets.ts';
import { download, type DownloadStatus } from './download.ts';

// Cube files are kept in Cache Storage after their first download, so a later visit, or the
// slideshow coming back round to a preset, doesn't fetch 20 MB again, whatever the host's cache
// headers say. The cache is named after the baked set (CUBE_VERSION): re-bake and the old files
// are dropped.
const CACHE_PREFIX = 'cubes:';
const CACHE = CACHE_PREFIX + CUBE_VERSION;
let cubeCache: Promise<Cache | null> | null = null;

function openCache(): Promise<Cache | null> {
  // Cache Storage is missing outside secure contexts (plain http on a LAN address).
  if (typeof caches === 'undefined') return Promise.resolve(null);
  return cubeCache ??= (async () => {
    for (const name of await caches.keys()) if (name.startsWith(CACHE_PREFIX) && name !== CACHE) await caches.delete(name);
    return caches.open(CACHE);
  })().catch(() => null);
}

/** The packed cube file from Cache Storage, else downloaded (see download.ts) and saved for next time. */
async function cubeFile(url: string, onStatus?: (status: DownloadStatus) => void, signal?: AbortSignal): Promise<Uint8Array> {
  const cache = await openCache();
  const hit = await cache?.match(url);
  if (hit) return new Uint8Array(await hit.arrayBuffer());
  const packed = await download(url, onStatus, signal);
  // A full disk or quota only costs the saving.
  cache?.put(url, new Response(packed as BlobPart, { headers: { 'Content-Type': 'application/octet-stream' } })).catch(() => {});
  return packed;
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

/** Fetches and unpacks an n³ cube file. `onStatus` hears the download's progress, and its waits when
 * the connection drops; `signal` cancels it. */
export async function loadCube(url: string, n: number, onStatus?: (status: DownloadStatus) => void, signal?: AbortSignal): Promise<Uint8Array> {
  const packed = await cubeFile(url, onStatus, signal);
  const bytes = await pipe(packed, new DecompressionStream('gzip'));
  if (bytes.length !== n ** 3) throw new Error(`${url}: expected ${n ** 3} voxels, got ${bytes.length}`);
  return bytes;
}

async function pipe(bytes: Uint8Array, stream: CompressionStream | DecompressionStream): Promise<Uint8Array> {
  const out = new Response(new Blob([bytes as BlobPart]).stream().pipeThrough(stream));
  return new Uint8Array(await out.arrayBuffer());
}
