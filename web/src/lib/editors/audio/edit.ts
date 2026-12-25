/** What can be done to an arrangement. Everything here only says what would change. */
import {
  byStart,
  endOf,
  MAX_CLIPS,
  MAX_LENGTH,
  MAX_LEVEL,
  MAX_TRACK_NAME,
  MAX_TRACKS,
  MIN_LENGTH,
  SILENT,
  stem,
  type Arrangement,
  type Change,
  type Clip,
  type Sound,
  type Track,
} from './arrangement';

const NOTHING: Change = {};

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

const change = (clips: Iterable<Clip>): Change => ({
  clips: new Map([...clips].map((clip) => [clip.id, clip])),
});

export function isEmpty({ clips, tracks }: Change): boolean {
  return (clips?.size ?? 0) + (tracks?.size ?? 0) === 0;
}

function chosen({ clips }: Arrangement, ids: ReadonlySet<string>): Clip[] {
  return clips.filter(({ id }) => ids.has(id));
}

/** Throws in the words that people get to see. */
function checkRoom({ clips }: Arrangement, more: number): void {
  if (clips.length + more > MAX_CLIPS) {
    throw new Error(`There can be up to ${MAX_CLIPS} clips in one arrangement`);
  }
}

/** Keeps the fades within a clip that became shorter. */
function fit(clip: Clip): Clip {
  const fadeIn = Math.min(clip.fadeIn, clip.length);
  return { ...clip, fadeIn, fadeOut: Math.min(clip.fadeOut, clip.length - fadeIn) };
}

/** Which clips a cut at this moment would go through: the chosen ones, or else all of them. */
export function cutBy(arrangement: Arrangement, ids: ReadonlySet<string>, at: number): Clip[] {
  const under = arrangement.clips.filter(
    (clip) => clip.at + MIN_LENGTH <= at && at <= clip.at + clip.length - MIN_LENGTH,
  );
  const wanted = under.filter(({ id }) => ids.has(id));
  return wanted.length > 0 ? wanted : under;
}

/** Cuts clips in two. Nothing sounds different until one of the halves is changed. */
export function split(
  arrangement: Arrangement,
  ids: ReadonlySet<string>,
  at: number,
): Change & { right: string[] } {
  const cut = cutBy(arrangement, ids, at);
  checkRoom(arrangement, cut.length);
  const halves = cut.map((clip) => {
    const length = at - clip.at;
    const right = { ...clip, id: crypto.randomUUID(), at, from: clip.from + length };
    return [
      fit({ ...clip, length, fadeOut: 0 }),
      fit({ ...right, length: clip.length - length, fadeIn: 0 }),
    ] as const;
  });
  return { ...change(halves.flat()), right: halves.map(([, { id }]) => id) };
}

/** Moves clips together, in time and by a number of tracks, as far as there is room. */
export function move(
  { tracks }: Arrangement,
  clips: readonly Clip[],
  by: number,
  down: number,
): Change {
  if (clips.length === 0) return NOTHING;
  const rows = clips.map(({ track }) => tracks.findIndex(({ id }) => id === track));
  const shift = clamp(by, -Math.min(...clips.map(({ at }) => at)), MAX_LENGTH - endOf(clips));
  const rowsDown = clamp(down, -Math.min(...rows), tracks.length - 1 - Math.max(...rows));
  return change(
    clips.map((clip, index) => ({
      ...clip,
      at: clip.at + shift,
      track: tracks[rows[index]! + rowsDown]?.id ?? clip.track,
    })),
  );
}

/** Lets a clip begin at another moment. What is heard at any moment stays the same. */
export function trimStart(clip: Clip, at: number): Clip {
  const end = clip.at + clip.length;
  const earliest = Math.max(0, clip.at - clip.from);
  // Someone's program may have made one that is shorter than can be made here.
  if (end - MIN_LENGTH < earliest) return clip;
  const start = clamp(Math.round(at), earliest, end - MIN_LENGTH);
  return fit({ ...clip, at: start, from: clip.from + start - clip.at, length: end - start });
}

