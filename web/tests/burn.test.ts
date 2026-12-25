import { describe, expect, it } from 'vitest';
import { burnInwards, burnOutwards } from '../src/lib/effects/burn';
import { aroundBox, strands } from '../src/lib/effects/outline';

describe('burning', () => {
  it('leaves everything at first, less and less, and nothing in the end', () => {
    const edge = aroundBox(200, 100, 40, 12);
    const remaining = burnInwards(edge, 3);
    const first = remaining(0);
    first.points.forEach((point, index) => {
      expect(point.x).toBeCloseTo(edge[index]!.x);
      expect(point.y).toBeCloseTo(edge[index]!.y);
    });
    expect(first.burned.every((share) => share === 0)).toBe(true);

    const size = (moment: number) => {
      const { points } = remaining(moment);
      const doubled = points.reduce((sum, { x, y }, index) => {
        const next = points[(index + 1) % points.length]!;
        return sum + x * next.y - next.x * y;
      }, 0);
      return Math.abs(doubled) / 2;
    };
    const sizes = [0, 0.3, 0.6, 0.9, 1].map(size);
    expect(sizes).toEqual([...sizes].sort((a, b) => b - a));
    expect(sizes.at(-1)).toBeCloseTo(0);
    // It is on fire all around before much of it is gone.
    expect(remaining(0.5).burned.every((share) => share > 0)).toBe(true);
  });

  it('reaches every point of a line, the nearest first', () => {
    const { hole, when } = burnOutwards({ x: 0, y: 0 });
    expect(when({ x: 0, y: 0 })).toBe(0);
    expect(when({ x: 100, y: 0 })).toBeGreaterThan(when({ x: 10, y: 0 }));
    const [east] = hole(when({ x: 100, y: 0 }));
    expect(east!.x).toBeCloseTo(100);
  });
});

describe('outlines', () => {
  it('rounds the corners of a box and stays on its edge', () => {
    const points = aroundBox(100, 60, 200, 10);
    for (const { x, y } of points) {
      expect(Math.min(x, y, 100 - x, 60 - y)).toBeGreaterThanOrEqual(-0.001);
      expect(Math.min(x, 100 - x) + Math.min(y, 60 - y)).toBeGreaterThan(5);
    }
    // A level line has no height.
    expect(aroundBox(100, 0, 8, 10).every(({ y }) => y === 0)).toBe(true);
  });

  it('draws only the pieces that are wanted, as few lines as possible', () => {
    const points = [0, 1, 2, 3].map((x) => ({ x, y: 0 }));
    expect(strands(points, (piece) => piece !== 1)).toBe('M0.0 0.0L1.0 0.0M2.0 0.0L3.0 0.0');
    expect(strands(points, (piece) => piece === 3, true)).toBe('M3.0 0.0L0.0 0.0');
  });
});
