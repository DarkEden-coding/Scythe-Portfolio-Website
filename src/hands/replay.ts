// Dev-only (replay.html): runs HandLandmarker (in replay.worker.ts) over a capture's frames, extracted to JPEGs in
// capture-data/ (ffmpeg -i x.webm -vf fps=30 capture-data/<name>/%05d.jpg), with the settings in the
// query string, and leaves the landmarks and timings in window.replay for a script to collect.
//   ?frames=<name>&count=<n>&fps=30&hands=2&width=640&delegate=CPU

const q = new URLSearchParams(location.search);
const name = q.get('frames')!;
const count = Number(q.get('count'));
const fps = Number(q.get('fps') ?? 30);
const width = Number(q.get('width') ?? 0); // 0: as recorded
const numHands = Number(q.get('hands') ?? 2);
const delegate = (q.get('delegate') ?? 'CPU') as 'CPU' | 'GPU';
const out = document.getElementById('out')!;

const worker = new Worker(new URL('./replay.worker.ts', import.meta.url), { type: 'module' });
const ask = (message: unknown, transfer: Transferable[] = []) => new Promise<any>(resolve => {
  worker.onmessage = ({ data }) => resolve(data);
  worker.postMessage(message, transfer);
});
await ask({ numHands, delegate });
const frames: { i: number; ms: number; aspect: number; hands: unknown[] }[] = [];
for (let i = 1; i <= count; i++) {
  const blob = await (await fetch(`/capture-data/${name}/${String(i).padStart(5, '0')}.jpg`)).blob();
  const full = await createImageBitmap(blob);
  const bitmap = width && width < full.width
    ? await createImageBitmap(full, { resizeWidth: width, resizeHeight: Math.round((full.height * width) / full.width), resizeQuality: 'medium' })
    : full;
  if (bitmap !== full) full.close();
  const reply = await ask({ frame: bitmap, time: (i * 1000) / fps }, [bitmap]);
  frames.push({ i, ...reply });
  if (i % 100 === 0) out.textContent = `${i} / ${count}`;
}
(window as unknown as { replay: unknown }).replay = { fps, width, numHands, delegate, frames };
out.textContent = 'done';