export function trimEnd(clip: Clip, at: number): Clip {
  const longest = Math.min(clip.sound.length - clip.from, MAX_LENGTH - clip.at);
  const length = clamp(Math.round(at) - clip.at, Math.min(MIN_LENGTH, longest), longest);
  return fit({ ...clip, length });
}

export function trim(clips: readonly Clip[], edge: 'start' | 'end', at: number): Change {
  return change(clips.map((clip) => (edge === 'start' ? trimStart(clip, at) : trimEnd(clip, at))));
}

/** A fade takes at most what the other one leaves. */
export function setFades(
  clips: readonly Clip[],
  { fadeIn, fadeOut }: { fadeIn?: number; fadeOut?: number },
): Change {
  return change(
    clips.map((clip) => ({
      ...clip,
      ...(fadeIn !== undefined && {
        fadeIn: clamp(Math.round(fadeIn), 0, clip.length - clip.fadeOut),
      }),
      ...(fadeOut !== undefined && {
        fadeOut: clamp(Math.round(fadeOut), 0, clip.length - clip.fadeIn),
      }),
    })),
  );
}

export function setLevel(clips: readonly Clip[], level: number): Change {
  return change(clips.map((clip) => ({ ...clip, level: clamp(level, SILENT, MAX_LEVEL) })));
}

/** With `close`, what comes later on the same track moves up into the gap. */
export function remove(arrangement: Arrangement, ids: ReadonlySet<string>, close = false): Change {
  const gone = chosen(arrangement, ids);
  const clips = new Map<string, Clip | null>(gone.map(({ id }) => [id, null]));
  if (close) {
    for (const clip of arrangement.clips) {
      if (ids.has(clip.id)) continue;
      const before = gone.filter(
        ({ track, at, length }) => track === clip.track && at + length <= clip.at,
      );
      const gap = lengthOf(before);
      if (gap > 0) clips.set(clip.id, { ...clip, at: clip.at - gap });
    }
  }
  return { clips };
}

/** How much time clips take up, without counting anything twice. */
function lengthOf(clips: readonly Clip[]): number {
  let [total, reached] = [0, 0];
  for (const { at, length } of clips) {
    total += Math.max(0, at + length - Math.max(at, reached));
    reached = Math.max(reached, at + length);
  }
  return total;
}

/** Copies clips to the first place behind them where nothing is covered. */
export function duplicate(
  arrangement: Arrangement,
  ids: ReadonlySet<string>,
): Change & { ids: string[] } {
  const originals = chosen(arrangement, ids);
  if (originals.length === 0) return { ids: [] };
  const start = Math.min(...originals.map(({ at }) => at));
  let shift = endOf(originals) - start;
  for (;;) {
    const blocked = originals.flatMap((clip) =>
      arrangement.clips
        .filter(
          ({ track, at, length }) =>
            track === clip.track &&
            at < clip.at + shift + clip.length &&
            clip.at + shift < at + length,
        )
        .map(({ at, length }) => at + length - clip.at),
    );
    if (blocked.length === 0) break;
    shift = Math.max(...blocked);
  }
  return place(arrangement, originals, shift);
}

/** Puts copied clips so that the first one starts at `at`, on their tracks if those are left. */
export function paste(
  arrangement: Arrangement,
  clips: readonly Clip[],
  at: number,
  track: string | null,
): Change & { ids: string[] } {
  if (clips.length === 0) return { ids: [] };
  const known = new Set(arrangement.tracks.map(({ id }) => id));
  const other = track && known.has(track) ? track : arrangement.tracks[0]?.id;
  const oneTrack = new Set(clips.map((clip) => clip.track)).size === 1;
  const added = other ? null : newTrack(arrangement, stem(clips[0]!.sound.name));
  const placed = clips.map((clip) => {
    const own = known.has(clip.track) && !(oneTrack && track);
    return { ...clip, track: own ? clip.track : (other ?? added!.id) };
  });
  const result = place(arrangement, placed, at - Math.min(...clips.map((clip) => clip.at)));
  return added ? { ...result, tracks: new Map([[added.id, added]]) } : result;
}

