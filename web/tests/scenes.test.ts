import { describe, expect, it } from 'vitest';
import { BACKDROPS, isMoving, isScene } from '../src/lib/board/backdrop';
import { trimDetail } from '../src/lib/effects/trim';

describe('scenes', () => {
  it('are kept apart from patterns, and all of them move', () => {
    const scenes = BACKDROPS.filter(isScene);
    expect(scenes).toContain('christmas');
    expect(scenes).not.toContain('tides');
    expect(scenes.every(isMoving)).toBe(true);
    expect(isMoving('mist')).toBe(false);
  });
});

describe('trim', () => {
  it('moves on a few cards, holds still on many, and goes when they are tiny', () => {
    expect(trimDetail(1, 5)).toBe('lively');
    expect(trimDetail(1, 200)).toBe('still');
    expect(trimDetail(0.3, 5)).toBe('still');
    expect(trimDetail(0.1, 5)).toBe('none');
  });
});
