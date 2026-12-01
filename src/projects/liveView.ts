// A project's live view (ProjectContent.viewer): its own page in a frame over the cube, drawn without
// a background so the cube shows through around it. main.ts starts it at the station, then
// reveals it near the bottom of the dive. It reports its camera so the cube follows it.
// Once hidden and stopped, it draws nothing. The messages are in
// src/actuator/embed.ts.

import { listen, type FromViewer, type ToViewer, type ViewerArea, type ViewerCamera, type ViewerLight, type ViewerWindow } from '../actuator/embed.ts';

export type LiveState = 'stopped' | 'running' | 'shown';

export class LiveView {
  /** Whether the page's explainer is open. */
  explaining = false;
  /** The view's camera this frame, once it's running. */
  camera: ViewerCamera | null = null;
  /** Whether `camera` is framed for the area last given (see place). */
  framed = false;
  /** The model's height, mm, once the view is ready. */
  height = 0;
  private readonly frame: HTMLIFrameElement;
  private ready = false;
  private state: LiveState = 'stopped';
  private explainWhenReady = false;
  private area = '';
  private opacity = 0;
  private pendingArea?: ViewerArea;

  /** `onTour` hears when the explainer opens and closes; `onEscape`, Escape pressed in the view outside it. */
  constructor(host: HTMLElement, private readonly on: { tour: (open: boolean) => void; escape: () => void }) {
    this.frame = document.createElement('iframe');
    this.frame.className = 'live';
    this.frame.title = 'Live 3D view';
    this.frame.inert = true;
    host.append(this.frame);
    listen<FromViewer>(message => {
      if (message.actuator === 'ready') {
        this.ready = true;
        this.height = message.height;
        this.apply();
      } else if (message.actuator === 'tour') {
        this.explaining = message.open;
        this.on.tour(message.open);
      } else this.on.escape();
    });
  }

  /** Starts loading a view (once per address). */
  load(src: string): void {
    if (this.frame.getAttribute('src') === src) return;
    this.ready = false;
    this.framed = false;
    this.area = '';
    this.pendingArea = undefined;
    this.camera = null;
    this.frame.src = src;
  }

  /** Stopped (hidden, not drawing), running unseen, or shown (fading in once it's ready). */
  set(state: LiveState): void {
    if (state === this.state) return;
    this.state = state;
    if (state === 'stopped') this.explainWhenReady = false;
    if (state !== 'shown' && this.explaining) this.send({ actuator: 'close' });
    this.apply();
  }

  /** The dive drives the fade on arrival and the same fade in reverse on departure. */
  reveal(opacity: number): void {
    if (this.opacity === opacity) return;
    this.opacity = opacity;
    this.apply();
  }

  /** Puts the model in the middle of `slot` (page coordinates). */
  place(slot: DOMRect): void {
    if (!slot.width || !slot.height) return; // laid out out of sight
    const frame = this.frame.getBoundingClientRect();
    const area = { left: slot.left - frame.left, top: slot.top - frame.top, width: slot.width, height: slot.height };
    const key = JSON.stringify(area);
    if (key === this.area || !this.ready) return;
    this.area = key;
    this.framed = false; // until it reports a camera framed for it
    this.pendingArea = area;
  }

  /**
   * Use the same camera for the model and cube in the page's current frame. While it is faded out,
   * the view only works out its camera. `light`: the cube's sun, and its camera on the way down.
   */
  draw(elapsed: number, light?: ViewerLight): void {
    if (!this.ready || (this.state === 'stopped' && this.opacity === 0)) return;
    const frame = this.frame.contentWindow as ViewerWindow | null;
    if (!frame?.drawActuator) return;
    this.camera = frame.drawActuator(elapsed, this.pendingArea, this.opacity > 0, light);
    this.framed = this.area !== '';
    this.pendingArea = undefined;
  }

  /** Opens the view's explainer, giving it the keyboard (arrow keys step through it). */
  explain(): void {
    if (!this.ready || this.state !== 'shown') {
      this.explainWhenReady = true;
      return;
    }
    this.explainWhenReady = false;
    this.frame.contentWindow?.focus();
    this.send({ actuator: 'explain' });
  }

  closeTour(): void {
    this.send({ actuator: 'close' });
  }

  private apply(): void {
    const shown = this.state === 'shown' && this.ready;
    const opacity = this.ready ? this.opacity : 0;
    this.frame.classList.toggle('is-shown', shown);
    this.frame.inert = !shown;
    this.frame.style.opacity = String(opacity);
    this.frame.style.visibility = opacity > 0 ? 'visible' : 'hidden';
    if (shown && this.explainWhenReady) this.explain();
  }

  private send(message: ToViewer): void {
    this.frame.contentWindow?.postMessage(message, location.origin);
  }
}
