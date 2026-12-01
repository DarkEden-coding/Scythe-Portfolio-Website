import { describe, expect, it } from 'vitest';
import { decodeRecords } from './toolpaths.ts';

describe('toolpath records', () => {
  it('unpacks quantised points and keeps width and feature bits exact', () => {
    // x = -12.345 mm, y = 40 mm, z = 3.42 mm, width 0.45 mm, inner wall (type 1), 0.18 mm layer.
    const buffer = new ArrayBuffer(8);
    const view = new DataView(buffer);
    view.setInt16(0, Math.round(-12.345 / 0.005), true);
    view.setInt16(2, 40 / 0.005, true);
    view.setUint16(4, 3420, true);
    view.setUint8(6, 45);
    view.setUint8(7, (1 << 5) | 18);

    const [x, y, z, packed] = decodeRecords(buffer);
    expect(x).toBeCloseTo(-12.345, 2);
    expect(y).toBeCloseTo(40, 5);
    expect(z).toBeCloseTo(3.42, 5);
    expect(packed % 256).toBe(45);
    expect(Math.floor(packed / 256) >> 5).toBe(1);
    expect(Math.floor(packed / 256) % 32).toBe(18);
  });
});
