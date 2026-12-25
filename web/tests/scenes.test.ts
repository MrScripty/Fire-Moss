import { describe, expect, it } from 'vitest';
import { BACKDROPS, isMoving, isScene } from '../src/lib/board/backdrop';
import { lightningAt } from '../src/lib/canvas/scenes/weather';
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

describe('lightning', () => {
  const FRAME = 1 / 60;
  const lights = Array.from(
    { length: 60 * 60 * 30 },
    (_, frame) => lightningAt(frame * FRAME).light,
  );

  it('flashes at most twice in any second, and rarely', () => {
    const peaks = lights.flatMap((light, frame) => {
      const rises = light > (lights[frame - 1] ?? 0);
      return rises && light >= (lights[frame + 1] ?? 0) && light > 0.05 ? [frame * FRAME] : [];
    });
    expect(peaks.length).toBeGreaterThan(20);
    for (const [index, peak] of peaks.entries()) {
      // The third one after it.
      expect((peaks[index + 2] ?? Infinity) - peak).toBeGreaterThan(1);
    }
    const dark = lights.filter((light) => light < 0.01).length / lights.length;
    expect(dark).toBeGreaterThan(0.7);
  });

  it('swells instead of jumping', () => {
    const steps = lights.map((light, frame) => Math.abs(light - (lights[frame - 1] ?? 0)));
    expect(steps.reduce((most, step) => Math.max(most, step), 0)).toBeLessThan(0.12);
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
