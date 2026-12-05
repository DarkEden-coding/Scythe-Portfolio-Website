// Fetches and unpacks cube files off the main thread (see unpack.ts).

import { Refiner } from './coarse.ts';
import { loadCube } from './cubeFile.ts';
import type { DownloadStatus } from './download.ts';

export type UnpackRequest = { id: number; url: string; n: number } | { id: number; cancel: true };
export type UnpackReply =
  | { id: number; bytes: Uint8Array; top: number }
  | { id: number; error: string }
  | { id: number; status: DownloadStatus } // download progress, at most every 50 ms, and waits to retry
  // While downloading, at most every 100 ms: the z-slices of the cube so far that changed, from slice
  // `at`, and the spacing of the pass it's on (see coarse.ts).
  | { id: number; piece: Uint8Array; at: number; step: number };

const jobs = new Map<number, AbortController>();

self.onmessage = async ({ data }: MessageEvent<UnpackRequest>) => {
  if ('cancel' in data) { jobs.get(data.id)?.abort(); return; }
  const { id, url, n } = data;
  const abort = new AbortController();
  jobs.set(id, abort);
  let reply: UnpackReply;
  let lastProgress = 0;
  // While it downloads, the cube as sharp as it's got so far (see coarse.ts), and the slices of it
  // that changed since they were last sent.
  const refiner = new Refiner(n);
  let dirty: [number, number] | null = null;
  let lastSent = 0;
  const sendUnpacked = (file: Uint8Array, filled: number) => {
    const changed = refiner.feed(file, filled);
    if (changed) dirty = dirty ? [Math.min(dirty[0], changed[0]), Math.max(dirty[1], changed[1])] : changed;
    const now = performance.now();
    if (!dirty || (now - lastSent < 100 && filled < file.length)) return;
    lastSent = now;
    const piece = refiner.cube.slice(dirty[0] * n * n, dirty[1] * n * n);
    self.postMessage({ id, piece, at: dirty[0], step: refiner.step } satisfies UnpackReply, { transfer: [piece.buffer] });
    dirty = null;
  };
  try {
    const bytes = await loadCube(url, n, status => {
      const now = performance.now();
      if (now - lastProgress < 50 && status.retryIn === undefined && status.loaded < status.total) return;
      lastProgress = now;
      self.postMessage({ id, status } satisfies UnpackReply);
    }, abort.signal, sendUnpacked);
    let top = 0;
    for (let i = 0; i < bytes.length; i++) if (bytes[i] > top) top = bytes[i];
    reply = { id, bytes, top };
  } catch (err) {
    reply = { id, error: err instanceof Error ? err.message : String(err) };
  } finally {
    jobs.delete(id);
  }
  self.postMessage(reply, { transfer: 'bytes' in reply ? [reply.bytes.buffer] : [] });
};
