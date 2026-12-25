/**
 * Works out what is heard of an arrangement, and how loud, piece by piece.
 * Playing it and saving it both follow this, so they sound the same.
 *
 * On one track only one clip is heard at a time: the one that starts later lies
 * on top, like a strip of paper on another, and what is under it is heard again
 * where it ends. Clips on different tracks play together.
 *
 * Where a clip was cut, its sound would jump from one value to another, which
 * is heard as a click. So each cut has a fade of 5 ms. If another clip follows
 * directly, the first one goes on under it meanwhile. The two add up to exactly
 * the original when a sound was only split.
 */
import { heardTracks, RATE, SILENT, type Arrangement, type Clip, type Place } from './arrangement';

/** The length of the fade at a cut. */
export const EDGE = RATE / 200;

export interface Piece extends Place {
  clip: string;
  asset: string;
  /**
   * How loud it is at which sample of the piece, in straight lines. The first
   * point is at 0 and the last at the end.
   */
  curve: [at: number, level: number][];
}

/** From dB to a factor. */
export function gainOf(level: number): number {
  return level <= SILENT ? 0 : 10 ** (level / 20);
}

export function planOf({ tracks, clips }: Arrangement): Piece[] {
  return heardTracks(tracks).flatMap(({ id, level }) => {
    const parts = visibleParts(clips.filter((clip) => clip.track === id));
    const starts = new Set(parts.map(({ clip, start }) => clip.at + start));
    return parts.map((part) =>
      pieceOf(part, starts.has(part.clip.at + part.end), gainOf(level + part.clip.level)),
    );
  });
}

/** The part of a clip that no other covers, in samples from its beginning. */
export interface Part {
  clip: Clip;
  start: number;
  end: number;
}

/** For the clips of one track, by when they start. */
export function visibleParts(clips: readonly Clip[]): Part[] {
  let parts: Part[] = [];
  for (const top of clips) {
    const [from, to] = [top.at, top.at + top.length];
    parts = parts.flatMap((part) => {
      const { clip, start, end } = part;
      if (clip.at + end <= from || clip.at + start >= to) return [part];
      const left = { clip, start, end: from - clip.at };
      const right = { clip, start: to - clip.at, end };
      return [left, right].filter((rest) => rest.end > rest.start);
    });
    parts.push({ clip: top, start: 0, end: top.length });
  }
  return parts.sort((a, b) => a.clip.at + a.start - (b.clip.at + b.start));
}

function pieceOf({ clip, start, end }: Part, isFollowed: boolean, gain: number): Piece {
  const { sound, track, at, from, length, fadeIn, fadeOut } = clip;
  /** What the person set. It stays at its last value beyond the end. */
  const chosen = (t: number) => {
    if (t < fadeIn) return t / fadeIn;
    return fadeOut > 0 && t > length - fadeOut ? Math.max(0, (length - t) / fadeOut) : 1;
  };
  // A sound that begins or ends here by itself was not cut.
  const left = sound.length - from - end;
  const edge = Math.min(EDGE, Math.floor((end - start) / 2));
  const head = from + start > 0 ? edge : 0;
  const tail = left === 0 ? 0 : isFollowed ? Math.min(EDGE, left) : edge;
  const until = isFollowed ? end + tail : end;
  const cut = (t: number) => {
    if (t < start + head) return (t - start) / head;
    return tail > 0 && t > until - tail ? (until - t) / tail : 1;
  };
  const corners = [start, start + head, fadeIn, length - fadeOut, length, until - tail, until];
  const times = [...new Set(corners.filter((t) => t >= start && t <= until))].sort((a, b) => a - b);
  const curve: Piece['curve'] = [];
  for (const [i, t] of times.entries()) {
    const before = times[i - 1];
    const crossing = before === undefined ? null : crossingOf(chosen, cut, before, t);
    if (crossing !== null) curve.push([crossing - start, gain * chosen(crossing)]);
    curve.push([t - start, gain * Math.min(chosen(t), cut(t))]);
  }
  const place = { track, at: at + start, from: from + start, length: until - start };
  return { clip: clip.id, asset: sound.asset, ...place, curve };
}

/** The whole sample nearest to where two straight lines cross, if they do so in between. */
function crossingOf(
  f: (t: number) => number,
  g: (t: number) => number,
  a: number,
  b: number,
): number | null {
  const [first, last] = [f(a) - g(a), f(b) - g(b)];
  if (first * last >= 0) return null;
  const t = Math.round(a + ((b - a) * first) / (first - last));
  return t > a && t < b ? t : null;
}

/** How loud a piece is at one of its samples. */
export function levelAt({ curve }: Piece, t: number): number {
  const next = curve.findIndex(([at]) => at > t);
  if (next < 0) return curve.at(-1)![1];
  if (next === 0) return curve[0]![1];
  const [[a, from], [b, to]] = [curve[next - 1]!, curve[next]!];
  return from + ((to - from) * (t - a)) / (b - a);
}
