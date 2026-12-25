import { describe, expect, it } from 'vitest';
import {
  FIRST,
  RATE,
  untouched,
  type Arrangement,
  type Clip,
  type Sound,
} from '../src/lib/editors/audio/arrangement';
import * as edit from '../src/lib/editors/audio/edit';
import { channelsOf, mixdown, mixInto, peakOf, type Samples } from '../src/lib/editors/audio/mix';
import { columns, peaksOf } from '../src/lib/editors/audio/peaks';
import { EDGE, levelAt, planOf } from '../src/lib/editors/audio/plan';

const LENGTH = 10_000;
const hash = (letter: string) => letter.repeat(64);
const sound = (letter: string): Sound => ({
  ...{ asset: hash(letter), name: letter, mime: '', bytes: 1, length: LENGTH },
});
const filled = (value: (i: number) => number, length = LENGTH) =>
  Float32Array.from({ length }, (_, i) => value(i));

const samplesOf = (left: Float32Array, right?: Float32Array): Samples => ({
  length: left.length,
  channels: right ? 2 : 1,
  read: (channel, from, out) =>
    out.set((channel === 0 ? left : right!).subarray(from, from + out.length)),
});

const noise = filled((i) => Math.sin(i * 0.37) * 0.8);
const sounds = new Map<string, Samples>([
  [hash('a'), samplesOf(noise)],
  [hash('b'), samplesOf(filled(() => 0.25))],
  [
    hash('c'),
    samplesOf(
      filled(() => 0.1),
      filled(() => -0.1),
    ),
  ],
]);

function clip(id: string, letter: string, fields: Partial<Clip> = {}): Clip {
  const place = { track: FIRST, at: 0, from: 0, length: LENGTH };
  return { id, sound: sound(letter), ...place, level: 0, fadeIn: 0, fadeOut: 0, ...fields };
}

function arrangementOf(clips: Clip[], tracks = [FIRST]): Arrangement {
  const base = untouched(sound('a')).tracks[0]!;
  return { tracks: tracks.map((id, order) => ({ ...base, id, order })), clips };
}

/** The left channel, or the one that is asked for. */
function mix(arrangement: Arrangement, length = LENGTH, channel = 0): Float32Array {
  const pieces = planOf(arrangement);
  const out = Array.from({ length: channelsOf(pieces, sounds) }, () => new Float32Array(length));
  mixInto(out, 0, pieces, sounds);
  return out[channel]!;
}

function expectSame(a: Float32Array, b: Float32Array, precision = 6): void {
  expect(a.length).toBe(b.length);
  const worst = a.reduce((most, value, i) => Math.max(most, Math.abs(value - b[i]!)), 0);
  expect(worst).toBeLessThan(10 ** -precision);
}

