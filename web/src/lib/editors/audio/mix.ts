/**
 * Adds up what is heard into the samples of the finished sound.
 *
 * This is done here and not by an `OfflineAudioContext`, which would need the
 * whole result in memory at once. So a long mix goes to the encoder in pieces,
 * and the sums can be tested without a browser.
 */
import type { Piece } from './plan';

/**
 * A decoded sound at 48 kHz. It is read in parts and never handed out as a whole:
 * Firefox empties the arrays of an `AudioBuffer` as soon as it is played.
 */
export interface Samples {
  length: number;
  channels: 1 | 2;
  /** Fills `out` with the samples from `from` on. */
  read(channel: number, from: number, out: Float32Array<ArrayBuffer>): void;
}

export type Sounds = ReadonlyMap<string, Samples>;

/** One channel is enough when none of the sounds has more. */
export function channelsOf(pieces: readonly Piece[], sounds: Sounds): 1 | 2 {
  return pieces.some(({ asset }) => sounds.get(asset)?.channels === 2) ? 2 : 1;
}

/** Adds what is heard from `start` on to `out`, which begins silent. */
export function mixInto(
  out: readonly Float32Array[],
  start: number,
  pieces: readonly Piece[],
  sounds: Sounds,
): void {
  const end = start + out[0]!.length;
  for (const piece of pieces) {
    const from = Math.max(start, piece.at);
    const until = Math.min(end, piece.at + piece.length);
    if (from >= until) continue;
    const sound = sounds.get(piece.asset);
    if (!sound) throw new Error('A sound of this mix is not here');
    const source = new Float32Array(until - from);
    out.forEach((channel, index) => {
      if (index < sound.channels) sound.read(index, piece.from + from - piece.at, source);
      add(channel.subarray(from - start, until - start), piece, from - piece.at, source);
    });
  }
}

/** Both `out` and `source` begin at sample `start` of the piece. */
function add(out: Float32Array, { curve }: Piece, start: number, source: Float32Array): void {
  for (let i = 1; i < curve.length; i += 1) {
    const [[a, first], [b, last]] = [curve[i - 1]!, curve[i]!];
    const slope = (last - first) / (b - a);
    const until = Math.min(b, start + out.length);
    for (let t = Math.max(a, start); t < until; t += 1) {
      out[t - start]! += source[t - start]! * (first + slope * (t - a));
    }
  }
}

/** Two seconds at a time keeps the page usable. */
const CHUNK = 96_000;

/** The mix from beginning to end, in pieces that are only valid until the next one. */
export async function* mixdown(
  pieces: readonly Piece[],
  sounds: Sounds,
  length: number,
  channels: number,
): AsyncGenerator<{ at: number; data: Float32Array<ArrayBuffer>[] }> {
  let rested = performance.now();
  for (let at = 0; at < length; at += CHUNK) {
    const size = Math.min(CHUNK, length - at);
    const data = Array.from({ length: channels }, () => new Float32Array(size));
    mixInto(data, at, pieces, sounds);
    yield { at, data };
    if (performance.now() - rested > 12) {
      await new Promise((resolve) => setTimeout(resolve));
      rested = performance.now();
    }
  }
}

export interface Peak {
  /** 1 is the loudest that a file can hold. */
  level: number;
  /** When it is reached first. */
  at: number;
}

/** The loudest moment of a mix. Null when `isWanted` says that nobody waits for it any more. */
export async function peakOf(
  pieces: readonly Piece[],
  sounds: Sounds,
  length: number,
  isWanted: () => boolean = () => true,
): Promise<Peak | null> {
  const peak: Peak = { level: 0, at: 0 };
  for await (const { at, data } of mixdown(pieces, sounds, length, channelsOf(pieces, sounds))) {
    if (!isWanted()) return null;
    for (const channel of data) {
      for (let i = 0; i < channel.length; i += 1) {
        const level = Math.abs(channel[i]!);
        if (level > peak.level) {
          peak.level = level;
          peak.at = at + i;
        }
      }
    }
  }
  return peak;
}
