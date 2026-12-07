// Dev-only (capture.html): cues "pinch" and "open" for ten seconds each while recording the webcam
// and the tracker's output, then saves both, so the pinch can be tuned against real hands and the
// tracker's settings compared on the same footage (scripts/dev/ replays it).

import { HandTracker, type HandFrame } from './tracker.ts';

type Label = 'pinch' | 'open';
const SEGMENTS: [Label, string][] = [
  ['open', 'Palm to the camera, hold still'],
  ['pinch', 'Pinch, hold still'],
  ['open', 'Move your hand all around'],
  ['pinch', 'Keep pinching, move all around'],
  ['open', 'Fingers close but NOT touching'],
  ['pinch', 'Pinch, turn and tilt your hand'],
  ['open', 'Turn and tilt your hand'],
  ['pinch', 'Pinch, move fast'],
  ['open', 'Move fast'],
  ['pinch', 'Pinch, move nearer and farther'],
  ['open', 'Move nearer and farther'],
  ['pinch', 'Pinch with your other hand'],
];
const SEGMENT_MS = 10_000;
const READY_MS = 3_000;
const SETTLE_MS = 1_500; // the start of each cue, while the hand changes over: flagged, not trusted

const $ = (id: string) => document.getElementById(id)!;
const cue = $('cue'), how = $('how'), count = $('count'), bar = $('bar'), next = $('next');

interface Sample {
  t: number; // ms from the recording's start to the frame's capture
  arrived: number; // ms from the recording's start to the tracker's answer
  ms: number; // tracker time
  segment: number; // -1 before the first cue
  label: Label | null;
  settle: boolean;
  aspect: number;
  hands: HandFrame['hands'];
}

$('start').addEventListener('click', async () => {
  $('start').remove();
  $('intro').remove();
  cue.textContent = 'Starting…';
  const samples: Sample[] = [];
  let recStart = 0;
  let begin = Infinity; // when the first cue starts
  const at = (t: number) => {
    const i = Math.floor((t - begin) / SEGMENT_MS);
    return i >= 0 && i < SEGMENTS.length ? { i, settle: t - begin - i * SEGMENT_MS < SETTLE_MS } : null;
  };
  const tracker = await HandTracker.start(frame => {
    if (!recStart) return;
    const seg = at(frame.time);
    samples.push({
      t: frame.time - recStart, arrived: performance.now() - recStart, ms: frame.ms,
      segment: seg?.i ?? -1, label: seg ? SEGMENTS[seg.i][0] : null, settle: seg?.settle ?? true,
      aspect: frame.aspect, hands: frame.hands,
    });
  });
  const preview = $('preview') as HTMLVideoElement;
  preview.srcObject = tracker.stream;
  preview.hidden = false;
  void preview.play();

  const chunks: Blob[] = [];
  const recorder = new MediaRecorder(tracker.stream, { mimeType: 'video/webm;codecs=vp9', videoBitsPerSecond: 8_000_000 });
  recorder.ondataavailable = e => chunks.push(e.data);
  await new Promise<void>(resolve => { recorder.onstart = () => resolve(); recorder.start(1000); });
  recStart = performance.now();
  begin = recStart + READY_MS;
  const track = tracker.stream.getVideoTracks()[0].getSettings();

  const tick = () => {
    const now = performance.now();
    if (now < begin) {
      document.body.className = '';
      cue.textContent = 'Get ready';
      how.textContent = 'First: open hand, palm to the camera';
      count.textContent = String(Math.ceil((begin - now) / 1000));
      requestAnimationFrame(tick);
      return;
    }
    const seg = at(now);
    if (!seg) return finish();
    const [label, text] = SEGMENTS[seg.i];
    document.body.className = `${label}${seg.settle ? ' settle' : ''}`;
    cue.textContent = label.toUpperCase();
    how.textContent = text;
    const left = begin + (seg.i + 1) * SEGMENT_MS - now;
    count.textContent = `${Math.ceil(left / 1000)} s · ${seg.i + 1} of ${SEGMENTS.length}`;
    bar.style.width = `${((now - begin) / (SEGMENTS.length * SEGMENT_MS)) * 100}%`;
    const upcoming = SEGMENTS[seg.i + 1];
    next.textContent = upcoming && left < 2500 ? `Next: ${upcoming[0].toUpperCase()} · ${upcoming[1]}` : '';
    requestAnimationFrame(tick);
  };

  const finish = async () => {
    document.body.className = '';
    cue.textContent = 'Saving…';
    how.textContent = next.textContent = count.textContent = '';
    await new Promise<void>(resolve => { recorder.onstop = () => resolve(); recorder.stop(); });
    tracker.stop();
    preview.hidden = true;
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const meta = { segments: SEGMENTS, segmentMs: SEGMENT_MS, readyMs: READY_MS, settleMs: SETTLE_MS, camera: track, userAgent: navigator.userAgent };
    save(new Blob([JSON.stringify({ meta, samples })], { type: 'application/json' }), `hand-capture-${stamp}.json`);
    save(new Blob(chunks, { type: 'video/webm' }), `hand-capture-${stamp}.webm`);
    cue.textContent = 'Done';
    how.textContent = 'Two files are in your Downloads. Thanks!';
  };

  requestAnimationFrame(tick);
});

function save(blob: Blob, name: string): void {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
}
