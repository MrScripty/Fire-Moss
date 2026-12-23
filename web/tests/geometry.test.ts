import { describe, expect, it } from 'vitest';
import { classify, fitWithin } from '../src/lib/assets/import';
import {
  boundsOf,
  boxStroke,
  packPoint,
  resize,
  rowLayout,
  strokePath,
} from '../src/lib/canvas/geometry';

describe('resize', () => {
  const start = { x: 100, y: 100, w: 200, h: 100 };
  it('keeps the opposite corner in place', () => {
    expect(resize(start, 'se', 20, 30, false)).toEqual({ x: 100, y: 100, w: 220, h: 130 });
    expect(resize(start, 'nw', 20, 30, false)).toEqual({ x: 120, y: 130, w: 180, h: 70 });
  });
  it('can keep proportions', () => {
    expect(resize(start, 'se', 200, 0, true)).toEqual({ x: 100, y: 100, w: 400, h: 200 });
  });
  it('never collapses or flips', () => {
    const tiny = resize(start, 'nw', 900, 900, false);
    expect(tiny).toEqual({ x: 284, y: 184, w: 16, h: 16 });
    const proportional = resize(start, 'se', -900, -900, true);
    expect(proportional.w / proportional.h).toBeCloseTo(2);
    expect(proportional.h).toBeGreaterThanOrEqual(16);
  });
});

describe('strokes', () => {
  it('are stored relative to a box that surrounds them', () => {
    const points = [...packPoint(50, 60, 0.5), ...packPoint(80, 100, 0.5)];
    const boxed = boxStroke(points, 5);
    expect(boxed).toEqual({
      x: 45,
      y: 55,
      w: 40,
      h: 50,
      points: [50, 50, 50, 350, 450, 50],
    });
  });
  it('draw something even for a single tap', () => {
    expect(strokePath(packPoint(5, 5, 0.5), 4)).toMatch(/^M.*Z$/);
    expect(strokePath([], 4)).toBe('');
  });
});

it('bounds are empty without items', () => {
  expect(boundsOf([])).toBeNull();
  expect(
    boundsOf([
      { x: -5, y: 0, w: 10, h: 10 },
      { x: 20, y: 5, w: 1, h: 20 },
    ]),
  ).toEqual({ x: -5, y: 0, w: 26, h: 25 });
});

describe('files', () => {
  it.each([
    ['song.mp3', 'audio/mp3', { type: 'audio', mime: 'audio/mpeg' }],
    ['SONG.MP3', '', { type: 'audio', mime: 'audio/mpeg' }],
    ['photo.jpg', 'image/jpeg', { type: 'image', mime: 'image/jpeg' }],
    ['image', 'image/png', { type: 'image', mime: 'image/png' }],
    ['robot.glb', 'application/octet-stream', { type: 'model', format: 'glb' }],
    ['notes.md', '', { type: 'text' }],
    ['page.html', 'text/html', { type: 'file' }],
    ['movie.webm', 'video/webm', { type: 'video', mime: 'video/webm' }],
  ])('%s is recognised', (name, type, expected) => {
    expect(classify(name, type)).toEqual(expected);
  });
  it('large pictures are scaled down in proportion', () => {
    expect(fitWithin(4000, 2000, 480)).toEqual({ w: 480, h: 240 });
    expect(fitWithin(100, 50, 480)).toEqual({ w: 100, h: 50 });
  });
});

it('files added together are laid out in rows', () => {
  const place = rowLayout();
  const size = { x: 10, y: 20, w: 500, h: 100 };
  expect(place(size)).toEqual({ x: 10, y: 20 });
  expect(place({ ...size, h: 300 })).toEqual({ x: 534, y: 20 });
  expect(place(size)).toEqual({ x: 10, y: 344 });
  expect(place({ ...size, w: 100 })).toEqual({ x: 534, y: 344 });
});
