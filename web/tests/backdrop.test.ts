import { describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import { BACKDROPS } from '../src/lib/board/backdrop';
import { Board } from '../src/lib/board/board';
import { contourLines, landscape } from '../src/lib/canvas/contours';
import { spacingAt } from '../src/lib/canvas/pattern';

describe('backdrop', () => {
  it('reaches other people, and is not undone with an edit', () => {
    const [mine, theirs] = [new Board(), new Board()];
    mine.setBackdrop('grid');
    mine.undo.undo();
    Y.applyUpdate(theirs.doc, Y.encodeStateAsUpdate(mine.doc));
    expect(theirs.backdrop).toBe('grid');
  });

  it('says for which celebration it was chosen, also after a choice where that is over', () => {
    const [mine, theirs] = [new Board(), new Board()];
    expect(mine.holidayAside).toBeNull();
    mine.setBackdrop('grid', 'christmas-2026');
    mine.setBackdrop('rain');
    Y.applyUpdate(theirs.doc, Y.encodeStateAsUpdate(mine.doc));
    expect([theirs.backdrop, theirs.holidayAside]).toEqual(['rain', 'christmas-2026']);
    for (const strange of [7, null, {}, 'x'.repeat(1000)]) {
      theirs.doc.getMap('meta').set('holidayAside', strange);
      expect(theirs.holidayAside).toBeNull();
    }
  });

  it('is the first one on boards without a choice, or with one we do not know', () => {
    const board = new Board();
    expect(board.backdrop).toBe(BACKDROPS[0]);
    for (const strange of ['lava', 7, null, 'toString']) {
      board.doc.getMap('meta').set('backdrop', strange);
      expect(board.backdrop).toBe(BACKDROPS[0]);
    }
  });
});

describe('contour lines', () => {
  const SIZE = 72;
  const spot = (x: number, y: number) => `${x.toFixed(3)} ${y.toFixed(3)}`;

  it.each([
    [-1.1, 0],
    [0.1, 0],
    [0.9, 0],
    [0.1, 40],
    [0.5, 3600],
  ])('at height %d after %d s end only at the edges, where tiles meet', (level, seconds) => {
    const lines = contourLines(landscape(seconds), level);
    expect(lines.length).toBeGreaterThan(0);
    const ends = lines
      .filter((line) => spot(...line[0]!) !== spot(...line.at(-1)!))
      .flatMap((line) => [line[0]!, line.at(-1)!]);
    const sorted = (side: 0 | 1, edge: number) =>
      ends
        .filter((end) => Math.abs(end[side] - edge) < 1e-6)
        .map((end) => end[1 - side]!.toFixed(3))
        .sort();
    expect(sorted(0, 0)).toEqual(sorted(0, SIZE));
    expect(sorted(1, 0)).toEqual(sorted(1, SIZE));
    const onEdges = [sorted(0, 0), sorted(0, SIZE), sorted(1, 0), sorted(1, SIZE)].flat();
    expect(onEdges).toHaveLength(ends.length);
  });
});

describe('pattern spacing', () => {
  it('stays readable at every zoom, and fits the board', () => {
    for (let zoom = 0.05; zoom <= 8; zoom *= 1.07) {
      const spacing = spacingAt('dots', zoom);
      expect(spacing).toBeGreaterThanOrEqual(16);
      expect(spacing).toBeLessThan(32);
      expect(Math.log2(spacing / (24 * zoom)) % 1).toBeCloseTo(0);
    }
  });
});
