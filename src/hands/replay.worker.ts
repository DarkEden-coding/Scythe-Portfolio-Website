// Dev-only: replay.ts's tracker, in a worker as the site's is (MediaPipe's module build loads only
// there). The first message sets it up; each later one is a frame.

import { HandLandmarker } from '@mediapipe/tasks-vision';
import wasmLoaderPath from '@mediapipe/tasks-vision/vision_wasm_module_internal.js?url';
import wasmBinaryPath from '@mediapipe/tasks-vision/vision_wasm_module_internal.wasm?url';
import modelAssetPath from './hand_landmarker.task?url';

let landmarker: HandLandmarker;
self.onmessage = async ({ data }) => {
  if ('numHands' in data) {
    landmarker = await HandLandmarker.createFromOptions(
      { wasmLoaderPath, wasmBinaryPath },
      { baseOptions: { modelAssetPath, delegate: data.delegate }, runningMode: 'VIDEO', numHands: data.numHands },
    );
    postMessage({ ready: true });
    return;
  }
  const { frame, time } = data as { frame: ImageBitmap; time: number };
  const began = performance.now();
  const result = landmarker.detectForVideo(frame, time);
  const ms = performance.now() - began;
  postMessage({ ms, aspect: frame.height / frame.width, hands: result.landmarks.map((image, h) => ({ image, world: result.worldLandmarks[h] })) });
  frame.close();
};