function place(arrangement: Arrangement, clips: readonly Clip[], shift: number) {
  checkRoom(arrangement, clips.length);
  const copies = clips
    .map((clip) => ({ ...clip, id: crypto.randomUUID(), at: clip.at + shift }))
    .filter((clip) => clip.at + clip.length <= MAX_LENGTH);
  return { ...change(copies), ids: copies.map(({ id }) => id) };
}

// Tracks

export function newTrack({ tracks }: Arrangement, name: string): Track {
  if (tracks.length >= MAX_TRACKS) {
    throw new Error(`There can be up to ${MAX_TRACKS} tracks in one arrangement`);
  }
  const order = Math.max(-1, ...tracks.map((track) => track.order)) + 1;
  const level = { level: 0, mute: false, solo: false };
  return { id: crypto.randomUUID(), name: name.slice(0, MAX_TRACK_NAME), ...level, order };
}

/** Adds a sound as a clip, on a track of its own unless one is named. */
export function addSound(
  arrangement: Arrangement,
  sound: Sound,
  at: number,
  track: string | null,
): Change & { ids: string[] } {
  checkRoom(arrangement, 1);
  const known = arrangement.tracks.find(({ id }) => id === track);
  const added = known ? null : newTrack(arrangement, stem(sound.name));
  const clip: Clip = {
    ...{ id: crypto.randomUUID(), sound, track: (known ?? added!).id },
    ...{ at: clamp(at, 0, MAX_LENGTH - sound.length), from: 0, length: sound.length },
    ...{ level: 0, fadeIn: 0, fadeOut: 0 },
  };
  return {
    ...change([clip]),
    ...(added && { tracks: new Map([[added.id, added]]) }),
    ids: [clip.id],
  };
}

export function setTrack(track: Track, fields: Partial<Omit<Track, 'id'>>): Change {
  return { tracks: new Map([[track.id, { ...track, ...fields }]]) };
}

/** Moves clips that are dragged below the last track to a new one there. */
export function moveToNewTrack(
  arrangement: Arrangement,
  clips: readonly Clip[],
  by: number,
): Change {
  const first = clips.toSorted(byStart)[0];
  if (!first) return NOTHING;
  const track = newTrack(arrangement, stem(first.sound.name));
  const { clips: moved } = move(arrangement, clips, by, 0);
  return {
    tracks: new Map([[track.id, track]]),
    clips: new Map([...moved!].map(([id, clip]) => [id, clip && { ...clip, track: track.id }])),
  };
}

/** Deletes a track with what is on it. */
export function removeTrack({ clips }: Arrangement, id: string): Change {
  return {
    tracks: new Map([[id, null]]),
    clips: new Map(clips.filter(({ track }) => track === id).map((clip) => [clip.id, null])),
  };
}

/** Swaps a track with the one above or below it. */
export function shiftTrack({ tracks }: Arrangement, id: string, by: 1 | -1): Change {
  const from = tracks.findIndex((track) => track.id === id);
  const to = from + by;
  if (from < 0 || !tracks[to]) return NOTHING;
  const order = [...tracks];
  [order[from], order[to]] = [order[to]!, order[from]!];
  // Tracks that were added at the same moment can have the same number.
  const renumbered = order
    .map((track, index) => ({ ...track, order: index }))
    .filter((track) => tracks.find((one) => one.id === track.id)!.order !== track.order);
  return { tracks: new Map(renumbered.map((track) => [track.id, track])) };
}

/** Turns everything down by the same amount. */
export function turnDown({ tracks }: Arrangement, by: number): Change {
  return {
    tracks: new Map(
      tracks.map((track) => [track.id, { ...track, level: Math.max(SILENT, track.level - by) }]),
    ),
  };
}
