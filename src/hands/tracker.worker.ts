// Finds hands in camera frames with MediaPipe's HandLandmarker, off the main thread so the cube's
// frames don't wait on it. Inference runs on the CPU: the GPU delegate would compete with the ray
// marcher for the GPU. The Wasm and the model are served from this site.

import { HandLandmarker, type HandLandmarkerResult } from '@mediapipe/tasks-vision';
import wasmLoaderPath from '@mediapipe/tasks-vision/vision_wasm_module_internal.js?url';
import wasmBinaryPath from '@mediapipe/tasks-vision/vision_wasm_module_internal.wasm?url';
import modelAssetPath from './hand_landmarker.task?url';
import type { Landmark } from './gesture.ts';

export interface TrackedHand {
  image: Landmark[]; // 0–1 across and down the frame
  world: Landmark[]; // metres, around the hand's centre
}
export type TrackerRequest = { frame: ImageBitmap; time: number };
export type TrackerReply =
  | { ready: true }
  | { hands: TrackedHand[]; width: number; height: number; time: number; ms: number }
  | { error: string };

const post = (reply: TrackerReply) => (self as unknown as Worker).postMessage(reply);

// MediaPipe also posts usage stats (timings, no images) to Google once a minute. This worker only
// talks to this site; refused, the stats logger gives up after its first try.
const siteFetch = self.fetch.bind(self);
self.fetch = (input, init) => {
  const url = new URL(input instanceof Request ? input.url : String(input), self.location.href);
  return url.origin === self.location.origin ? siteFetch(input, init) : Promise.reject(new TypeError(`Blocked ${url.origin}`));
};

const landmarker = HandLandmarker.createFromOptions(
  { wasmLoaderPath, wasmBinaryPath },
  // One hand: asked for two, it runs its hand detector on every frame looking for the second, which
// halved the rate (15 fps to 30 on recorded hands). On the GPU it was no faster beside the cube.
  { baseOptions: { modelAssetPath, delegate: 'CPU' }, runningMode: 'VIDEO', numHands: 1 },
);
landmarker.then(() => post({ ready: true }), (err: unknown) => post({ error: String(err) }));

self.onmessage = async ({ data }: MessageEvent<TrackerRequest>) => {
  const { frame, time } = data;
  try {
    const tracker = await landmarker;
    const began = performance.now();
    const result: HandLandmarkerResult = tracker.detectForVideo(frame, time);
    const hands = result.landmarks.map((image, i) => ({ image, world: result.worldLandmarks[i] }));
    post({ hands, width: frame.width, height: frame.height, time, ms: performance.now() - began });
  } catch (err) {
    post({ error: String(err) });
  } finally {
    frame.close();
  }
};
