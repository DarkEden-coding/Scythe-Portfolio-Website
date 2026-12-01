// The load bar over the cube while the first one comes in: its download, then getting it onto the
// GPU. The download is most of the wait, so it fills most of the bar.

import type { DownloadStatus } from '../cube/download.ts';
import { reveal } from './reveal.ts';

const DOWNLOAD_SHARE = 0.85;

const mb = (bytes: number) => (bytes / 1e6).toFixed(1);

/** What a download is doing, in a few words: its bytes, or why it's waiting. */
export function describeDownload({ loaded, total, retryIn }: DownloadStatus): string {
  if (retryIn === Infinity) return 'offline · resumes when you reconnect';
  if (retryIn === 0) return 'connection lost · reconnecting';
  if (retryIn !== undefined) return `connection lost · retrying in ${retryIn} s`;
  return total ? `${mb(loaded)} of ${mb(total)} MB` : `${mb(loaded)} MB`;
}

export class Loader {
  private readonly root: HTMLElement;
  private readonly track: HTMLElement;
  private readonly fill: HTMLElement;
  private readonly value: HTMLElement;
  private readonly detail: HTMLElement;
  private readonly retry: HTMLButtonElement;
  private shown = 0;
  active = true;

  constructor(root: HTMLElement) {
    this.root = root;
    this.track = root.querySelector('.loader__track')!;
    this.fill = root.querySelector('.loader__fill')!;
    this.value = root.querySelector('.loader__value')!;
    this.detail = root.querySelector('.loader__detail')!;
    this.retry = root.querySelector('.loader__retry')!;
  }

  /** The cube file's download so far, or its wait to try again. */
  download(status: DownloadStatus): void {
    this.detail.textContent = describeDownload(status);
    if (status.total) this.set(DOWNLOAD_SHARE * Math.min(1, status.loaded / status.total));
  }

  /** How far the cube is onto the GPU, 0..1. */
  upload(fraction: number): void {
    this.detail.textContent = 'building the voxels';
    this.set(DOWNLOAD_SHARE + (1 - DOWNLOAD_SHARE) * fraction);
  }

  done(): void {
    if (!this.active) return;
    this.active = false;
    this.set(1);
    this.root.classList.add('is-done');
    // Gone once its fade has played out (or its entrance, if it finished loading before that ended).
    void Promise.allSettled(this.root.getAnimations().map((a) => a.finished)).then(() => { this.root.hidden = true; });
  }

  /** Gave up on the connection: says so, with a button that calls `again`. */
  fail(again: () => void): void {
    this.detail.textContent = 'could not load the cube';
    this.root.classList.add('is-failed');
    reveal(this.retry, true);
    this.retry.onclick = again;
  }

  /** Back to waiting after a failure, trying again. */
  resume(): void {
    reveal(this.retry, false);
    this.root.classList.remove('is-failed');
    this.detail.textContent = 'connecting';
  }

  private set(fraction: number): void {
    this.shown = Math.max(this.shown, fraction); // never goes backwards
    const percent = Math.round(this.shown * 100);
    this.fill.style.transform = `scaleX(${this.shown})`;
    this.value.textContent = `${percent}%`;
    this.track.setAttribute('aria-valuenow', String(percent));
  }
}
