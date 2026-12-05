// The load bar for the cube downloads: what's coming in, how far it's got, and its waits and failures.
// While nothing is on screen it sits over the middle of the cube; once a cube shows it docks under
// the header, in the hint's place, so it doesn't cover the cube. main.ts says each frame what it
// should show (see LoaderState).

import type { DownloadStatus } from '../cube/download.ts';
import { reveal } from './reveal.ts';

const mb = (bytes: number) => (bytes / 1e6).toFixed(1);

/** What a download is doing, in a few words: its bytes, or why it's waiting. */
export function describeDownload({ loaded, total, retryIn }: DownloadStatus): string {
  if (retryIn === Infinity) return 'offline · resumes when you reconnect';
  if (retryIn === 0) return 'connection lost · reconnecting';
  if (retryIn !== undefined) return `connection lost · retrying in ${retryIn} s`;
  return total ? `${mb(loaded)} of ${mb(total)} MB` : `${mb(loaded)} MB`;
}

export interface LoaderState {
  key: string; // what's loading: a new one starts the bar from empty
  docked: boolean; // under the header rather than over the middle
  title: string;
  detail: string;
  fraction: number; // 0..1; the bar never goes back for the same key
  retry?: () => void; // it failed: the Try again button calls this
}

// ms a load has to last before the bar shows, so a cube from Cache Storage doesn't flash it up.
const SHOW_AFTER = 250;

export class Loader {
  private readonly root: HTMLElement;
  private readonly title: HTMLElement;
  private readonly track: HTMLElement;
  private readonly fill: HTMLElement;
  private readonly value: HTMLElement;
  private readonly detail: HTMLElement;
  private readonly retry: HTMLButtonElement;
  private key = '';
  private shown = 0;
  private visible: boolean;
  private waitingSince: number | null = null;

  constructor(root: HTMLElement) {
    this.root = root;
    this.title = root.querySelector('.loader__title')!;
    this.track = root.querySelector('.loader__track')!;
    this.fill = root.querySelector('.loader__fill')!;
    this.value = root.querySelector('.loader__value')!;
    this.detail = root.querySelector('.loader__detail')!;
    this.retry = root.querySelector('.loader__retry')!;
    this.visible = !root.hidden;
  }

  /** Shows `state`, or fades out for null. */
  update(state: LoaderState | null): void {
    if (!state) {
      this.waitingSince = null;
      this.setVisible(false);
      return;
    }
    if (!this.visible) {
      this.waitingSince ??= performance.now();
      if (!state.retry && performance.now() - this.waitingSince < SHOW_AFTER) return;
      this.setVisible(true);
    }
    if (state.key !== this.key) {
      this.key = state.key;
      this.shown = 0;
    }
    this.root.classList.toggle('is-docked', state.docked);
    this.root.classList.toggle('is-failed', !!state.retry);
    setText(this.title, state.title);
    setText(this.detail, state.detail);
    reveal(this.retry, !!state.retry);
    this.retry.onclick = state.retry ?? null;
    this.shown = Math.max(this.shown, Math.min(1, state.fraction));
    const percent = Math.round(this.shown * 100);
    this.fill.style.transform = `scaleX(${this.shown})`;
    setText(this.value, `${percent}%`);
    this.track.setAttribute('aria-valuenow', String(percent));
  }

  private setVisible(visible: boolean): void {
    if (visible === this.visible) return;
    this.visible = visible;
    this.root.classList.toggle('is-done', !visible);
    if (visible) {
      this.root.hidden = false;
      return;
    }
    // Gone once its fade has played out (or its entrance, if it finished loading before that ended).
    void Promise.allSettled(this.root.getAnimations().map((a) => a.finished)).then(() => {
      if (!this.visible) this.root.hidden = true;
    });
  }
}

function setText(el: HTMLElement, text: string): void {
  if (el.textContent !== text) el.textContent = text;
}
