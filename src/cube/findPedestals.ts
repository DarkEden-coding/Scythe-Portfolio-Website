// Asks pedestal.worker.ts for pedestals to stand a live view on (see pedestal.ts), sending each
// cube's levels over once.

import type { Volume } from './hit.ts';
import type { Pedestal, PedestalSearch } from './pedestal.ts';
import type { PedestalReply, PedestalRequest } from './pedestal.worker.ts';

let worker: Worker | null = null;
let sent: Volume | null = null;
let nextId = 0;
const waiting = new Map<number, { resolve: (pedestals: Pedestal[]) => void; reject: (err: Error) => void }>();

/** Pedestals in `volume` for `search`, best first (at most 24). */
export function findPedestals(volume: Volume, search: PedestalSearch): Promise<Pedestal[]> {
  if (!worker) {
    worker = new Worker(new URL('./pedestal.worker.ts', import.meta.url), { type: 'module' });
    worker.onmessage = ({ data }: MessageEvent<PedestalReply>) => {
      const job = waiting.get(data.id);
      waiting.delete(data.id);
      if ('error' in data) job?.reject(new Error(data.error));
      else job?.resolve(data.pedestals);
    };
  }
  const id = nextId++;
  const request: PedestalRequest = { id, search };
  const transfer: Transferable[] = [];
  if (volume !== sent) {
    // A copy: the page keeps its own, to check the camera's way down against.
    const bytes = volume.bytes.slice();
    request.volume = { bytes, n: volume.n };
    transfer.push(bytes.buffer);
    sent = volume;
  }
  return new Promise((resolve, reject) => {
    waiting.set(id, { resolve, reject });
    worker!.postMessage(request, transfer);
  });
}
