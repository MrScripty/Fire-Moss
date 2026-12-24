import { describe, expect, it, vi } from 'vitest';
import { inOrder, isArea, reorder } from '../src/lib/board/areas';
import { Board } from '../src/lib/board/board';
import type { AreaItem } from '../src/lib/board/items';
import { decodePresence } from '../src/lib/board/presence.svelte';
import { BoardView } from '../src/lib/board/view';
import { Camera } from '../src/lib/canvas/camera.svelte';
import { presentGesture } from '../src/lib/presenting/gesture';
import type { Workspace } from '../src/lib/workspace.svelte';

describe('the order of areas', () => {
  const areas = (...orders: number[]) =>
    orders.map((order, index) => ({ id: 'abcdef'[index], order }) as AreaItem);

  /** Moves one and returns the ids in their new order, and how many areas were changed. */
  function moved(list: AreaItem[], from: number, to: number): [string, number] {
    const changes = new Map(reorder(list, from, to));
    const changed = list.map((area) => ({ ...area, order: changes.get(area.id) ?? area.order }));
    const ids = inOrder(changed).map(({ id }) => id);
    return [ids.join(''), changes.size];
  }

  it('changes only the area that is moved', () => {
    const list = areas(1, 2, 3, 4);
    expect(moved(list, 0, 3)).toEqual(['bcda', 1]);
    expect(moved(list, 3, 0)).toEqual(['dabc', 1]);
    expect(moved(list, 0, 2)).toEqual(['bcad', 1]);
    expect(moved(list, 2, 1)).toEqual(['acbd', 1]);
  });

  it('changes nothing when there is nowhere to go', () => {
    const list = areas(1, 2);
    expect(reorder(list, 0, -1)).toEqual([]);
    expect(reorder(list, 1, 2)).toEqual([]);
    expect(reorder(list, 1, 1)).toEqual([]);
  });

  it('numbers them anew when nothing fits in between', () => {
    // As when two people add an area at the same moment.
    expect(moved(areas(1, 1, 1, 2), 3, 1)[0]).toBe('adbc');
    expect(moved(areas(1, 1 + Number.EPSILON, 2), 2, 1)[0]).toBe('acb');
  });

  it('is kept on the board, and can be undone', () => {
    const board = new Board();
    const view = new BoardView(board);
    let list: AreaItem[] = [];
    const items = new Map<string, AreaItem>();
    board.onItems((ids) => {
      for (const [id, item] of view.update(ids)) {
        if (item && isArea(item)) items.set(id, item);
      }
      list = inOrder([...items.values()]);
    });
    for (const title of ['One', 'Two', 'Three']) {
      board.add({ type: 'area', title, tone: 'moss', x: 0, y: 0, w: 100, h: 100 });
    }
    const titles = () => list.map(({ title }) => title);
    expect(titles()).toEqual(['One', 'Two', 'Three']);
    board.checkpoint();
    board.update(reorder(list, 2, 0).map(([id, order]) => [id, { order }]));
    expect(titles()).toEqual(['Three', 'One', 'Two']);
    board.undo.undo();
    expect(titles()).toEqual(['One', 'Two', 'Three']);
  });
});

describe('what others say they present', () => {
  const state = (rest: object) => ({
    user: { name: 'Ana', color: '#1f5f8b', colorLight: '#1f5f8b33' },
    view: { x: 0, y: 0, zoom: 1 },
    ...rest,
  });

  it('is nothing on a page from before there was presenting', () => {
    expect(decodePresence(state({}))).toMatchObject({ presenting: null, following: null });
  });

  it('is read, and leaves out what makes no sense', () => {
    const closeUp = { x: 1, y: 2, w: 300, h: 200 };
    const presenting = { area: 'a', closeUp, inviting: true, laser: true };
    expect(decodePresence(state({ presenting, following: 'peer' }))).toMatchObject({
      presenting,
      following: 'peer',
    });
    for (const bad of [{ ...closeUp, w: 0 }, { ...closeUp, h: Infinity }, { x: 1 }, 'all', null]) {
      const decoded = decodePresence(state({ presenting: { area: 'a', closeUp: bad } }));
      expect(decoded?.presenting).toEqual({
        area: 'a',
        closeUp: null,
        inviting: false,
        laser: false,
      });
    }
    for (const bad of [{}, { area: 7 }, { area: '' }, { area: 'a'.repeat(65) }, [], 'a']) {
      expect(decodePresence(state({ presenting: bad }))?.presenting).toBeNull();
    }
    expect(decodePresence(state({ following: 5 }))?.following).toBeNull();
  });
});

describe('fitting an area', () => {
  it('shows all of it between the margins, in windows of any shape', () => {
    const rect = { x: 500, y: -200, w: 900, h: 400 };
    for (const [width, height] of [
      [1920, 1080],
      [390, 780],
      [900, 300],
    ]) {
      const camera = new Camera();
      Object.assign(camera, { width, height });
      const margins = { left: 20, right: 10, top: 60, bottom: 30 };
      const { x, y, zoom } = camera.viewOf(rect, margins, 4);
      const [left, top] = [(rect.x - x) * zoom, (rect.y - y) * zoom];
      expect(left).toBeGreaterThanOrEqual(margins.left - 0.01);
      expect(top).toBeGreaterThanOrEqual(margins.top - 0.01);
      expect(left + rect.w * zoom).toBeLessThanOrEqual(width! - margins.right + 0.01);
      expect(top + rect.h * zoom).toBeLessThanOrEqual(height! - margins.bottom + 0.01);
    }
  });
});

describe('the pointer while presenting', () => {
  /** Drags by some pixels, and says where that leads and how far the board moved. */
  function drag(dx: number, dy: number, isTouch: boolean) {
    const go = vi.fn();
    const camera = new Camera();
    const workspace = { camera, presenting: { go } } as unknown as Workspace;
    const at = (px: number, py: number) => ({ px, py, shift: false, alt: false, pressure: 0.5 });
    const gesture = presentGesture(workspace, at(300, 300), isTouch);
    gesture.move(at(300 + dx / 2, 300 + dy / 2));
    gesture.move(at(300 + dx, 300 + dy));
    gesture.end();
    return { went: go.mock.calls.flat(), moved: camera.x !== 0 || camera.y !== 0 };
  }

  it('goes on with a click or a tap, even one that shakes a little', () => {
    expect(drag(0, 0, false)).toEqual({ went: [1], moved: false });
    expect(drag(3, 2, true)).toEqual({ went: [1], moved: false });
  });

  it('goes on and back with a swipe', () => {
    expect(drag(-120, 20, true)).toEqual({ went: [1], moved: false });
    expect(drag(120, -20, true)).toEqual({ went: [-1], moved: false });
    expect(drag(20, 200, true).went).toEqual([]);
  });

  it('looks around by dragging with a mouse', () => {
    expect(drag(-120, 20, false)).toEqual({ went: [], moved: true });
  });
});
