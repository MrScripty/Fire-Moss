import { describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import { Board } from '../src/lib/board/board';
import type { FileLike, NewItem } from '../src/lib/board/items';
import { BoardHistory } from '../src/lib/board/undo';
import { BoardView } from '../src/lib/board/view';
import {
  decodeArrangement,
  FIRST,
  isReplaced,
  noteBase,
  noteSaved,
  RATE,
  saveState,
  startOver,
  untouched,
  writeChange,
  type Arrangement,
  type Change,
  type Clip,
  type Sound,
} from '../src/lib/editors/audio/arrangement';
import * as edit from '../src/lib/editors/audio/edit';
import { rulerParts, rulerStep, snap } from '../src/lib/editors/audio/snap';
import { clock, decibels, spoken } from '../src/lib/editors/audio/words';
import { bringBack } from '../src/lib/history/restore';
import { capture, pack, unpack } from '../src/lib/history/pack';

const S = RATE;
const hash = (letter: string) => letter.repeat(64);
const sound = (letter: string, seconds = 10): Sound => ({
  ...{ asset: hash(letter), name: `${letter}.wav`, mime: 'audio/wav', bytes: 10 },
  length: seconds * S,
});
const item = (letter: string): NewItem => ({
  ...{ type: 'audio', asset: hash(letter), name: `${letter}.wav`, mime: 'audio/wav', bytes: 10 },
  ...{ playback: { playing: false, position: 0, at: 0 }, x: 0, y: 0, w: 340, h: 92 },
});

/** What a change makes of an arrangement, by way of the document. */
function apply(entry: Y.Map<unknown>, change: Change, base = sound('a')): Arrangement {
  noteBase(entry, base);
  writeChange(entry, change);
  return decodeArrangement(entry)!;
}

function boardWith(letter = 'a') {
  const board = new Board();
  const id = board.add(item(letter));
  return { board, id, entry: board.entryOf(id)! };
}

function copyOf(board: Board): Board {
  const copy = new Board();
  Y.applyUpdate(copy.doc, Y.encodeStateAsUpdate(board.doc));
  return copy;
}

function meet(a: Board, b: Board): void {
  Y.applyUpdate(b.doc, Y.encodeStateAsUpdate(a.doc));
  Y.applyUpdate(a.doc, Y.encodeStateAsUpdate(b.doc));
}

const places = ({ clips }: Arrangement) =>
  clips.map(({ at, from, length }) => [at / S, from / S, length / S]);
const ids = ({ clips }: Arrangement) => new Set(clips.map(({ id }) => id));
const start = untouched(sound('a'));

describe('clips', () => {
  it('are cut in two halves that meet exactly', () => {
    const { entry } = boardWith();
    const { right, ...change } = edit.split(start, new Set(), 4 * S);
    const after = apply(entry, change);
    expect(places(after)).toEqual([
      [0, 0, 4],
      [4, 4, 6],
    ]);
    expect(right).toEqual([after.clips[1]!.id]);
  });

  it('keep a fade on the half where it was', () => {
    const { clips } = edit.setFades(start.clips, { fadeIn: 3 * S, fadeOut: 2 * S });
    const faded = { ...start, clips: [clips!.get(FIRST)!] };
    const halves = [...edit.split(faded, new Set(), S).clips!.values()] as Clip[];
    expect(halves.map(({ fadeIn, fadeOut }) => [fadeIn / S, fadeOut / S])).toEqual([
      [1, 0],
      [0, 2],
    ]);
  });

  it('are not cut at their very edge', () => {
    expect(edit.cutBy(start, new Set(), 0)).toEqual([]);
    expect(edit.cutBy(start, new Set(), 10 * S)).toEqual([]);
    expect(edit.cutBy(start, new Set(), 5 * S)).toHaveLength(1);
  });

  it('can be trimmed as far as there is sound', () => {
    const later = { ...start.clips[0]!, at: 5 * S };
    const trimmed = edit.trimStart(later, 7 * S);
    expect(trimmed).toMatchObject({ at: 7 * S, from: 2 * S, length: 8 * S });
    expect(edit.trimStart(trimmed, 0)).toEqual(later);
    expect(edit.trimEnd(trimmed, 100 * S)).toEqual(trimmed);
    expect(edit.trimEnd(trimmed, 0).length).toBe(480);
    const faded = { ...later, fadeIn: 4 * S, fadeOut: 6 * S };
    expect(edit.trimEnd(faded, 10 * S)).toMatchObject({ fadeIn: 4 * S, fadeOut: S });
  });

  it('move together, and stop together at the start', () => {
    const { ids: added, ...more } = edit.addSound(start, sound('b', 2), 3 * S, null);
    const { entry } = boardWith();
    const two = apply(entry, more);
    const both = two.clips;
    const moved = apply(entry, edit.move(two, both.slice(1), -9 * S, 0));
    expect(moved.clips.map(({ at }) => at)).toEqual([0, 0]);
    // The first one is at 0 already, and there is no track above it.
    expect(edit.move(two, both, -S, -1).clips!.get(added[0]!)).toMatchObject({
      at: 3 * S,
      track: both[1]!.track,
    });
    const swapped = edit.move(two, both.slice(0, 1), S, 5);
    expect(swapped.clips!.get(FIRST)).toMatchObject({ at: S, track: both[1]!.track });
  });

  it('can close the gap that they leave on their track', () => {
    const { entry } = boardWith();
    const cut = apply(entry, edit.split(start, new Set(), 4 * S));
    const again = apply(entry, edit.split(cut, new Set(), 6 * S));
    const middle = new Set([again.clips[1]!.id]);
    expect(
      places({ ...again, ...{ clips: apply(entry, edit.remove(again, middle, true)).clips } }),
    ).toEqual([
      [0, 0, 4],
      [4, 6, 4],
    ]);
  });

  it('are duplicated to where nothing is covered', () => {
    const { entry } = boardWith();
    const cut = apply(entry, edit.split(start, new Set(), 4 * S));
    const copy = edit.duplicate(cut, new Set([FIRST]));
    expect(copy.clips!.get(copy.ids[0]!)).toMatchObject({ at: 10 * S, from: 0, length: 4 * S });
  });

  it('are pasted at the playhead, also when their track is gone', () => {
    const lost = { ...start.clips[0]!, track: 'gone', at: 50 * S };
    const pasted = edit.paste(start, [lost], 2 * S, null);
    expect(pasted.clips!.get(pasted.ids[0]!)).toMatchObject({ at: 2 * S, track: FIRST });
    const empty = edit.paste({ tracks: [], clips: [] }, [lost], 0, null);
    expect([...empty.tracks!.keys()]).toEqual([empty.clips!.get(empty.ids[0]!)!.track]);
  });

  it('dropped below the last track get a new one', () => {
    const { entry } = boardWith();
    const after = apply(entry, edit.moveToNewTrack(start, start.clips, 2 * S));
    expect(after.tracks.map(({ name }) => name)).toEqual(['a', 'a']);
    expect(after.clips).toMatchObject([{ at: 2 * S, track: after.tracks[1]!.id }]);
  });
});

describe('tracks', () => {
  it('change their order, and go with what is on them', () => {
    const { entry } = boardWith();
    const { ids: _, ...more } = edit.addSound(start, sound('b'), 0, null);
    const two = apply(entry, more);
    const turned = apply(entry, edit.shiftTrack(two, two.tracks[1]!.id, -1));
    expect(turned.tracks.map(({ name }) => name)).toEqual(['b', 'a']);
    const one = apply(entry, edit.removeTrack(turned, FIRST));
    expect(one.tracks.map(({ name }) => name)).toEqual(['b']);
    expect(one.clips.map((clip) => clip.sound.name)).toEqual(['b.wav']);
  });
});

describe('what is stored', () => {
  it('is nothing until someone changes something', () => {
    const { board, id, entry } = boardWith();
    expect(decodeArrangement(entry)).toBeNull();
    expect(board.arrangementState(id)).toBeNull();
    expect(board.soundsOf(id).size).toBe(0);
  });

  it('is read even when parts of it are damaged', () => {
    const { entry } = boardWith();
    apply(entry, edit.split(start, new Set(), 4 * S));
    const good = Object.fromEntries((entry.get('clip:first') as Y.Map<unknown>).entries());
    const place = good.place as object;
    const bad: [string, unknown][] = [
      ['clip:text', 'nonsense'],
      ['clip:empty', new Y.Map()],
      ['clip:beyond', new Y.Map(Object.entries({ ...good, place: { ...place, from: 9 * S } }))],
      ['clip:half', new Y.Map(Object.entries({ ...good, place: { ...place, at: 0.5 } }))],
      ['clip:before', new Y.Map(Object.entries({ ...good, place: { ...place, at: -1 } }))],
      ['clip:nothing', new Y.Map(Object.entries({ ...good, sound: { asset: 'x' } }))],
      ['track:first', new Y.Map(Object.entries({ name: 7, level: NaN, mute: 'yes', order: {} }))],
    ];
    for (const [key, value] of bad) entry.set(key, value);
    const { tracks, clips } = decodeArrangement(entry)!;
    expect(clips).toHaveLength(2);
    expect(tracks).toEqual([{ id: FIRST, name: '', level: 0, mute: false, solo: false, order: 0 }]);
    (entry.get('clip:first') as Y.Map<unknown>).set('level', 1e9);
    expect(decodeArrangement(entry)!.clips[0]!.level).toBe(0);
    entry.set('arrangement', 'broken');
    expect(decodeArrangement(entry)).toBeNull();
  });

  it('keeps what two people change at once, also when both are the first', () => {
    const { board, id } = boardWith();
    const other = copyOf(board);
    const [mine, theirs] = [board.entryOf(id)!, other.entryOf(id)!];
    const here = apply(mine, edit.split(start, new Set(), 4 * S));
    apply(theirs, edit.setLevel(start.clips, -6));
    apply(theirs, edit.addSound(start, sound('b'), 0, null));
    meet(board, other);
    const [a, b] = [mine, theirs].map((entry) => decodeArrangement(entry)!);
    expect(a).toEqual(b);
    expect(ids(a!).size).toBe(3);
    expect(a!.tracks).toHaveLength(2);

    // Afterwards, different things about one clip can be changed at once.
    const right = here.clips[1]!;
    writeChange(mine, edit.setLevel([right], -3));
    writeChange(theirs, edit.move(b!, [b!.clips.find((clip) => clip.id === right.id)!], S, 0));
    meet(board, other);
    expect(decodeArrangement(mine)!.clips.find((clip) => clip.id === right.id)).toMatchObject({
      ...{ level: -3, at: 5 * S },
    });
  });

  it('brings a track back when someone put a clip on it meanwhile', () => {
    const { board, id } = boardWith();
    const { ids: _, ...more } = edit.addSound(start, sound('b'), 0, null);
    const two = apply(board.entryOf(id)!, more);
    const track = two.tracks[1]!.id;
    const other = copyOf(board);
    writeChange(board.entryOf(id)!, edit.removeTrack(two, track));
    writeChange(other.entryOf(id)!, edit.addSound(two, sound('c'), 0, track));
    meet(board, other);
    const { tracks, clips } = decodeArrangement(other.entryOf(id)!)!;
    expect(tracks.map((one) => one.id)).toEqual([FIRST, track]);
    expect(clips.map((clip) => clip.sound.name).sort()).toEqual(['a.wav', 'c.wav']);
  });

  it('is undone by the one who did it, and only that', () => {
    const { board, id, entry } = boardWith();
    const me = Symbol('me');
    const history = new BoardHistory(entry, new Set([me]));
    noteBase(entry, sound('a'));
    board.doc.transact(() => writeChange(entry, edit.split(start, new Set(), 4 * S)), me);
    const other = copyOf(board);
    const theirs = decodeArrangement(other.entryOf(id)!)!;
    writeChange(other.entryOf(id)!, edit.addSound(theirs, sound('b'), 0, null));
    meet(board, other);
    history.undo();
    expect(places(decodeArrangement(entry)!)).toEqual([
      [0, 0, 10],
      [0, 0, 10],
    ]);
    history.redo();
    expect(decodeArrangement(entry)!.clips).toHaveLength(3);
    // The undo of the board has nothing to do with it.
    board.undo.undo();
    expect(board.get(id)).toBeNull();
    board.undo.redo();
    expect(decodeArrangement(board.entryOf(id)!)!.clips).toHaveLength(3);
  });

  it('can be started over', () => {
    const { entry } = boardWith();
    apply(entry, edit.split(start, new Set(), 4 * S));
    startOver(entry, sound('b', 3));
    expect(decodeArrangement(entry)).toBeNull();
    expect(
      places(apply(entry, edit.split(untouched(sound('b', 3)), new Set(), S), sound('b', 3))),
    ).toEqual([
      [0, 0, 1],
      [1, 1, 2],
    ]);
  });
});

describe('an arranged item', () => {
  function arranged() {
    const { board, id, entry } = boardWith();
    const { ids: _, ...more } = edit.addSound(start, sound('b'), S, null);
    return { board, id, entry, arrangement: apply(entry, more) };
  }

  it('knows whether it plays what was arranged', () => {
    const { board, id, entry, arrangement } = arranged();
    expect(saveState(entry)).toBe('changed');
    board.addVersion(id, { asset: hash('c'), name: 'c.weba', bytes: 5, mime: 'audio/webm' });
    noteSaved(entry, hash('c'), arrangement);
    expect(board.arrangementState(id)).toBe('saved');
    writeChange(entry, edit.setLevel(arrangement.clips, -1));
    expect(saveState(entry)).toBe('changed');
    writeChange(entry, edit.setLevel(arrangement.clips, 0));
    expect(saveState(entry)).toBe('saved');
    // Taking the mix back leaves the arrangement.
    board.undo.undo();
    expect(saveState(entry)).toBe('changed');
    expect(isReplaced(entry)).toBe(false);
  });

  it('goes back to the original when everything is undone after saving', () => {
    const { board, id, entry } = boardWith();
    const me = Symbol('me');
    const history = new BoardHistory(entry, new Set([me]));
    noteBase(entry, sound('a'));
    board.doc.transact(() => writeChange(entry, edit.split(start, new Set(), 4 * S)), me);
    board.addVersion(id, { asset: hash('c'), name: 'c.weba', bytes: 5, mime: 'audio/webm' });
    noteSaved(entry, hash('c'), decodeArrangement(entry)!);
    history.undo();
    expect(decodeArrangement(entry)).toEqual(start);
    expect(saveState(entry)).toBe('changed');
    expect(board.soundsOf(id)).toEqual(new Map([[hash('a'), 'a.wav']]));
  });

  it('notices when someone puts another file in its place', () => {
    const { board, id, entry } = arranged();
    expect(isReplaced(entry)).toBe(false);
    board.addVersion(id, { asset: hash('d'), name: 'd.wav', bytes: 5, mime: 'audio/wav' });
    expect(isReplaced(entry)).toBe(true);
  });

  it('is duplicated with its arrangement, which is then its own', () => {
    const { board, id, arrangement } = arranged();
    const [copy] = board.duplicate([id], 20, 20);
    const entry = board.entryOf(copy!)!;
    expect(decodeArrangement(entry)).toEqual(arrangement);
    writeChange(entry, edit.setLevel(arrangement.clips, -9));
    expect(decodeArrangement(board.entryOf(id)!)).toEqual(arrangement);
  });

  it('is there again when its deletion is undone', () => {
    const { board, id, arrangement } = arranged();
    board.checkpoint();
    board.remove([id]);
    expect(board.soundsOf(id).size).toBe(0);
    board.undo.undo();
    expect(decodeArrangement(board.entryOf(id)!)).toEqual(arrangement);
  });

  it('needs all its sounds in a backup', () => {
    const { board } = arranged();
    const view = new BoardView(board);
    view.update(board.ids());
    expect(view.assets()).toEqual(
      new Map([
        [hash('a'), 'a.wav'],
        [hash('b'), 'b.wav'],
      ]),
    );
  });

  it('comes back from the history as it was', async () => {
    const { board, id, entry, arrangement } = arranged();
    const name = crypto.randomUUID();
    const file = new Blob([await pack(name, capture(board.doc).document)]);
    const past = new Board(await unpack(file, name), true);
    writeChange(entry, edit.remove(arrangement, new Set([arrangement.clips[1]!.id])));
    bringBack({ live: board, past, chosen: null, known: new Set(board.ids()) });
    expect(decodeArrangement(board.entryOf(id)!)).toEqual(arrangement);
  });

  it('can be made anew from an arrangement', () => {
    const { board, arrangement } = arranged();
    const fields = { ...item('e') } as Omit<FileLike, 'id' | 'z'>;
    const id = board.addArranged(fields, arrangement, sound('a'), hash('e'));
    const entry = board.entryOf(id)!;
    expect(decodeArrangement(entry)).toEqual(arrangement);
    expect(saveState(entry)).toBe('saved');
  });
});

describe('snapping', () => {
  it('meets the nearest edge, and lines of the ruler only when they are closer', () => {
    expect(snap([95, 195], [100, 192], 0, 8)).toEqual({ by: -3, to: 192 });
    expect(snap([95], [100], 96, 8)).toEqual({ by: 5, to: 100 });
    expect(snap([95], [], 96, 8)).toEqual({ by: 1, to: 96 });
    expect(snap([90], [], 96, 8)).toEqual({ by: 0, to: null });
  });

  it('has a ruler with numbers that are easy to read', () => {
    expect(rulerStep(1 / 50)).toBe(2);
    expect(rulerStep(1)).toBe(120);
    for (const step of [0.001, 0.02, 0.5, 1, 15, 60, 300, 3600]) {
      expect(rulerParts(step)).toBeGreaterThan(1);
    }
  });
});

describe('words', () => {
  it('tell times and levels', () => {
    expect(clock(62.355 * S)).toBe('1:02.35');
    expect(clock(3600 * S, 0)).toBe('1:00:00');
    expect(clock(0.3 * S, 1)).toBe('0:00.3');
    expect(spoken(62.4 * S)).toBe('1 minute 2.4 seconds');
    expect(spoken(S)).toBe('1 second');
    expect([-60, -1.5, 0, 2].map(decibels)).toEqual([
      'Silent',
      '\u22121.5 dB',
      '0.0 dB',
      '+2.0 dB',
    ]);
  });
});
