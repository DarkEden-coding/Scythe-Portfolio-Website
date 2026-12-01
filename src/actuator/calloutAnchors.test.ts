import { describe, expect, it } from 'vitest';
import { insets } from './calloutAnchors.ts';

/** A pick's part owners from rows of characters: '.' for none, a digit for that part. */
function grid(rows: string[]): { owner: Int32Array; width: number; height: number } {
  const owner = Int32Array.from(rows.join(''), (c) => (c === '.' ? -1 : Number(c)));
  return { owner, width: rows[0].length, height: rows.length };
}

describe('insets', () => {
  it('measures how far each pixel is from the edge of its own part', () => {
    const { owner, width, height } = grid([
      '.......',
      '.11111.',
      '.11111.',
      '.11111.',
      '.11111.',
      '.11111.',
      '.......',
    ]);
    const d = insets(owner, width, height);
    expect(d[0]).toBe(0);
    expect(d[1 * width + 1]).toBe(1);
    expect(d[3 * width + 3]).toBe(3);
  });

  it('counts another part as an edge, as well as empty space and the image border', () => {
    const { owner, width, height } = grid([
      '1112222',
      '1112222',
      '1112222',
    ]);
    const d = insets(owner, width, height);
    // The middle of part 1, next to part 2 on one side and the border on the others.
    expect(d[1 * width + 1]).toBe(2);
    expect(d[1 * width + 2]).toBe(1);
    expect(d[1 * width + 3]).toBe(1);
  });
});