describe('the mix', () => {
  it('is the original while nothing was changed', () => {
    expectSame(mix(arrangementOf([clip('x', 'a')])), noise, 9);
  });

  it('is still the original after cuts, wherever they are', () => {
    let arrangement = arrangementOf([clip('x', 'a')]);
    for (const at of [3000, 3500, 4200, 9500]) {
      const { clips } = edit.split(arrangement, new Set(), at);
      const all = new Map(arrangement.clips.map((one) => [one.id, one]));
      for (const [id, one] of clips!) all.set(id, one!);
      arrangement = { ...arrangement, clips: [...all.values()].sort((a, b) => a.at - b.at) };
    }
    expect(arrangement.clips).toHaveLength(5);
    expectSame(mix(arrangement), noise);
  });

  it('puts every sample where it belongs', () => {
    const moved = clip('x', 'a', { at: 1234, from: 1000, length: 5000 });
    const out = mix(arrangementOf([moved]));
    expect(out[1233]).toBe(0);
    expect(out[4000]).toBeCloseTo(noise[4000 - 1234 + 1000]!, 6);
    expect(out[1234 + 5000]).toBe(0);
  });

  it('has no jump where a clip was cut', () => {
    const out = mix(arrangementOf([clip('x', 'b', { at: 1000, from: 1000, length: 5000 })]));
    const steepest = out.reduce((most, v, i) => Math.max(most, Math.abs(v - (out[i - 1] ?? 0))), 0);
    expect(steepest).toBeLessThan(0.25 / EDGE + 1e-6);
    expect(out[1000 + EDGE]).toBeCloseTo(0.25, 6);
  });

  it('adds up tracks, with their levels', () => {
    const arrangement = arrangementOf(
      [clip('x', 'b', { level: -6 }), clip('y', 'b', { track: 'other' })],
      [FIRST, 'other'],
    );
    arrangement.tracks[1]!.level = 6;
    const [half, twice] = [10 ** (-6 / 20), 10 ** (6 / 20)];
    expect(mix(arrangement)[5000]).toBeCloseTo(0.25 * (half + twice), 6);
  });

  it('leaves out what is muted, and all others when a track plays solo', () => {
    const arrangement = arrangementOf(
      [clip('x', 'b'), clip('y', 'c', { track: 'other' })],
      [FIRST, 'other'],
    );
    const [first, other] = arrangement.tracks;
    first!.mute = true;
    expect(mix(arrangement, LENGTH, 1)[5000]).toBeCloseTo(-0.1, 6);
    first!.mute = false;
    first!.solo = true;
    expect(mix(arrangement)[5000]).toBeCloseTo(0.25, 6);
    other!.solo = true;
    expect(mix(arrangement)[5000]).toBeCloseTo(0.35, 6);
  });

  it('plays one sound in the middle and the other one on both sides', () => {
    const arrangement = arrangementOf(
      [clip('x', 'b'), clip('y', 'c', { track: 'o' })],
      [FIRST, 'o'],
    );
    expect(mix(arrangement, LENGTH, 0)[5000]).toBeCloseTo(0.35, 6);
    expect(mix(arrangement, LENGTH, 1)[5000]).toBeCloseTo(0.15, 6);
  });

  it('fades in straight lines', () => {
    const out = mix(arrangementOf([clip('x', 'b', { fadeIn: 4000, fadeOut: 2000 })]));
    expect(out[0]).toBe(0);
    expect(out[1000]).toBeCloseTo(0.0625, 6);
    expect(out[5000]).toBeCloseTo(0.25, 6);
    expect(out[9000]).toBeCloseTo(0.125, 6);
  });

  it('lets the clip that starts later cover the other one, which goes on after it', () => {
    const top = clip('y', 'c', { at: 4000, length: 2000 });
    const out = mix(arrangementOf([clip('x', 'b'), top]));
    expect(out[3000]).toBeCloseTo(0.25, 6);
    expect(out[5000]).toBeCloseTo(0.1, 6);
    expect(out[7000]).toBeCloseTo(0.25, 6);
  });

  it('comes out the same in one piece and in several', async () => {
    const clips = [clip('x', 'a', { at: 90_000 }), clip('y', 'c', { at: 95_000, track: 'o' })];
    const arrangement = arrangementOf(clips, [FIRST, 'o']);
    const whole = mix(arrangement, 105_000);
    const joined = new Float32Array(105_000);
    for await (const { at, data } of mixdown(planOf(arrangement), sounds, 105_000, 2)) {
      joined.set(data[0]!, at);
    }
    expectSame(joined, whole, 9);
  });

  it('knows its loudest moment', async () => {
    const both = arrangementOf(
      [clip('x', 'b'), clip('y', 'b', { at: 5000, track: 'o' })],
      [FIRST, 'o'],
    );
    const peak = (await peakOf(planOf(both), sounds, 15_000))!;
    expect(peak.level).toBeCloseTo(0.5, 6);
    expect(peak.at).toBe(5000);
    expect(await peakOf(planOf(both), sounds, 15_000, () => false)).toBeNull();
  });
});

describe('the plan', () => {
  it('has a curve that goes from the first to the last sample', () => {
    const faded = clip('x', 'b', { from: 2000, length: 6000, fadeIn: 1000 });
    const [piece] = planOf(arrangementOf([faded, clip('y', 'b', { at: 5000, length: 9 })]));
    expect(piece!.curve[0]![0]).toBe(0);
    expect(piece!.curve.at(-1)![0]).toBe(piece!.length);
    const times = piece!.curve.map(([t]) => t);
    expect(times).toEqual([...new Set(times)].sort((a, b) => a - b));
    expect(levelAt(piece!, 500)).toBeCloseTo(0.5, 6);
  });
});

describe('waveforms', () => {
  it('show the extremes and the loudness at every zoom', async () => {
    const wave = filled((i) => (i === 7777 ? 1 : 0.5 * Math.sin(i / 5)), RATE);
    const peaks = await peaksOf(samplesOf(wave));
    for (const step of [16, 100, 700, 5000]) {
      const shown = columns(peaks, 0, step, Math.ceil(RATE / step));
      const highest = shown.findIndex(({ high }) => high === 1);
      expect(Math.abs(highest * step - 7777)).toBeLessThan(step + 128);
      expect(shown[0]!.low).toBeGreaterThanOrEqual(-0.5);
    }
    const { body } = columns(peaks, 20_000, 5000, 1)[0]!;
    expect(body).toBeCloseTo(0.5 / Math.SQRT2, 2);
    expect(columns(peaks, RATE, 10, 1)).toEqual([{ low: 0, high: 0, body: 0 }]);
  });
});
