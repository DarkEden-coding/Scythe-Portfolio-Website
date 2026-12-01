import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { download, STALL_AFTER } from './download.ts';

const FILE = Uint8Array.from({ length: 100 }, (_, i) => i);

/** A body that sends `bytes`, then breaks the connection, or never ends (`hang`), if asked. */
function body(bytes: Uint8Array, end: 'close' | 'break' | 'hang', signal?: AbortSignal | null): ReadableStream<Uint8Array> {
  let sent = false;
  return new ReadableStream({
    pull(controller) {
      if (!sent && bytes.length) { sent = true; controller.enqueue(bytes); return; }
      if (end === 'close') controller.close();
      else if (end === 'break') controller.error(new TypeError('network error'));
      else signal?.addEventListener('abort', () => controller.error(signal.reason));
    },
  });
}

/** A server for FILE that honours Range unless `ranges` is false; `tries` script each response's end. */
function server(tries: { upTo: number; end: 'close' | 'break' | 'hang' }[], ranges = true) {
  const requests: (string | null)[] = [];
  const fetch = vi.fn(async (_url: string, init: RequestInit) => {
    const range = new Headers(init.headers).get('range');
    requests.push(range);
    const from = ranges && range ? Number(/bytes=(\d+)-/.exec(range)![1]) : 0;
    const { upTo, end } = tries.shift() ?? { upTo: FILE.length, end: 'close' };
    const headers: Record<string, string> = from
      ? { 'content-range': `bytes ${from}-${FILE.length - 1}/${FILE.length}`, 'content-length': String(FILE.length - from) }
      : { 'content-length': String(FILE.length) };
    return new Response(body(FILE.slice(from, upTo), end, init.signal), { status: from ? 206 : 200, headers });
  });
  vi.stubGlobal('fetch', fetch);
  return requests;
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('navigator', { onLine: true });
  vi.stubGlobal('addEventListener', () => {});
  vi.stubGlobal('removeEventListener', () => {});
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('download', () => {
  it('asks for the rest after the connection drops', async () => {
    const requests = server([{ upTo: 40, end: 'break' }]);
    const done = download('/f');
    await vi.runAllTimersAsync();
    expect(await done).toEqual(FILE);
    expect(requests).toEqual([null, 'bytes=40-']);
  });

  it('starts over when the server sends the whole file again', async () => {
    const requests = server([{ upTo: 40, end: 'break' }], false);
    const done = download('/f');
    await vi.runAllTimersAsync();
    expect(await done).toEqual(FILE);
    expect(requests).toEqual([null, 'bytes=40-']);
  });

  it('gives up on a connection that stops sending, and tries again', async () => {
    const statuses: (number | undefined)[] = [];
    server([{ upTo: 30, end: 'hang' }]);
    const done = download('/f', status => statuses.push(status.retryIn));
    await vi.advanceTimersByTimeAsync(STALL_AFTER + 5000);
    expect(await done).toEqual(FILE);
    expect(statuses).toContain(1); // said it was waiting to retry
  });

  it("doesn't retry a missing file", async () => {
    const fetch = vi.fn(async () => new Response(null, { status: 404 }));
    vi.stubGlobal('fetch', fetch);
    await expect(download('/f')).rejects.toThrow('404');
    expect(fetch).toHaveBeenCalledTimes(1);
  });
});
