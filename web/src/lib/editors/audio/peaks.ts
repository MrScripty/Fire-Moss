/** What a sound looks like, at several degrees of detail. */
import type { Samples } from './mix';

/** Samples per entry in each degree of detail. */
const SIZES = [128, 1024, 8192] as const;
/** Lowest value, highest value, and power, for each entry. */
const PARTS = 3;

export interface Peaks {
  levels: { size: number; data: Float32Array }[];
  samples: Samples;
}

export async function peaksOf(samples: Samples): Promise<Peaks> {
  const { length } = samples;
  const finest = new Float32Array(Math.ceil(length / SIZES[0]) * PARTS);
  const block = SIZES[0] * 2048;
  let rested = performance.now();
  for (let from = 0; from < length; from += block) {
    const parts = readAll(samples, from, Math.min(length, from + block));
    const size = parts[0]!.length;
    for (let i = 0; i < size; i += SIZES[0]) {
      const extent = measure(parts, i, Math.min(size, i + SIZES[0]));
      finest.set(extent, ((from + i) / SIZES[0]) * PARTS);
    }
    if (performance.now() - rested > 12) {
      await new Promise((resolve) => setTimeout(resolve));
      rested = performance.now();
    }
  }
  const levels: Peaks['levels'] = [{ size: SIZES[0], data: finest }];
  for (const size of SIZES.slice(1)) {
    const { size: before, data } = levels.at(-1)!;
    levels.push({ size, data: condense(data, size / before) });
  }
  return { levels, samples };
}

function condense(data: Float32Array, by: number): Float32Array {
  const count = Math.ceil(data.length / PARTS / by);
  const out = new Float32Array(count * PARTS);
  for (let i = 0; i < count; i += 1) out.set(gather(data, i * by, (i + 1) * by), i * PARTS);
  return out;
}

type Extent = [low: number, high: number, power: number];

function gather(data: Float32Array, from: number, to: number): Extent {
  let [low, high, power] = [Infinity, -Infinity, 0];
  const end = Math.min(to, data.length / PARTS);
  for (let i = from; i < end; i += 1) {
    low = Math.min(low, data[i * PARTS]!);
    high = Math.max(high, data[i * PARTS + 1]!);
    power += data[i * PARTS + 2]!;
  }
  return end > from ? [low, high, power / (end - from)] : [0, 0, 0];
}

function readAll(samples: Samples, from: number, to: number): Float32Array[] {
  return Array.from({ length: samples.channels }, (_, channel) => {
    const part = new Float32Array(to - from);
    samples.read(channel, from, part);
    return part;
  });
}

function measure(channels: readonly Float32Array[], from: number, to: number): Extent {
  let [low, high, power] = [Infinity, -Infinity, 0];
  for (const channel of channels) {
    for (let i = from; i < to; i += 1) {
      const value = channel[i]!;
      if (value < low) low = value;
      if (value > high) high = value;
      power += value * value;
    }
  }
  return to > from ? [low, high, power / (to - from) / channels.length] : [0, 0, 0];
}

/** What to draw in one column: from the lowest to the highest value, and the average. */
export interface Column {
  low: number;
  high: number;
  body: number;
}

/** Columns of `step` samples each, starting anywhere in the sound. */
export function columns(peaks: Peaks, from: number, step: number, count: number): Column[] {
  const { samples, levels } = peaks;
  const { length } = samples;
  const level = levels.findLast(({ size }) => size * 2 <= step);
  // So close up, the samples themselves are needed, but only few of them.
  const first = Math.min(length, Math.max(0, Math.floor(from)));
  const last = Math.min(length, Math.max(first, Math.ceil(from + count * step)));
  const near = level ? [] : readAll(samples, first, last);
  return Array.from({ length: count }, (_, i) => {
    const [a, b] = [from + i * step, from + (i + 1) * step];
    if (b <= 0 || a >= length) return { low: 0, high: 0, body: 0 };
    const [low, high, power] = level
      ? gather(
          level.data,
          Math.max(0, Math.floor(a / level.size)),
          Math.max(1, Math.ceil(b / level.size)),
        )
      : measure(near, Math.max(first, Math.floor(a)) - first, Math.min(last, Math.ceil(b)) - first);
    return { low, high, body: Math.sqrt(power) };
  });
}
