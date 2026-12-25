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
  const { channels } = samples;
  const length = channels[0]!.length;
  const finest = new Float32Array(Math.ceil(length / SIZES[0]) * PARTS);
  let rested = performance.now();
  for (let i = 0; i * SIZES[0] < length; i += 1) {
    const [low, high, power] = measure(samples, i * SIZES[0], (i + 1) * SIZES[0]);
    finest.set([low, high, power], i * PARTS);
    if (i % 2048 === 0 && performance.now() - rested > 12) {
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

function measure({ channels }: Samples, from: number, to: number): Extent {
  let [low, high, power] = [Infinity, -Infinity, 0];
  const end = Math.min(to, channels[0]!.length);
  for (const channel of channels) {
    for (let i = from; i < end; i += 1) {
      const value = channel[i]!;
      if (value < low) low = value;
      if (value > high) high = value;
      power += value * value;
    }
  }
  return end > from ? [low, high, power / (end - from) / channels.length] : [0, 0, 0];
}

/** What to draw in one column: from the lowest to the highest value, and the average. */
export interface Column {
  low: number;
  high: number;
  body: number;
}

/** Columns of `step` samples each, starting anywhere in the sound. */
export function columns(peaks: Peaks, from: number, step: number, count: number): Column[] {
  const level = peaks.levels.findLast(({ size }) => size * 2 <= step);
  const length = peaks.samples.channels[0]!.length;
  return Array.from({ length: count }, (_, i) => {
    const [a, b] = [from + i * step, from + (i + 1) * step];
    if (b <= 0 || a >= length) return { low: 0, high: 0, body: 0 };
    const [low, high, power] = level
      ? gather(
          level.data,
          Math.max(0, Math.floor(a / level.size)),
          Math.max(1, Math.ceil(b / level.size)),
        )
      : measure(peaks.samples, Math.max(0, Math.floor(a)), Math.max(1, Math.ceil(b)));
    return { low, high, body: Math.sqrt(power) };
  });
}
