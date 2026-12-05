import { describe, expect, it } from 'vitest';
import { CHAOS } from '../presets';
import { chaosToLevel, gzip, levelToChaos, unpacker } from './cubeFile';

describe('cube files', () => {
  it('maps the level range onto 0..max e-folds per second', () => {
    expect(levelToChaos(0)).toBe(0);
    expect(levelToChaos(CHAOS.levels - 1)).toBe(CHAOS.max);
    expect(chaosToLevel(levelToChaos(17))).toBeCloseTo(17);
  });

  it('round-trips through gzip', async () => {
    const bytes = Uint8Array.from({ length: 5000 }, (_, i) => (i * 7) % 256);
    const packed = await gzip(bytes);
    const res = new Response(new Blob([packed as BlobPart]).stream().pipeThrough(new DecompressionStream('gzip')));
    expect(new Uint8Array(await res.arrayBuffer())).toEqual(bytes);
  });

  it('unpacks while the file comes in', async () => {
    const n = 16;
    const cube = Uint8Array.from({ length: n ** 3 }, (_, i) => (i * 31) % 64);
    const packed = await gzip(cube);
    const heard: number[] = [];
    const unpack = unpacker('/c', n, (bytes, filled) => {
      expect(bytes.subarray(0, filled)).toEqual(cube.subarray(0, filled));
      heard.push(filled);
    });
    const half = packed.length >> 1;
    unpack.feed(packed.subarray(0, half), 0);
    unpack.feed(packed.subarray(0, half + 10), 0); // a try that started the file over
    for (let at = half + 10; at < packed.length; at += 50) unpack.feed(packed.subarray(at, at + 50), at);
    expect(await unpack.finish()).toEqual(cube);
    expect(heard.at(-1)).toBe(n ** 3);
    expect(heard).toEqual([...heard].sort((a, b) => a - b));
  });

  it('rejects a file with the wrong number of voxels', async () => {
    const unpack = unpacker('/c', 4);
    unpack.feed(await gzip(new Uint8Array(60)), 0);
    await expect(unpack.finish()).rejects.toThrow('expected 64 voxels, got 60');
  });
});
