// Loads cube files on a worker. An Ultra cube is 32 MB unpacked: gunzipping it and finding its most
// chaotic voxel on the main thread stalled the page for a couple of hundred milliseconds.

import type { DownloadStatus } from './download.ts';
import type { UnpackReply, UnpackRequest } from './unpack.worker.ts';

export interface Cube {
  bytes: Uint8Array; // n³ chaos levels, as in cubeFile.ts
  top: number; // the highest level in it
}

/** A cube on its way in. */
export interface CubeJob {
  readonly url: string;
  readonly cube: Promise<Cube>;
  /** The download's latest progress, or its wait to retry (null before the first byte, or from Cache Storage). */
  status: DownloadStatus | null;
  /** Bytes per second since the download last (re)connected, once that's a couple of seconds. */
  speed: number | null;
  /** performance.now() when it last heard from the download. */
  heardAt: number;
  /** Hears the cube while it downloads (not from Cache Storage), as sharp as it's got (see
   * coarse.ts): n³ voxels in the plain layout, of which z-slices [from, to) changed, and the
   * spacing of the pass it's on. The same buffer each time. */
  onUnpacked: ((bytes: Uint8Array, from: number, to: number, step: number) => void) | null;
  ready: boolean;
  failed: boolean;
  /** Stops the download, so it no longer takes the connection; the cube rejects. */
  cancel(): void;
}

let worker: Worker | null = null;
let nextId = 0;
interface Entry {
  job: CubeJob;
  n: number;
  resolve: (cube: Cube) => void;
  reject: (err: Error) => void;
  since?: [time: number, loaded: number];
  unpacked?: Uint8Array; // the cube so far, while it downloads
}
const jobs = new Map<number, Entry>();

function post(request: UnpackRequest): void {
  if (!worker) {
    worker = new Worker(new URL('./unpack.worker.ts', import.meta.url), { type: 'module' });
    worker.onmessage = ({ data }: MessageEvent<UnpackReply>) => {
      const entry = jobs.get(data.id);
      if (!entry) return;
      if ('status' in data) { heard(entry, data.status); return; }
      if ('piece' in data) { unpacked(entry, data.piece, data.at, data.step); return; }
      jobs.delete(data.id);
      if ('error' in data) entry.reject(new Error(data.error));
      else entry.resolve({ bytes: data.bytes, top: data.top });
    };
  }
  worker.postMessage(request);
}

function heard(entry: Entry, status: DownloadStatus): void {
  const { job } = entry;
  job.status = status;
  const now = performance.now();
  job.heardAt = now;
  if (status.retryIn !== undefined) { entry.since = undefined; job.speed = null; return; }
  entry.since ??= [now, status.loaded];
  const [t0, loaded0] = entry.since;
  if (now - t0 > 2000) job.speed = Math.max(0, ((status.loaded - loaded0) * 1000) / (now - t0));
}

function unpacked(entry: Entry, piece: Uint8Array, at: number, step: number): void {
  const slice = entry.n ** 2;
  entry.unpacked ??= new Uint8Array(entry.n ** 3);
  entry.unpacked.set(piece, at * slice);
  entry.job.onUnpacked?.(entry.unpacked, at, at + piece.length / slice, step);
}

/** Fetches and unpacks a cube on the worker. */
export function unpackCube(url: string, n: number): CubeJob {
  const id = nextId++;
  let settle!: { resolve: (cube: Cube) => void; reject: (err: Error) => void };
  const cube = new Promise<Cube>((resolve, reject) => { settle = { resolve, reject }; });
  const job: CubeJob = {
    url, cube, status: null, speed: null, heardAt: performance.now(), onUnpacked: null, ready: false, failed: false,
    cancel() {
      if (!jobs.delete(id)) return;
      post({ id, cancel: true });
      settle.reject(new Error(`${url}: cancelled`));
    },
  };
  cube.then(() => { job.ready = true; }, () => { job.failed = true; });
  jobs.set(id, { job, n, ...settle });
  post({ id, url, n });
  return job;
}
