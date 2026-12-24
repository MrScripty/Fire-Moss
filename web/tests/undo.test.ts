import { describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import { Board, type Patch } from '../src/lib/board/board';
import type { FileLike, Item, NewItem, NoteItem } from '../src/lib/board/items';
import { BoardHistory } from '../src/lib/board/undo';
import { BoardView } from '../src/lib/board/view';

const box = { x: 0, y: 0, w: 100, h: 100 };
const file = (letter: string) => ({ asset: letter.repeat(64), name: `${letter}.png`, bytes: 10 });
const playback = { playing: false, position: 0, at: 0 };

/** One of every type, with a change to every field that the app can change in it. */
const KINDS: [name: string, item: NewItem, mine: Patch, theirs: Patch][] = [
  ['note', { ...box, type: 'note', tone: 'sun', text: 'words' }, { tone: 'sky' }, { tone: 'moss' }],
  [
    'stroke',
    {
      ...box,
      type: 'stroke',
      color: '#112233',
      size: 4,
      points: [0, 0, 50, 9, 9, 50],
      boxW: 9,
      boxH: 9,
    },
    { color: '#aa0000', size: 5 },
    { color: '#00aa00', size: 6 },
  ],
  [
    'line',
    {
      ...box,
      type: 'shape',
      shape: 'arrow',
      color: '#112233',
      size: 4,
      flipX: true,
      flipY: true,
      from: 'one',
      to: 'two',
      route: 'elbow',
    },
    {
      color: '#aa0000',
      size: 5,
      flipX: false,
      flipY: false,
      from: null,
      to: 'x',
      route: 'straight',
    },
    {
      color: '#00aa00',
      size: 6,
      flipX: false,
      flipY: false,
      from: 'y',
      to: null,
      route: 'straight',
    },
  ],
  [
    'box',
    {
      ...box,
      type: 'shape',
      shape: 'rectangle',
      color: '#112233',
      size: 4,
      flipX: false,
      flipY: false,
      fill: 'sun',
      text: 'label',
    },
    { fill: 'sky' },
    { fill: 'moss' },
  ],
  ['picture', { ...box, ...file('a'), type: 'image', mime: 'image/png' }, {}, {}],
  ['audio', { ...box, ...file('a'), type: 'audio', mime: 'audio/wav', playback }, {}, {}],
  ['video', { ...box, ...file('a'), type: 'video', mime: 'video/mp4', playback }, {}, {}],
  [
    'model',
    { ...box, ...file('a'), type: 'model', format: 'glb', yaw: 1, pitch: 1, distance: 2 },
    {},
    {},
  ],
  ['file', { ...box, ...file('a'), type: 'file' }, {}, {}],
  ['screen', { ...box, type: 'screen', owner: 'someone' }, {}, {}],
  [
    'area',
    { ...box, type: 'area', title: 'Plan', tone: 'sun' },
    { title: 'Mine', tone: 'sky' },
    { title: 'Theirs', tone: 'moss' },
  ],
];
const MINE: Patch = { x: 10, y: 11, w: 110, h: 111, z: 12 };
const THEIRS: Patch = { x: 20, y: 21, w: 120, h: 121, z: 22 };

function meet(...boards: Board[]): void {
  for (const a of boards) {
    for (const b of boards) if (a !== b) Y.applyUpdate(b.doc, Y.encodeStateAsUpdate(a.doc));
  }
}

/** Two people with the same board. Of what they change at once, Ana's wins. */
function pair(fill: (board: Board) => void): [ana: Board, ben: Board] {
  const [ana, ben] = [new Board(), new Board()];
  [ana.doc.clientID, ben.doc.clientID] = [2, 1];
  fill(ben);
  meet(ana, ben);
  return [ana, ben];
}

function pairWith(item: NewItem): [ana: Board, ben: Board, id: string] {
  let id = '';
  const [ana, ben] = pair((board) => (id = board.add(item)));
  return [ana, ben, id];
}

/** Everything stored, to compare what people have. */
const stored = (board: Board) => board.doc.getMap('items').toJSON();
const steps = ({ undo }: Board) => [undo.undoStack.length, undo.redoStack.length];

describe('undo, after two people changed the same thing at the same moment,', () => {
  it.each(KINDS)('puts back every field of a %s', (_, item, mine, theirs) => {
    const [ana, ben, id] = pairWith(item);
    const before = stored(ana);
    ana.update([[id, { ...MINE, ...mine }]]);
    ben.update([[id, { ...THEIRS, ...theirs }]]);
    const changed = stored(ana);
    meet(ana, ben);
    expect(stored(ana)).toEqual(changed);

    for (let round = 0; round < 2; round += 1) {
      ana.undo.undo();
      expect(stored(ana)).toEqual(before);
      expect(steps(ana)).toEqual([0, 1]);
      ana.undo.redo();
      expect(stored(ana)).toEqual(changed);
      expect(steps(ana)).toEqual([1, 0]);
    }
    ana.undo.undo();
    meet(ana, ben);
    expect(stored(ben)).toEqual(before);
    expect(ben.get(id)).toEqual(ana.get(id));
    expect(ben.get(id)).not.toBeNull();
  });

  it('never lets others see an item without some of its fields', () => {
    const [ana, ben, id] = pairWith(KINDS[0]![1]);
    ana.update([[id, MINE]]);
    ben.update([[id, THEIRS]]);
    meet(ana, ben);
    const seen: (Item | null)[] = [];
    ben.onItems(() => seen.push(ben.get(id)));
    ana.doc.on('update', (update: Uint8Array) => Y.applyUpdate(ben.doc, update));
    ana.undo.undo();
    ana.undo.redo();
    expect(seen).toMatchObject([box, MINE]);
  });

  it('goes back to before a change that also deleted the item', () => {
    const [mine, theirs] = [new Y.Doc(), new Y.Doc()];
    [mine.clientID, theirs.clientID] = [2, 1];
    const [here, there] = [mine, theirs].map((doc) => doc.getMap<Y.Map<unknown>>('items'));
    there!.set('id', new Y.Map(Object.entries({ x: 0, y: 0 })));
    Y.applyUpdate(mine, Y.encodeStateAsUpdate(theirs));
    const history = new BoardHistory(here!, new Set(['me']), () => {});
    mine.transact(() => {
      here!.get('id')!.set('x', 5);
      here!.delete('id');
    }, 'me');
    there!.get('id')!.set('x', 7);
    Y.applyUpdate(mine, Y.encodeStateAsUpdate(theirs));
    history.undo();
    expect(here!.toJSON()).toEqual({ id: { x: 0, y: 0 } });
  });

  it('leaves the document alone when there is nothing to undo', () => {
    // Someone who may only look has a document that refuses every change.
    const doc = new Y.Doc();
    const history = new BoardHistory(doc.getMap('items'), new Set(), () => {});
    doc.transact = () => {
      throw new Error('refused');
    };
    expect([history.undo(), history.redo()]).toEqual([null, null]);
  });

  it('keeps items whole when Yjs fails halfway', () => {
    const [ana, ben, id] = pairWith(KINDS[0]![1]);
    ana.remove([id]);
    ana.add(KINDS[1]![1]);
    ben.update([[id, THEIRS]]);
    meet(ana, ben);
    ana.undo.deleteFilter = () => {
      throw new Error('halfway');
    };
    expect(() => ana.undo.undo()).toThrow('halfway');
    expect(ana.get(id)).toMatchObject(box);
    expect(steps(ana)).toEqual([0, 1]);
  });

  it('tells about the undo once everything has changed', () => {
    const [ana, , id] = pairWith(KINDS[0]![1]);
    const order: string[] = [];
    ana.onItems(() => order.push('changed'));
    ana.undo.on('stack-item-popped', () => order.push('told'));
    ana.update([[id, MINE]]);
    ana.undo.undo();
    ana.undo.redo();
    expect(order).toEqual(['changed', 'changed', 'told', 'changed', 'told']);
  });

  it('changes nothing for the one whose change did not win', () => {
    const [ana, ben, id] = pairWith(KINDS[0]![1]);
    ana.update([[id, MINE]]);
    ben.undo.clear();
    ben.update([[id, THEIRS]]);
    meet(ana, ben);
    ben.undo.undo();
    meet(ana, ben);
    expect(ana.get(id)).toMatchObject(MINE);
    expect(ben.get(id)).toMatchObject(MINE);
  });

  it.each([true, false])('redo puts back what it finds changed as well (they win: %s)', (win) => {
    const [ana, ben, id] = pairWith(KINDS[0]![1]);
    if (win) [ana.doc.clientID, ben.doc.clientID] = [1, 2];
    ana.update([[id, MINE]]);
    meet(ana, ben);
    ana.undo.undo();
    ben.update([[id, THEIRS]]);
    meet(ana, ben);
    ana.undo.redo();
    meet(ana, ben);
    expect(ana.get(id)).toMatchObject(win ? THEIRS : MINE);
    expect(ben.get(id)).toEqual(ana.get(id));
  });

  it('keeps an item whole that was deleted while someone else changed it', () => {
    for (const [, item, mine, theirs] of KINDS) {
      const [ana, ben, id] = pairWith(item);
      const before = stored(ana);
      ana.remove([id]);
      ben.update([[id, { ...THEIRS, ...theirs }]]);
      ben.update([[id, { ...MINE, ...mine }]]);
      meet(ana, ben);
      expect(ben.get(id)).toBeNull();
      ana.undo.undo();
      meet(ana, ben);
      expect(stored(ana)).toEqual(before);
      expect(stored(ben)).toEqual(before);
      ana.undo.redo();
      expect(ana.get(id)).toBeNull();
      ana.undo.undo();
      expect(stored(ana)).toEqual(before);
    }
  });

  it('keeps an item whole that is added again', () => {
    const [ana, ben] = pair(() => {});
    const id = ana.add(KINDS[0]![1]);
    meet(ana, ben);
    const before = stored(ana);
    ana.undo.undo();
    ben.update([[id, THEIRS]]);
    meet(ana, ben);
    expect(ana.get(id)).toBeNull();
    ana.undo.redo();
    meet(ana, ben);
    expect(stored(ben)).toEqual(before);
  });

  it('does not bring back what someone deleted', () => {
    const [ana, ben, id] = pairWith(KINDS[0]![1]);
    ana.update([[id, MINE]]);
    ben.update([[id, THEIRS]]);
    ben.remove([id]);
    meet(ana, ben);
    ana.undo.undo();
    ana.undo.redo();
    meet(ana, ben);
    expect([ana.ids(), ben.ids()]).toEqual([[], []]);
  });

  it('does not bring back a cell that someone emptied', () => {
    const [ana, ben, id] = pairWith(KINDS[0]![1]);
    [ana.doc.clientID, ben.doc.clientID] = [1, 2];
    ben.setCells(id, { A1: 'old', B1: 'old' });
    meet(ana, ben);
    ana.setCells(id, { A1: 'mine', B1: 'mine' });
    ben.setCells(id, { A1: 'theirs' });
    ben.setCells(id, { A1: '' });
    meet(ana, ben);
    ana.undo.undo();
    meet(ana, ben);
    expect(ben.get(id)).toMatchObject({ cells: { B1: 'old' } });
    expect((ana.get(id) as NoteItem).cells).toEqual({ B1: 'old' });
  });

  it('puts back cells, and whole sheets', () => {
    const [ana, ben, id] = pairWith(KINDS[0]![1]);
    ben.setCells(id, { A1: 'one', B2: 'two' });
    meet(ana, ben);
    const cells = (board: Board) => (board.get(id) as NoteItem).cells;
    ana.setCells(id, { A1: 'mine' });
    ben.setCells(id, { A1: 'theirs' });
    meet(ana, ben);
    ana.undo.undo();
    expect(cells(ana)).toEqual({ A1: 'one', B2: 'two' });

    // Both turn the text into a sheet, which replaces all cells.
    ana.setNoteView(id, 'sheet');
    ben.setNoteView(id, 'sheet');
    meet(ana, ben);
    expect(cells(ana)).toEqual({ A1: 'words' });
    ana.undo.undo();
    meet(ana, ben);
    expect(ben.get(id)).toMatchObject({ view: 'text', cells: { A1: 'one', B2: 'two' } });
    ana.undo.redo();
    expect(ana.get(id)).toMatchObject({ view: 'sheet', cells: { A1: 'words' } });
  });

  it('goes back to before the whole step, also when it took several changes', () => {
    const [ana, ben, id] = pairWith(KINDS[0]![1]);
    ana.setCells(id, { A1: 'new' });
    for (const x of [1, 2, 3]) ana.update([[id, { x }]]);
    ana.remove([id]);
    expect(steps(ana)).toEqual([1, 0]);
    ben.update([[id, THEIRS]]);
    ben.setCells(id, { A1: 'theirs' });
    meet(ana, ben);
    ana.undo.undo();
    meet(ana, ben);
    expect(ben.get(id)).toMatchObject(box);
    expect((ben.get(id) as NoteItem).cells).toEqual({});
  });

  it('keeps every file on show when galleries were made and emptied', () => {
    const ids: string[] = [];
    const [ana, ben] = pair((board) => {
      for (const letter of ['a', 'b', 'c', 'd']) {
        ids.push(board.add({ ...box, ...file(letter), type: 'image', mime: 'image/png' }));
      }
    });
    const [a, b, c, d] = ids as [string, string, string, string];
    const shown = (board: Board) => {
      const items = [...new BoardView(board).update(board.ids()).values()];
      const members = items.flatMap((item) =>
        item?.type === 'gallery' ? item.members : item ? [item] : [],
      );
      return members.map(({ id }) => id).toSorted();
    };
    const everything = ids.toSorted();
    const first = ben.collect(a, [b])!;
    meet(ana, ben);

    ana.takeOut(first, [a]);
    ben.collect(first, [c]);
    ben.turnTo(first, a);
    meet(ana, ben);
    expect(shown(ana)).toEqual(everything);
    ana.undo.undo();
    meet(ana, ben);
    expect(shown(ben)).toEqual(everything);
    expect(ana.resolved(first)).toMatchObject({ type: 'gallery', current: b });
    expect((ana.get(a) as FileLike).gallery).toBe(first);

    ana.collect(d, [a]);
    ben.takeOut(first, [a]);
    meet(ana, ben);
    ana.undo.undo();
    meet(ana, ben);
    expect(shown(ana)).toEqual(everything);
    expect(stored(ben)).toEqual(stored(ana));
  });

  it('ends the same for two people who do it at the same moment', () => {
    const [ana, ben, id] = pairWith(KINDS[0]![1]);
    const other = ben.add(KINDS[0]![1]);
    ben.checkpoint();
    meet(ana, ben);
    // Each wins one of the two, as Ben makes his second change after seeing hers.
    ana.update([[id, MINE]]);
    ben.update([[id, THEIRS]]);
    ana.update([[other, MINE]]);
    meet(ana, ben);
    ben.update([[other, THEIRS]]);
    ana.update([[other, { x: 500 }]]);
    meet(ana, ben);
    ana.undo.undo();
    ben.undo.undo();
    meet(ana, ben);
    expect(stored(ana)).toEqual(stored(ben));
    for (const each of [id, other]) expect(ana.get(each)).not.toBeNull();
  });
});

/** The same numbers each time, so that a failure can be repeated. */
function dice(seed: number): (sides: number) => number {
  let state = seed;
  return (sides) => {
    state = (Math.imul(state, 1_103_515_245) + 12_345) & 0x7fffffff;
    return (state >>> 8) % sides;
  };
}

describe('undo among three people who do anything in any order', () => {
  it.each(Array.from({ length: 40 }, (_, seed) => seed + 1))(
    'leaves every item whole (%i)',
    (seed) => {
      const roll = dice(seed);
      const boards = [new Board(), new Board(), new Board()];
      boards.forEach((board, index) => (board.doc.clientID = index + 1));
      for (const [, item] of KINDS) boards[0]!.add(item);
      for (const letter of ['b', 'c']) {
        boards[0]!.add({ ...box, ...file(letter), type: 'image', mime: 'image/png' });
      }
      meet(...boards);
      boards[0]!.undo.clear();

      const check = (board: Board) => {
        for (const id of board.ids()) {
          expect(board.get(id), JSON.stringify(stored(board)[id])).not.toBeNull();
        }
      };
      for (let turn = 0; turn < 120; turn += 1) {
        const board = boards[roll(3)]!;
        const ids = board.ids();
        const id = ids[roll(ids.length)];
        const item = id && board.get(id);
        if (roll(2)) board.checkpoint();
        const action = roll(12);
        if (action < 3) board.undo.undo();
        else if (action < 5) board.undo.redo();
        else if (action === 5) meet(...boards);
        else if (action === 6)
          Y.applyUpdate(board.doc, Y.encodeStateAsUpdate(boards[roll(3)]!.doc));
        else if (!item) board.add(KINDS[roll(KINDS.length)]![1]);
        else if (action === 7) board.remove([id]);
        else if (action === 8) board.duplicate([id], 5);
        else if (action === 9 && 'asset' in item) {
          board.addVersion(id, { ...item, ...file('abcdef'[roll(6)]!) });
        } else if (action === 9 && item.type === 'note') {
          board.setCells(id, { A1: String(turn) });
          board.setNoteView(id, item.view === 'text' ? 'sheet' : 'text');
        } else if (action === 9 && item.type === 'gallery') {
          const members = (board.resolved(id) as typeof item).members;
          if (members[0]) board.takeOut(id, [members[0].id]);
        } else if (action === 10) board.collect(id, ids);
        else board.update([[id, { x: roll(500), y: roll(500), w: 50 + roll(50), z: roll(9) }]]);
        check(board);
      }
      meet(...boards);
      meet(...boards);
      for (const board of boards) {
        check(board);
        expect(stored(board)).toEqual(stored(boards[0]!));
      }
    },
  );
});
