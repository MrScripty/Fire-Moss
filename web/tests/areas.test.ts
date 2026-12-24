import { describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import {
  areaAround,
  inOrder,
  isArea,
  layered,
  roomBeside,
  withContents,
} from '../src/lib/board/areas';
import { Board, byStacking } from '../src/lib/board/board';
import { endsOf } from '../src/lib/board/diagram';
import type { AreaItem, Item, NewItem, ShapeItem } from '../src/lib/board/items';
import { Move } from '../src/lib/board/move';
import { BoardView } from '../src/lib/board/view';

const at = (x: number, y: number, w = 100, h = 100) => ({ x, y, w, h });
const area = (title: string, rect: ReturnType<typeof at>): NewItem => ({
  type: 'area',
  title,
  tone: 'moss',
  ...rect,
});
const note = (rect: ReturnType<typeof at>): NewItem => ({
  type: 'note',
  tone: 'paper',
  text: '',
  ...rect,
});
const arrow = (from: string | null, to: string | null, rect = at(0, 0, 10, 10)): NewItem => ({
  type: 'shape',
  shape: 'arrow',
  color: '#000000',
  size: 2,
  flipX: false,
  flipY: false,
  from,
  to,
  ...rect,
});

/** Someone's board, with what they see on it. */
function someone() {
  const board = new Board();
  const view = new BoardView(board);
  const items = new Map<string, Item>();
  board.onItems((ids) => {
    for (const [id, item] of view.update(ids)) {
      if (item) items.set(id, item);
      else items.delete(id);
    }
  });
  const place = (id: string) => {
    const { x, y } = items.get(id)!;
    return [x, y];
  };
  const grab = (...ids: string[]) => {
    board.checkpoint();
    return new Move(board, items, new Set(ids));
  };
  return { board, items, place, grab };
}

/** Brings both boards up to date with each other. */
function meet(...[a, b]: ReturnType<typeof someone>[]) {
  const [one, two] = [Y.encodeStateAsUpdate(a!.board.doc), Y.encodeStateAsUpdate(b!.board.doc)];
  Y.applyUpdate(a!.board.doc, two);
  Y.applyUpdate(b!.board.doc, one);
}

describe('what lies in an area', () => {
  it('is what has its middle inside, also in areas within it', () => {
    const { board, items } = someone();
    const outer = board.add(area('Level 2', at(0, 0, 1000, 1000)));
    const inner = board.add(area('Wiring', at(700, 700, 400, 400)));
    const inside = board.add(note(at(10, 10)));
    const mostlyInside = board.add(note(at(-40, 300)));
    const mostlyOutside = board.add(note(at(-60, 500)));
    // In the inner area, but beyond the edge of the outer one.
    const deeper = board.add(note(at(980, 980)));
    const larger = board.add(note(at(-100, -100, 1300, 1300)));

    const found = withContents([outer], items);
    expect(found).toEqual(new Set([outer, inner, inside, mostlyInside, deeper]));
    expect(found.has(mostlyOutside) || found.has(larger)).toBe(false);
    expect(withContents([inside], items)).toEqual(new Set([inside]));
    const areas = [...items.values()].filter(isArea);
    expect(areaAround(items.get(deeper)!, areas)?.id).toBe(inner);
    expect(areaAround(items.get(inside)!, areas)?.id).toBe(outer);
    expect(areaAround(items.get(mostlyOutside)!, areas)).toBeNull();
  });

  it('includes lines of which both ends are inside', () => {
    const { board, items } = someone();
    const frame = board.add(area('', at(0, 0, 500, 500)));
    const [a, b, far] = [at(50, 50), at(300, 300), at(900, 50)].map((rect) =>
      board.add(note(rect)),
    );
    const between = board.add(arrow(a!, b!));
    const half = board.add(arrow(a!, null, at(0, 0, 300, 300)));
    const leaving = board.add(arrow(a!, far!));
    const found = withContents([frame], items);
    expect(found.has(between)).toBe(true);
    expect(found.has(half)).toBe(true);
    expect(found.has(leaving)).toBe(false);
  });
});

describe('moving an area', () => {
  it('takes its contents along and lets lines hold on', () => {
    const { board, items, place, grab } = someone();
    const frame = board.add(area('', at(0, 0, 500, 500)));
    const [a, b, far] = [at(50, 50), at(300, 50), at(900, 50)].map((rect) => board.add(note(rect)));
    const between = board.add(arrow(a!, b!));
    const leaving = board.add(arrow(b!, far!));
    const half = board.add(arrow(a!, null, at(100, 100, 100, 300)));
    const before = endsOf(items.get(half) as ShapeItem).to;

    const move = grab(frame);
    move.to(10, 0);
    move.to(1000, 20);
    expect([place(frame), place(a!), place(b!), place(far!)]).toEqual([
      [1000, 20],
      [1050, 70],
      [1300, 70],
      [900, 50],
    ]);
    expect(items.get(between)).toMatchObject({ from: a, to: b });
    expect(items.get(leaving)).toMatchObject({ from: b, to: far });
    const after = endsOf(items.get(half) as ShapeItem).to;
    expect([after.x - before.x, after.y - before.y]).toEqual([1000, 20]);

    board.undo.undo();
    expect([place(frame), place(a!), place(b!)]).toEqual([
      [0, 0],
      [50, 50],
      [300, 50],
    ]);
    board.undo.redo();
    expect(place(a!)).toEqual([1050, 70]);
  });

  it('moves strokes and galleries by their middle, and leaves other lines alone', () => {
    const { board, items, place, grab } = someone();
    const frame = board.add(area('', at(0, 0, 500, 500)));
    const stroke = board.add({
      type: 'stroke',
      color: '#000000',
      size: 4,
      points: [0, 0, 50, 100, 100, 50],
      boxW: 10,
      boxH: 10,
      ...at(200, 200, 10, 10),
    });
    const picture = (x: number): NewItem => ({
      type: 'image',
      mime: 'image/png',
      asset: 'a'.repeat(64),
      bytes: 1,
      name: 'a.png',
      ...at(x, 300),
    });
    const [one, two] = [board.add(picture(100)), board.add(picture(300))];
    const gallery = board.collect(one, [two])!;
    const lone = board.add(arrow(null, null, at(400, 400, 300, 10)));
    grab(frame).to(0, 600);
    expect(place(stroke)).toEqual([200, 800]);
    expect(place(gallery)).toEqual([100, 900]);
    expect(place(lone)).toEqual([400, 400]);
    expect(items.has(one)).toBe(false);
  });

  it('leaves alone what someone else takes out of it meanwhile', () => {
    const [ana, ben] = [someone(), someone()];
    const frame = ana.board.add(area('', at(0, 0, 500, 500)));
    const [kept, taken] = [ana.board.add(note(at(50, 50))), ana.board.add(note(at(300, 50)))];
    meet(ana, ben);

    const anas = ana.grab(frame);
    anas.to(10, 0);
    meet(ana, ben);
    const bens = ben.grab(taken);
    bens.to(5, 800);
    meet(ana, ben);
    anas.to(20, 0);
    meet(ana, ben);
    bens.to(-9, 900);
    meet(ana, ben);
    anas.to(700, 0);
    meet(ana, ben);

    for (const { place } of [ana, ben]) {
      expect(place(frame)).toEqual([700, 0]);
      expect(place(kept)).toEqual([750, 50]);
      expect(place(taken)).toEqual([301, 950]);
    }
    // Undoing the move does not undo what Ben did.
    ana.board.undo.undo();
    meet(ana, ben);
    for (const { place } of [ana, ben]) {
      expect(place(frame)).toEqual([0, 0]);
      expect(place(kept)).toEqual([50, 50]);
      expect(place(taken)).toEqual([301, 950]);
    }
  });

  it('stays in one piece when two people move it at once', () => {
    const [ana, ben] = [someone(), someone()];
    const frame = ana.board.add(area('', at(0, 0, 500, 500)));
    const inside = ana.board.add(note(at(50, 60)));
    meet(ana, ben);
    const moves = [ana.grab(frame), ben.grab(frame)];
    for (let step = 1; step <= 5; step += 1) {
      moves[0]!.to(step * 100, 10);
      moves[1]!.to(-10, step * 100);
      meet(ana, ben);
    }
    const [x, y] = ana.place(frame);
    expect(ana.place(inside)).toEqual([x! + 50, y! + 60]);
    expect(ben.place(frame)).toEqual([x, y]);
    expect(ben.place(inside)).toEqual([x! + 50, y! + 60]);
    expect([x, y]).not.toEqual([0, 0]);
  });
});

describe('areas on the board', () => {
  it('are listed in the order they were made, also when copied', () => {
    const { board, items } = someone();
    const first = board.add(area('one', at(500, 0)));
    const second = board.add(area('two', at(0, 0)));
    const [copy] = board.duplicate([first], 700, 0);
    const listed = inOrder([...items.values()].filter(isArea));
    expect(listed.map(({ id }) => id)).toEqual([first, second, copy]);
  });

  it('keep their contents when they are deleted', () => {
    const { board, items } = someone();
    const frame = board.add(area('', at(0, 0, 500, 500)));
    const inside = board.add(note(at(50, 50)));
    board.checkpoint();
    board.remove([frame]);
    expect([...items.keys()]).toEqual([inside]);
    board.undo.undo();
    expect(withContents([frame], items)).toEqual(new Set([frame, inside]));
  });

  it('are drawn behind everything, except something larger that they mark a part of', () => {
    const { board, items } = someone();
    const plan = board.add(note(at(0, 0, 2000, 2000)));
    const chair = board.add(note(at(100, 100, 20, 20)));
    const room = board.add(area('', at(50, 50, 300, 300)));
    const small = board.add(area('', at(3000, 0, 200, 200)));
    const large = board.add(area('', at(2900, 0, 900, 900)));
    const stacked = [...items.values()].sort(byStacking);
    expect(layered(stacked).map(({ id }) => id)).toEqual([large, small, plan, room, chair]);
  });

  it('get room beside each other when copied', () => {
    const areas = [at(0, 0), at(150, 0), at(300, 500)];
    const shift = roomBeside(at(0, 0), areas);
    for (const { x, y, w } of areas) if (y === 0) expect(shift).toBeGreaterThanOrEqual(x + w);
  });

  it('survive damage and strangers, and are ignored by a page that does not know them', () => {
    const { board } = someone();
    const put = (id: string, fields: object) =>
      board.doc.getMap<Y.Map<unknown>>('items').set(id, new Y.Map(Object.entries(fields)));
    put('odd', { type: 'area', ...at(0, 0), title: 'x'.repeat(5000), tone: 'plaid', order: 'z' });
    put('empty', { type: 'area', ...at(0, 0) });
    put('flat', { type: 'area', ...at(0, 0, 0) });
    put('later', { type: 'hologram', ...at(0, 0), depth: 3 });
    expect(board.get('odd')).toMatchObject({ tone: 'clear', order: 0 });
    expect((board.get('odd') as AreaItem).title).toHaveLength(120);
    expect(board.get('empty')).toMatchObject({ title: '' });
    expect(board.get('flat')).toBeNull();

    // This is what an older page does with an area: it neither shows nor loses it.
    const seen = new BoardView(board).update(board.ids());
    expect(seen.get('later')).toBeNull();
    const id = board.add(note(at(0, 0)));
    board.restack([id], 'back');
    board.duplicate(['later', id], 10);
    board.remove([id]);
    const kept = board.doc.getMap<Y.Map<unknown>>('items').get('later')!;
    expect(kept.toJSON()).toEqual({ type: 'hologram', ...at(0, 0), depth: 3 });
  });
});
