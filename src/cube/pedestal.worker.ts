// Runs findPedestals off the main thread (see pedestal.ts). It keeps the last volume it was sent,
// so a cube's 32 MB of levels are copied over once, not for every search.

import type { Volume } from './hit.ts';
import { findPedestals, type Pedestal, type PedestalSearch } from './pedestal.ts';

export interface PedestalRequest {
  id: number;
  volume?: Volume; // only when it changes
  search: PedestalSearch;
}
export type PedestalReply = { id: number; pedestals: Pedestal[] } | { id: number; error: string };

let volume: Volume | null = null;

self.onmessage = ({ data }: MessageEvent<PedestalRequest>) => {
  if (data.volume) volume = data.volume;
  try {
    if (!volume) throw new Error('no volume');
    (self as unknown as Worker).postMessage({ id: data.id, pedestals: findPedestals(volume, data.search).slice(0, 24) } satisfies PedestalReply);
  } catch (err) {
    (self as unknown as Worker).postMessage({ id: data.id, error: String(err) } satisfies PedestalReply);
  }
};
