import { describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import { Board } from '../src/lib/board/board';
import { attach, endsOf, lineBox, linePoints } from '../src/lib/board/diagram';
import { BoardView } from '../src/lib/board/view';
import type { BoxKind, Item, NewItem, ShapeItem } from '../src/lib/board/items';

const look = { color: '#000000', size: 2, flipX: false, flipY: false };
const box = (x: number, y: number, shape: BoxKind = 'rectangle'): NewItem => ({
  type: 'shape',
  shape,
  ...look,
  ...{ x, y, w: 100, h: 50 },
});
const arrow = (from: string | null, to: string | null): NewItem => ({
  type: 'shape',
  shape: 'arrow',
  ...look,
  ...{ x: 0, y: 0, w: 10, h: 10, from, to },
});
const picture = (name: string, x: number): NewItem => ({
  type: 'image',
  mime: 'image/png',
  asset: 'a'.repeat(64),
  bytes: 1,
  name,
  ...{ x, y: 0, w: 300, h: 200 },
});

/** A board with what is visible on it, kept current as the app does. */
function shown(board = new Board()) {
  const view = new BoardView(board);
  const items = new Map<string, Item>();
  const refresh = (ids: Iterable<string>) => {
    for (const [id, item] of view.update(ids)) {
      if (item) items.set(id, item);
      else items.delete(id);
    }
  };
  refresh(board.ids());
  board.onItems(refresh);
  const line = (id: string) => endsOf(items.get(id) as ShapeItem);
  return { board, items, line };
}

describe('lines', () => {
  it('keep their direction when stored', () => {
    const ends = { from: { x: 90, y: 10 }, to: { x: 20, y: 70 } };
    expect(endsOf(lineBox(ends))).toEqual(ends);
  });

  it('end at the outline of what they connect', () => {
    const free = { from: { x: 0, y: 0 }, to: { x: 500, y: 25 } };
    const holder = { x: 0, y: 0, w: 100, h: 50 };
    const at = (shape?: BoxKind) =>
      attach(free, shape ? { ...holder, shape } : holder, null, 'straight').from;
    for (const shape of [undefined, 'ellipse', 'diamond'] as const) {
      expect(at(shape).x).toBeCloseTo(104);
      expect(at(shape).y).toBeCloseTo(25);
    }
  });

  it('follow the items they hold on to', () => {
    const { board, line } = shown();
    const [a, b] = [board.add(box(0, 0)), board.add(box(300, 0))];
    const id = board.add(arrow(a, b));
    expect(line(id).from).toEqual({ x: 104, y: 25 });
    expect(line(id).to.x).toBeCloseTo(296);
    expect(line(id).to.y).toBeCloseTo(25, 0);
    board.update([[b, { x: 0, y: 300 }]]);
    expect(line(id).from.y).toBeCloseTo(54);
    expect(line(id).to.y).toBeCloseTo(296);
  });

  it('stay where they were when an item goes away, and undo brings back the hold', () => {
    const { board, items, line } = shown();
    const [a, b] = [board.add(box(0, 0)), board.add(box(300, 0))];
    const id = board.add(arrow(a, b));
    const before = line(id);
    board.checkpoint();
    board.remove([b]);
    expect(Math.hypot(line(id).to.x - before.to.x, line(id).to.y - before.to.y)).toBeLessThan(0.3);
    expect(items.get(id)).toMatchObject({ from: a, to: null });
    board.undo.undo();
    expect(items.get(id)).toMatchObject({ from: a, to: b });
  });

  it('connect the copies when copied together with their items', () => {
    const { board, items } = shown();
    const [a, b] = [board.add(box(0, 0)), board.add(box(300, 0))];
    const id = board.add(arrow(a, b));
    const [copyA, copyLine] = board.duplicate([a, id], 24);
    expect(items.get(copyLine!)).toMatchObject({ from: copyA, to: null });
  });

  it('turn corners in the direction they leave', () => {
    const across = { x: 0, y: 0, w: 100, h: 40, flipX: false, flipY: false } as const;
    const xs = linePoints({ ...across, route: 'elbow', bend: 'across' }).map(({ x }) => x);
    expect(xs).toEqual([0, 50, 50, 100]);
    const ys = linePoints({ ...across, route: 'elbow', bend: 'down' }).map(({ y }) => y);
    expect(ys).toEqual([0, 20, 20, 40]);
  });

  it('from before connections existed still show', () => {
    const doc = new Y.Doc();
    const old = new Y.Map<unknown>(
      Object.entries({ ...look, type: 'shape', shape: 'line', x: 1, y: 2, w: 3, h: 4, z: 1 }),
    );
    doc.getMap('items').set('old', old);
    const { board, items } = shown(new Board(doc));
    expect(items.get('old')).toMatchObject({
      fill: 'clear',
      text: '',
      from: null,
      route: 'straight',
    });
    board.ensureText('old');
    board.textOf('old')!.insert(0, 'yes');
    expect(items.get('old')).toMatchObject({ text: 'yes' });
  });
});

describe('galleries', () => {
  const names = (item: Item | undefined) =>
    item?.type === 'gallery' ? item.members.map(({ name }) => name) : null;

  it('gather files of one kind in one place', () => {
    const { board, items } = shown();
    const ids = ['a', 'b', 'c'].map((name, i) => board.add(picture(name, i * 400)));
    const gallery = board.collect(ids[0]!, [ids[1]!])!;
    expect([...items.keys()].sort()).toEqual([gallery, ids[2]!].sort());
    expect(names(items.get(gallery))).toEqual(['a', 'b']);
    expect(items.get(gallery)).toMatchObject({ x: 0, y: 0, current: ids[1] });
    expect(board.collect(gallery, [ids[2]!])).toBe(gallery);
    expect(names(items.get(gallery))).toEqual(['a', 'b', 'c']);
    expect(items.size).toBe(1);
  });

  it('merge, and refuse other kinds', () => {
    const { board, items } = shown();
    const ids = ['a', 'b', 'c', 'd'].map((name, i) => board.add(picture(name, i * 400)));
    const first = board.collect(ids[0]!, [ids[1]!])!;
    const second = board.collect(ids[2]!, [ids[3]!])!;
    expect(board.collect(first, [second])).toBe(first);
    expect(names(items.get(first))).toEqual(['a', 'b', 'c', 'd']);
    expect(items.size).toBe(1);
    const shape = board.add(box(0, 0));
    expect(board.collect(first, [shape])).toBeNull();
    expect(board.collect(shape, [first])).toBeNull();
  });

  it('give members back, and dissolve when one is left', () => {
    const { board, items } = shown();
    const ids = ['a', 'b', 'c'].map((name, i) => board.add(picture(name, i * 400)));
    const gallery = board.collect(ids[0]!, ids.slice(1))!;
    expect(board.takeOut(gallery, [ids[1]!])).toEqual([ids[1]]);
    expect(names(items.get(gallery))).toEqual(['a', 'c']);
    expect(items.get(ids[1]!)).toMatchObject({ gallery: null, y: 0 });
    board.takeOut(gallery, [ids[0]!]);
    expect([...items.keys()].sort()).toEqual([...ids].sort());
    expect(items.get(ids[2]!)).toMatchObject({ x: 0, gallery: null });
  });

  it('undo in one step', () => {
    const { board, items } = shown();
    const ids = [board.add(picture('a', 0)), board.add(picture('b', 400))];
    board.checkpoint();
    board.collect(ids[0]!, [ids[1]!]);
    board.undo.undo();
    expect([...items.keys()].sort()).toEqual([...ids].sort());
    board.undo.redo();
    expect(items.size).toBe(1);
  });

  it('are deleted and copied with everything in them', () => {
    const { board, items } = shown();
    const ids = [board.add(picture('a', 0)), board.add(picture('b', 400))];
    const gallery = board.collect(ids[0]!, [ids[1]!])!;
    const [copy] = board.duplicate([gallery], 24);
    expect(names(items.get(copy!))).toEqual(['a', 'b']);
    board.remove([gallery]);
    expect([...items.keys()]).toEqual([copy]);
    expect(board.ids()).toHaveLength(3);
  });

  it('take over the lines that held on to a member', () => {
    const { board, items } = shown();
    const ids = [board.add(picture('a', 0)), board.add(picture('b', 400))];
    const line = board.add(arrow(ids[1]!, null));
    const gallery = board.collect(ids[0]!, [ids[1]!])!;
    expect(items.get(line)).toMatchObject({ from: gallery });
  });

  it('show a file by itself when its gallery is gone', () => {
    const { board, items } = shown();
    const ids = [board.add(picture('a', 0)), board.add(picture('b', 400))];
    const gallery = board.collect(ids[0]!, [ids[1]!])!;
    // Someone else deletes the gallery while a file joins it here.
    board.doc.getMap('items').delete(gallery);
    expect([...items.keys()].sort()).toEqual([...ids].sort());
  });
});

describe('spreadsheets on the board', () => {
  it('keep the content when a note is switched back and forth', () => {
    const board = new Board();
    const id = board.add({
      type: 'note',
      tone: 'sun',
      text: 'a\tb\n1\t2',
      ...{ x: 0, y: 0, w: 1, h: 1 },
    });
    board.setNoteView(id, 'sheet');
    expect(board.get(id)).toMatchObject({ view: 'sheet', cells: { A1: 'a', B2: '2' } });
    board.setCells(id, { B2: '=1+1', A1: '' });
    board.setNoteView(id, 'text');
    expect(board.get(id)).toMatchObject({ text: '|  | b |\n| --- | --- |\n| 1 | =1+1 |' });
    board.setNoteView(id, 'sheet');
    expect(board.get(id)).toMatchObject({ cells: { B1: 'b', A2: '1', B2: '=1+1' } });
  });

  it('merge cells that two people fill at once', () => {
    const [a, b] = [new Board(), new Board()];
    const id = a.add({
      type: 'note',
      tone: 'sun',
      text: '',
      x: 0,
      y: 0,
      w: 1,
      h: 1,
      view: 'sheet',
    });
    Y.applyUpdate(b.doc, Y.encodeStateAsUpdate(a.doc));
    a.setCells(id, { A1: 'a' });
    b.setCells(id, { B1: 'b' });
    Y.applyUpdate(b.doc, Y.encodeStateAsUpdate(a.doc));
    expect(b.get(id)).toMatchObject({ cells: { A1: 'a', B1: 'b' } });
  });

  it('ignore damaged cells and sizes', () => {
    const board = new Board();
    const id = board.add({ type: 'note', tone: 'sun', text: '', x: 0, y: 0, w: 1, h: 1 });
    board.setCells(id, { ZZ9: 'x', A1: 'y'.repeat(5000), A2: 'ok' });
    board.setGridSize(id, { rows: 1e9, columns: 2.5 });
    expect(board.get(id)).toMatchObject({ cells: { A2: 'ok' }, rows: 8, columns: 4 });
  });
});
