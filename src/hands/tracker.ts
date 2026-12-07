// Opens the webcam and sends its frames to tracker.worker.ts, one at a time and at most
// MAX_FPS of them, calling back with the hands it finds. Nothing leaves the device.

import type { TrackedHand, TrackerReply, TrackerRequest } from './tracker.worker.ts';

const MAX_FPS = 30;
// Frames go to the tracker this wide. Its models look at 192 and 224 pixel crops anyway, so a
// smaller frame tracks as well (checked on recorded hands) and takes less time to hand over.
const SEND_WIDTH = 320;

export interface HandFrame {
  hands: TrackedHand[];
  aspect: number; // frame height over width
  time: number; // performance.now() of the frame
  ms: number; // how long the tracker took over it
}

/** Why the camera or tracker didn't start, in words for the page. */
export class TrackerError extends Error {}

export class HandTracker {
  private stopped = false;
  private busy = false;
  private lastSent = -Infinity;

  private constructor(readonly stream: MediaStream, readonly video: HTMLVideoElement, private readonly worker: Worker, onFrame: (frame: HandFrame) => void) {
    worker.onmessage = ({ data }: MessageEvent<TrackerReply>) => {
      this.busy = false;
      if ('hands' in data && !this.stopped) onFrame({ hands: data.hands, aspect: data.height / data.width, time: data.time, ms: data.ms });
      if ('error' in data) console.warn('Hand tracker:', data.error);
    };
    this.pump();
  }

  /** Asks for the camera and loads the tracker. Throws a TrackerError saying what went wrong. */
  static async start(onFrame: (frame: HandFrame) => void): Promise<HandTracker> {
    if (!navigator.mediaDevices?.getUserMedia) throw new TrackerError('This browser can’t share a camera with the page.');
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ video: { width: { ideal: 640 }, height: { ideal: 480 }, frameRate: { ideal: 30 } }, audio: false });
    } catch (err) {
      const name = err instanceof DOMException ? err.name : '';
      throw new TrackerError(
        name === 'NotAllowedError' ? 'Camera access was blocked. Allow it in the browser’s site settings to use hand control.'
          : name === 'NotFoundError' || name === 'OverconstrainedError' ? 'No camera was found.'
            : name === 'NotReadableError' ? 'The camera is in use by another app.'
              : 'The camera couldn’t be started.',
      );
    }
    const stopCamera = () => stream.getTracks().forEach(track => track.stop());
    const worker = new Worker(new URL('./tracker.worker.ts', import.meta.url), { type: 'module' });
    try {
      const video = document.createElement('video');
      video.muted = true;
      video.playsInline = true;
      video.srcObject = stream;
      await Promise.all([video.play(), workerReady(worker)]);
      return new HandTracker(stream, video, worker, onFrame);
    } catch (err) {
      stopCamera();
      worker.terminate();
      throw err instanceof TrackerError ? err : new TrackerError('The hand tracker couldn’t be loaded.');
    }
  }

  /** Turns the camera off and drops the tracker. */
  stop(): void {
    this.stopped = true;
    this.stream.getTracks().forEach(track => track.stop());
    this.video.srcObject = null;
    this.worker.terminate();
  }

  /** Sends each new camera frame as it arrives, if the worker is free, at most MAX_FPS a second.
   * requestVideoFrameCallback fires per decoded frame, so a frame isn't held for the next paint or
   * sent twice; where it's missing, the page's frames stand in. */
  private pump(): void {
    if (this.stopped) return;
    const now = performance.now();
    if (!this.busy && now - this.lastSent >= 1000 / MAX_FPS - 4 && this.video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA) {
      this.busy = true;
      this.lastSent = now;
      const width = Math.min(SEND_WIDTH, this.video.videoWidth);
      const height = Math.round((this.video.videoHeight * width) / this.video.videoWidth);
      createImageBitmap(this.video, { resizeWidth: width, resizeHeight: height, resizeQuality: 'low' }).then(frame => {
        if (this.stopped) return frame.close();
        this.worker.postMessage({ frame, time: now } satisfies TrackerRequest, [frame]);
      }, () => { this.busy = false; });
    }
    if ('requestVideoFrameCallback' in this.video) this.video.requestVideoFrameCallback(() => this.pump());
    else requestAnimationFrame(() => this.pump());
  }
}

function workerReady(worker: Worker): Promise<void> {
  return new Promise((resolve, reject) => {
    worker.onmessage = ({ data }: MessageEvent<TrackerReply>) => {
      if ('ready' in data) resolve();
      else if ('error' in data) reject(new TrackerError(`The hand tracker couldn’t be loaded (${data.error}).`));
    };
    worker.onerror = () => reject(new TrackerError('The hand tracker couldn’t be loaded.'));
  });
}
