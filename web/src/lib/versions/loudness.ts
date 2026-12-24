/**
 * How loud a recording is to the ear, in LUFS, by ITU-R BS.1770-4. This is what
 * streaming services and EBU R 128 use, so that two mixes can be played equally
 * loud. The louder of two mixes nearly always seems the better one.
 */

/** The filter below is specified for this rate only. */
export const LOUDNESS_RATE = 48_000;
/** Blocks of 400 ms, each starting 100 ms after the one before. */
const STEP = LOUDNESS_RATE / 10;
const STEPS_PER_BLOCK = 4;
const SILENCE = -70;
const RELATIVE_GATE = -10;

/** The two stages of the K-weighting: the effect of the head, and less bass. */
const SHELF = [
  1.53512485958697, -2.69169618940638, 1.19839281085285, -1.69065929318241, 0.73248077421585,
] as const;
const HIGH_PASS = [1, -2, 1, -1.99004745483398, 0.99007225036621] as const;

class Biquad {
  #x1 = 0;
  #x2 = 0;
  #y1 = 0;
  #y2 = 0;

  constructor(readonly k: readonly [number, number, number, number, number]) {}

  next(x: number): number {
    const [b0, b1, b2, a1, a2] = this.k;
    const y = b0 * x + b1 * this.#x1 + b2 * this.#x2 - a1 * this.#y1 - a2 * this.#y2;
    this.#x2 = this.#x1;
    this.#x1 = x;
    this.#y2 = this.#y1;
    this.#y1 = y;
    return y;
  }
}

/** How much each channel counts, in the order that browsers decode them. */
function weights(channels: number): number[] {
  // One channel is played on both speakers.
  if (channels === 1) return [2];
  // Left, right, centre, bass, and the two at the back.
  if (channels === 6) return [1, 1, 1, 0, 1.41, 1.41];
  return Array.from({ length: channels }, () => 1);
}

export class LoudnessMeter {
  #filters: [Biquad, Biquad][];
  #weights: number[];
  /** Weighted power in each 100 ms. */
  #steps: number[] = [];
  #sum = 0;
  #count = 0;

  constructor(channels: number) {
    this.#weights = weights(channels);
    this.#filters = this.#weights.map(() => [new Biquad(SHELF), new Biquad(HIGH_PASS)]);
  }

  /** Takes the next piece, as one array per channel. */
  add(piece: Float32Array[]): void {
    const length = piece[0]?.length ?? 0;
    for (let i = 0; i < length; i += 1) {
      for (let channel = 0; channel < piece.length; channel += 1) {
        const [shelf, highPass] = this.#filters[channel]!;
        const value = highPass.next(shelf.next(piece[channel]![i]!));
        this.#sum += this.#weights[channel]! * value * value;
      }
      this.#count += 1;
      if (this.#count === STEP) {
        this.#steps.push(this.#sum / STEP);
        this.#sum = 0;
        this.#count = 0;
      }
    }
  }

  /** Null for silence, and for anything shorter than one block. */
  result(): number | null {
    const blocks: number[] = [];
    for (let i = STEPS_PER_BLOCK; i <= this.#steps.length; i += 1) {
      blocks.push(mean(this.#steps.slice(i - STEPS_PER_BLOCK, i)));
    }
    const audible = blocks.filter((power) => loudness(power) > SILENCE);
    if (audible.length === 0) return null;
    const gate = loudness(mean(audible)) + RELATIVE_GATE;
    return loudness(mean(audible.filter((power) => loudness(power) > gate)));
  }
}

function mean(values: number[]): number {
  return values.reduce((sum, value) => sum + value, 0) / values.length;
}

function loudness(power: number): number {
  return -0.691 + 10 * Math.log10(power);
}

/** Turns the louder ones down to the quietest. Nothing is turned up, which could distort. */
export function matchingGains(levels: (number | null)[]): number[] {
  if (levels.some((level) => level === null)) return levels.map(() => 1);
  const quietest = Math.min(...(levels as number[]));
  return (levels as number[]).map((level) => 10 ** ((quietest - level) / 20));
}
