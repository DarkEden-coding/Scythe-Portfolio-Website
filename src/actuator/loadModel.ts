import { GLTFLoader, type GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { download } from '../cube/download.ts';
import { describeDownload } from '../ui/loader.ts';
import { reveal } from '../ui/reveal.ts';

// Loading a viewer's model behind the page's loading screen (#loading, with its bar and retry
// button). Shared by the actuator and the machine viewer.

// Decode on worker threads: embedded, the page shares its thread with the site's animation.
MeshoptDecoder.useWorkers(2);

/** Downloads `url` (resuming over a dropped connection, see download.ts), showing how it goes. */
async function load(url: string): Promise<GLTF> {
  const bar = document.querySelector<HTMLElement>('#loading-bar')!;
  const label = document.querySelector('#loading p')!;
  const file = await download(url, (status) => {
    if (status.total) bar.style.width = `${(status.loaded / status.total) * 100}%`;
    label.textContent = status.retryIn === undefined ? 'Loading model' : describeDownload(status);
  });
  const base = url.slice(0, url.lastIndexOf('/') + 1);
  return new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).parseAsync(file.buffer as ArrayBuffer, base);
}

/**
 * Loads the glTF at `url` and makes it into the viewer's model with `build`, offering to try again
 * for as long as either fails.
 */
export async function loadUntilDone<T>(url: string, build: (gltf: GLTF) => T | Promise<T>): Promise<T> {
  const loading = document.querySelector('#loading')!;
  const label = loading.querySelector('p')!;
  const retry = loading.querySelector<HTMLButtonElement>('.retry')!;
  for (;;) {
    try {
      return await build(await load(url));
    } catch (error) {
      console.error(error);
      loading.classList.add('failed');
      label.textContent = 'Could not load the model';
      reveal(retry, true);
      await new Promise((again) => { retry.onclick = again; });
      reveal(retry, false);
      loading.classList.remove('failed');
      label.textContent = 'Loading model';
    }
  }
}
