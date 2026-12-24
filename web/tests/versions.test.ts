import { describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import { readBackup, writeBackup } from '../src/lib/backup';
import { Board } from '../src/lib/board/board';
import type { FileLike, NewItem } from '../src/lib/board/items';
import { BoardView } from '../src/lib/board/view';
import { diffLines } from '../src/lib/versions/diff';
import { LoudnessMeter, LOUDNESS_RATE, matchingGains } from '../src/lib/versions/loudness';
import { versionFileName, type FileFields } from '../src/lib/versions/versions';

const hash = (letter: string) => letter.repeat(64);
const mix = (letter: string, name = 'mix.wav'): FileFields => ({
  asset: hash(letter),
  name,
  bytes: 10,
  mime: 'audio/wav',
});
const clip = (letter: string): NewItem => ({
  ...mix(letter),
  type: 'audio',
  mime: 'audio/wav',
  playback: { playing: false, position: 2, at: 0 },
  x: 0,
  y: 0,
  w: 340,
  h: 92,
});

function boardOf(author: string, from?: Board): Board {
  const board = new Board();
  board.author = author;
  if (from) Y.applyUpdate(board.doc, Y.encodeStateAsUpdate(from.doc));
  return board;
}
function meet(...boards: Board[]): void {
  for (const a of boards) {
    for (const b of boards) if (a !== b) Y.applyUpdate(b.doc, Y.encodeStateAsUpdate(a.doc));
  }
}
const file = (board: Board, id: string) => board.get(id) as FileLike;
const letters = (board: Board, id: string) => file(board, id).versions.map(({ asset }) => asset[0]);
const entries = (board: Board) => board.doc.getMap<Y.Map<unknown>>('items');

describe('versions', () => {
  it('replace the file in place and keep the earlier one', () => {
    const board = boardOf('Ana');
    const id = board.add(clip('a'));
    expect(file(board, id).versions).toMatchObject([{ by: 'Ana', name: 'mix.wav' }]);
    board.author = 'Ben';
    board.addVersion(id, mix('b', 'mix 2.wav'));
    expect(file(board, id)).toMatchObject({
      asset: hash('b'),
      name: 'mix 2.wav',
      w: 340,
      playback: { position: 2 },
    });
    expect(file(board, id).versions).toMatchObject([
      { asset: hash('a'), by: 'Ana' },
      { asset: hash('b'), by: 'Ben' },
    ]);
  });

  it('do not change for the same content', () => {
    const board = boardOf('Ana');
    const id = board.add(clip('a'));
    expect(board.addVersion(id, mix('a', 'renamed.wav'))).toBe(false);
    expect(letters(board, id)).toEqual(['a']);
  });

  it('added at the same moment are all kept, and everyone sees the same one', () => {
    const first = boardOf('Ana');
    const id = first.add(clip('a'));
    const boards = [first, boardOf('Ben', first), boardOf('Cleo', first)];
    // Names that partly agree must not get mixed up between the versions.
    boards[0]!.addVersion(id, mix('b', 'mix.wav'));
    boards[1]!.addVersion(id, mix('c', 'loud.wav'));
    boards[2]!.addVersion(id, mix('d', 'mix.wav'));
    meet(...boards);
    const [ana, ...others] = boards.map((board) => file(board, id));
    for (const other of others) expect(other).toEqual(ana);
    expect(letters(first, id).toSorted()).toEqual(['a', 'b', 'c', 'd']);
    expect(ana!.versions.at(-1)).toMatchObject({ asset: ana!.asset, name: ana!.name });
    expect(ana!.name).toBe(ana!.asset === hash('c') ? 'loud.wav' : 'mix.wav');
  });

  // Whose change wins depends on the numbers that Yjs gives to people.
  it.each([
    [1, 2],
    [2, 1],
  ])('of an item from before there were versions survive undo (%i, %i)', (...clients) => {
    const old = boardOf('Ana');
    const id = old.add(clip('a'));
    const entry = entries(old).get(id)!;
    for (const key of [...entry.keys()]) if (key.startsWith('version')) entry.delete(key);
    expect(file(old, id).versions).toMatchObject([{ asset: hash('a'), by: '', at: 0 }]);

    const [ana, ben] = [boardOf('Ana', old), boardOf('Ben', old)];
    [ana.doc.clientID, ben.doc.clientID] = clients;
    ana.addVersion(id, mix('b'));
    ben.addVersion(id, mix('c'));
    meet(ana, ben);
    expect(letters(ana, id).toSorted()).toEqual(['a', 'b', 'c']);
    // Undoing takes away only what Ana added, whatever she stored along with it.
    ana.undo.undo();
    meet(ana, ben);
    expect(letters(ben, id)).toEqual(['a', 'c']);
    expect(file(ana, id).asset).toBe(hash('c'));
  });

  it('undo and redo in one step', () => {
    const board = boardOf('Ana');
    const id = board.add(clip('a'));
    board.update([[id, { x: 50 }]]);
    board.addVersion(id, mix('b', 'new.wav'));
    board.update([[id, { x: 90 }]]);
    board.undo.undo();
    expect(file(board, id)).toMatchObject({ asset: hash('b'), x: 50 });
    board.undo.undo();
    expect(file(board, id)).toMatchObject({ asset: hash('a'), name: 'mix.wav', x: 50 });
    expect(letters(board, id)).toEqual(['a']);
    board.undo.redo();
    expect(file(board, id)).toMatchObject({ asset: hash('b'), name: 'new.wav' });
    expect(letters(board, id)).toEqual(['a', 'b']);
  });

  it('that are brought back become the newest, and keep those after them', () => {
    const board = boardOf('Ana');
    const id = board.add(clip('a'));
    board.addVersion(id, mix('b'));
    const [first] = file(board, id).versions;
    board.bringBack(id, first!.id);
    expect(file(board, id).asset).toBe(hash('a'));
    expect(letters(board, id)).toEqual(['a', 'b', 'a']);
    expect(file(board, id).versions.at(-1)!.again).toBe(first!.id);
  });

  it('keep their remarks and are copied with the item', () => {
    const board = boardOf('Ana');
    const id = board.add(clip('a'));
    board.addVersion(id, mix('b'));
    board.remarkOn(id, file(board, id).versions[0]!.id, '  too much bass ');
    const [copy] = board.duplicate([id], 10);
    board.addVersion(id, mix('c'));
    expect(file(board, copy!).versions).toMatchObject([{ remark: 'too much bass' }, {}]);
    expect(letters(board, copy!)).toEqual(['a', 'b']);
  });

  it('that are damaged are left out', () => {
    const board = boardOf('Ana');
    const id = board.add(clip('a'));
    board.addVersion(id, mix('b'));
    const entry = entries(board).get(id)!;
    const good = { ...mix('c'), by: 'Ben', at: 5 };
    entry.set('version:1', { ...good, asset: '../secret' });
    entry.set('version:2', { ...good, mime: 'text/html' });
    entry.set('version:3', 'nonsense');
    entry.set('version:4', { ...good, bytes: -1 });
    entry.set(`version:${'x'.repeat(100)}`, good);
    entry.set('version:5', new Y.Map([['asset', hash('c')]]));
    // These say nothing false about the file itself, so it can be used.
    entry.set('version:6', { ...good, asset: hash('d'), at: 1e15, by: 7, remark: {} });
    expect(letters(board, id)).toEqual(['d', 'a', 'b']);
    expect(file(board, id).versions[0]).toMatchObject({ at: 0, by: '', remark: '' });
    entry.set('version', 'gone');
    expect(file(board, id).versions.at(-1)!.asset).toBe(file(board, id).asset);
  });

  it('follow each other even when a clock is wrong', () => {
    const board = boardOf('Ana');
    const id = board.add(clip('a'));
    const entry = entries(board).get(id)!;
    entry.set('version:late', { ...mix('b'), at: Date.now() + 1e9 });
    board.addVersion(id, mix('c'));
    expect(letters(board, id)).toEqual(['a', 'b', 'c']);
  });

  it('are all in a backup', async () => {
    const board = boardOf('Ana');
    const id = board.add(clip('a'));
    board.addVersion(id, mix('b', 'b.wav'));
    board.addVersion(id, mix('a'));
    const view = new BoardView(board);
    view.update(board.ids());
    expect(view.files()).toHaveLength(1);
    expect([...view.assets().keys()].toSorted()).toEqual([hash('a'), hash('b')]);

    const assets = [...view.assets().keys()].map((one) => ({ hash: one, blob: new Blob([one]) }));
    const restored = await readBackup(writeBackup(board.doc, assets));
    const copy = new Board();
    Y.applyUpdate(copy.doc, restored.document);
    expect(file(copy, id)).toEqual(file(board, id));
    expect(restored.assets.map((one) => one.hash).toSorted()).toEqual([hash('a'), hash('b')]);
  });

  it('get their number into the name when saved', () => {
    expect(versionFileName('a.b.wav', 2)).toBe('a.b (version 2).wav');
    expect(versionFileName('Makefile', 3)).toBe('Makefile (version 3)');
  });
});

describe('text comparison', () => {
  const marks = { same: ' ', added: '+', removed: '-' };
  const diff = (a: string[], b: string[]) =>
    diffLines(a.join('\n'), b.join('\n'))!.map(({ kind, text }) => marks[kind] + text);

  it('shows what was added and removed', () => {
    expect(diff(['a', 'b', 'c', 'd'], ['a', 'c', 'x', 'd'])).toEqual([
      ' a',
      '-b',
      ' c',
      '+x',
      ' d',
    ]);
    expect(diff(['a'], ['a', 'a'])).toEqual([' a', '+a']);
    expect(diffLines('same\r\n', 'same')).toEqual([{ kind: 'same', text: 'same' }]);
    expect(diffLines('', 'new')).toEqual([{ kind: 'added', text: 'new' }]);
  });

  it('gives up when nearly everything changed in long texts', () => {
    const long = (mark: string) => Array.from({ length: 3000 }, (_, i) => mark + i).join('\n');
    expect(diffLines(long('a'), long('b'))).toBeNull();
    expect(diffLines(`${long('a')}\nend`, `${long('a')}\nother`)).toHaveLength(3002);
  });
});

describe('loudness', () => {
  /** The reference signal of EBU Tech 3341: a sine of 1 kHz. */
  function sine(decibels: number, seconds: number, channels: number): Float32Array[] {
    const level = 10 ** (decibels / 20);
    const data = Float32Array.from(
      { length: LOUDNESS_RATE * seconds },
      (_, i) => level * Math.sin((2 * Math.PI * 1000 * i) / LOUDNESS_RATE),
    );
    return Array.from({ length: channels }, () => data);
  }
  function measure(channels: number, ...pieces: Float32Array[][]): number | null {
    const meter = new LoudnessMeter(channels);
    for (const piece of pieces) meter.add(piece);
    return meter.result();
  }

  it('matches the reference levels of EBU Tech 3341', () => {
    const off = (from: number, ...pieces: Float32Array[][]) =>
      Math.abs(measure(2, ...pieces)! - from);
    // It allows a tenth of a unit.
    expect(off(-23, sine(-23, 5, 2))).toBeLessThan(0.1);
    expect(off(-33, sine(-33, 5, 2))).toBeLessThan(0.1);
    // Test 3: the quiet parts are gated out.
    expect(off(-23, sine(-36, 5, 2), sine(-23, 20, 2), sine(-36, 5, 2))).toBeLessThan(0.1);
  });

  it('counts one channel as played on both speakers', () => {
    expect(measure(1, sine(-23, 5, 1))).toBeCloseTo(measure(2, sine(-23, 5, 2))!, 5);
  });

  it('has none for silence', () => {
    expect(measure(2, sine(-200, 2, 2))).toBeNull();
    expect(measure(2, sine(-10, 0.2, 2))).toBeNull();
  });

  it('turns the louder one down, and never up', () => {
    const [a, b] = matchingGains([-10, -16]);
    expect(a).toBeCloseTo(0.501, 3);
    expect(b).toBe(1);
    expect(matchingGains([-10, null])).toEqual([1, 1]);
  });
});
