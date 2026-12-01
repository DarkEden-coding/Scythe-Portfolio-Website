// Fetches and unpacks cube files off the main thread (see unpack.ts).

import { loadCube } from './cubeFile.ts';
import type { DownloadStatus } from './download.ts';

export type UnpackRequest = { id: number; url: string; n: number } | { id: number; cancel: true };
export type UnpackReply =
  | { id: number; bytes: Uint8Array; top: number }
  | { id: number; error: string }
  | { id: number; status: DownloadStatus }; // download progress, at most every 50 ms, and waits to retry

const jobs = new Map<number, AbortController>();

self.onmessage = async ({ data }: MessageEvent<UnpackRequest>) => {
  if ('cancel' in data) { jobs.get(data.id)?.abort(); return; }
  const { id, url, n } = data;
  const abort = new AbortController();
  jobs.set(id, abort);
  let reply: UnpackReply;
  let lastProgress = 0;
  try {
    const bytes = await loadCube(url, n, status => {
      const now = performance.now();
      if (now - lastProgress < 50 && status.retryIn === undefined && status.loaded < status.total) return;
      lastProgress = now;
      self.postMessage({ id, status } satisfies UnpackReply);
    }, abort.signal);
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
