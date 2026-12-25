/**
 * Adds up what is heard into the samples of the finished sound.
 *
 * This is done here and not by an `OfflineAudioContext`, which would need the
 * whole result in memory at once. So a long mix goes to the encoder in pieces,
 * and the sums can be tested without a browser.
 */
import type { Piece } from './plan';

/** A decoded sound at 48 kHz, one array per channel, with one or two of them. */
export interface Samples {
  channels: readonly Float32Array[];
}

export type Sounds = ReadonlyMap<string, Samples>;

/** One channel is enough when none of the sounds has more. */
export function channelsOf(pieces: readonly Piece[], sounds: Sounds): 1 | 2 {
  return pieces.some(({ asset }) => (sounds.get(asset)?.channels.length ?? 1) > 1) ? 2 : 1;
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
    if (piece.at >= end || piece.at + piece.length <= start) continue;
    const sound = sounds.get(piece.asset);
    if (!sound) throw new Error('A sound of this mix is not here');
    out.forEach((channel, index) => {
      add(channel, start, piece, sound.channels[index] ?? sound.channels[0]!);
    });
  }
}

function add(out: Float32Array, start: number, piece: Piece, source: Float32Array): void {
  const { at, from, curve } = piece;
  for (let i = 1; i < curve.length; i += 1) {
    const [[a, first], [b, last]] = [curve[i - 1]!, curve[i]!];
    const slope = (last - first) / (b - a);
    const until = Math.min(b, start + out.length - at, source.length - from);
    for (let t = Math.max(a, start - at); t < until; t += 1) {
      out[at + t - start]! += source[from + t]! * (first + slope * (t - a));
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
