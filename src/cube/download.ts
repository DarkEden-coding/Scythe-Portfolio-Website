// Downloads that survive a slow or unstable connection. A connection that stops sending counts as
// dropped after STALL_AFTER; a dropped one is tried again after a pause, asking only for the bytes
// still missing (a Range request), so a blip 15 MB into an Ultra cube doesn't start it over. While
// the browser reports being offline it waits for the connection instead of counting failures.

export interface DownloadStatus {
  loaded: number; // bytes so far
  total: number; // the file's size, 0 if the server doesn't say
  /** Seconds until the next try after the connection dropped, 0 while trying; Infinity while offline. */
  retryIn?: number;
}

export const STALL_AFTER = 12_000; // ms without a byte before giving up on a connection
// Seconds to wait before each try after a failure. A try that gets some bytes starts the count over;
// after the last, the download fails.
export const RETRY_DELAYS = [1, 3, 6, 12, 20];

/** An HTTP error that trying again won't fix (a missing file, say). */
class HttpError extends Error {
  constructor(url: string, readonly status: number) { super(`${url}: ${status}`); }
  get retryable(): boolean { return this.status >= 500 || this.status === 408 || this.status === 429; }
}

/** Fetches a whole file, resuming after drops and stalls. `onStatus` hears progress and waits;
 * `onData` hears each piece as it comes in, with where it starts in the file (a try that starts the
 * file over sends its start again). */
export async function download(
  url: string, onStatus?: (status: DownloadStatus) => void, signal?: AbortSignal,
  onData?: (piece: Uint8Array, at: number) => void,
): Promise<Uint8Array> {
  let chunks: Uint8Array[] = [];
  let loaded = 0;
  let total = 0;
  for (let failures = 0; ;) {
    const before = loaded;
    const stall = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const watch = () => {
      clearTimeout(timer);
      timer = setTimeout(() => stall.abort(), STALL_AFTER);
    };
    try {
      watch();
      const res = await fetch(url, {
        signal: signal ? AbortSignal.any([signal, stall.signal]) : stall.signal,
        headers: loaded ? { Range: `bytes=${loaded}-` } : undefined,
      });
      if (!res.ok) throw new HttpError(url, res.status);
      const range = /^bytes (\d+)-\d+\/(\d+)$/.exec(res.headers.get('content-range') ?? '');
      if (res.status !== 206 || Number(range?.[1]) !== loaded) {
        // The whole file again: the server ignored the range, or this is the first try.
        chunks = [];
        loaded = 0;
      }
      total = range ? Number(range[2]) : Number(res.headers.get('content-length')) || 0;
      const reader = res.body!.getReader();
      for (let read = await reader.read(); !read.done; read = await reader.read()) {
        watch();
        onData?.(read.value, loaded);
        chunks.push(read.value);
        loaded += read.value.length;
        onStatus?.({ loaded, total });
      }
      if (total && loaded !== total) throw new Error(`${url}: ended at ${loaded} of ${total} bytes`);
      return join(chunks, loaded);
    } catch (err) {
      if (signal?.aborted || (err instanceof HttpError && !err.retryable)) throw err;
      if (!navigator.onLine) {
        onStatus?.({ loaded, total, retryIn: Infinity });
        await whenOnline(signal);
        continue; // being offline isn't the server's fault: don't count it
      }
      failures = loaded > before ? 1 : failures + 1;
      if (failures > RETRY_DELAYS.length) throw err;
      await countdown(RETRY_DELAYS[failures - 1], left => onStatus?.({ loaded, total, retryIn: left }), signal);
      onStatus?.({ loaded, total, retryIn: 0 });
    } finally {
      clearTimeout(timer);
    }
  }
}

function join(chunks: Uint8Array[], length: number): Uint8Array {
  const out = new Uint8Array(length);
  let at = 0;
  for (const chunk of chunks) { out.set(chunk, at); at += chunk.length; }
  return out;
}

/** Waits `seconds`, reporting the seconds left each second; cut short when the connection comes back. */
async function countdown(seconds: number, onTick: (left: number) => void, signal?: AbortSignal): Promise<void> {
  for (let left = seconds; left > 0; left--) {
    onTick(left);
    if (await sleepOrOnline(1000, signal)) return;
  }
}

function whenOnline(signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const done = () => {
      removeEventListener('online', done);
      signal?.removeEventListener('abort', done);
      if (signal?.aborted) reject(signal.reason);
      else resolve();
    };
    addEventListener('online', done);
    signal?.addEventListener('abort', done);
  });
}

/** Resolves after `ms` (false), or sooner when the browser comes back online (true). */
function sleepOrOnline(ms: number, signal?: AbortSignal): Promise<boolean> {
  return new Promise((resolve, reject) => {
    const stop = () => {
      clearTimeout(timer);
      removeEventListener('online', onOnline);
      signal?.removeEventListener('abort', onAbort);
    };
    const onOnline = () => { stop(); resolve(true); };
    const onAbort = () => { stop(); reject(signal!.reason); };
    const timer = setTimeout(() => { stop(); resolve(false); }, ms);
    addEventListener('online', onOnline);
    signal?.addEventListener('abort', onAbort);
  });
}
