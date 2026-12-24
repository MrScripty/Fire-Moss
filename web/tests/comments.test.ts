import { PerspectiveCamera, Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import { readBackup, writeBackup } from '../src/lib/backup';
import { Board } from '../src/lib/board/board';
import { STOPPED, type GalleryItem, type Item, type NewItem } from '../src/lib/board/items';
import { besidePin, BUBBLE_WIDTH } from '../src/lib/comments/bubble';
import {
  boardToPart,
  contentBox,
  group,
  locate,
  momentAt,
  type Target,
} from '../src/lib/comments/place';
import { CommentStore } from '../src/lib/comments/store';
import { pieces } from '../src/lib/comments/text';
import {
  decodeAnchor,
  decodeThread,
  MAX_MESSAGES,
  MAX_TEXT,
  type Anchor,
} from '../src/lib/comments/thread';
import { caveat, moment, placeName } from '../src/lib/comments/words';
import { cameraAt, FIELD_OF_VIEW, project } from '../src/lib/models/view';

const HASH = 'a'.repeat(64);
const ana = { by: 'browser-a', name: 'Ana', color: '#b3203a' };
const ben = { by: 'browser-b', name: 'Ben', color: '#1f5f8b' };
const anywhere: Anchor = { kind: 'board', x: 5, y: 6, w: 0, h: 0 };
const place = { x: 5, y: 6 };

const sync = (from: Y.Doc, to: Y.Doc) => Y.applyUpdate(to, Y.encodeStateAsUpdate(from));

describe('the comments of a board', () => {
  it('keep both of two replies made at the same moment', () => {
    const [a, b] = [new Y.Doc(), new Y.Doc()];
    const [mine, theirs] = [new CommentStore(a), new CommentStore(b)];
    const id = mine.add(anywhere, place, '', ana, 'Too dark?');
    sync(a, b);
    mine.reply(id, ana, 'Maybe the shadows');
    theirs.reply(id, ben, 'I like it');
    sync(a, b);
    sync(b, a);
    const texts = mine.get(id)!.messages.map(({ text }) => text);
    expect(texts).toHaveLength(3);
    expect(texts[0]).toBe('Too dark?');
    expect(new Set(texts)).toEqual(new Set(['Too dark?', 'Maybe the shadows', 'I like it']));
    expect(theirs.get(id)!.messages.map(({ text }) => text)).toEqual(texts);
  });

  it('keep a reply that is sent while the comment is being deleted', () => {
    const [a, b] = [new Y.Doc(), new Y.Doc()];
    const [mine, theirs] = [new CommentStore(a), new CommentStore(b)];
    const id = mine.add(anywhere, place, '', ana, 'Never mind');
    sync(a, b);
    mine.remove(id, mine.get(id)!.messages[0]!.id);
    expect(mine.get(id)).toBeNull();
    theirs.reply(id, ben, 'No, you are right');
    sync(b, a);
    expect(mine.get(id)!.messages).toMatchObject([
      { name: 'Ana', deleted: true, text: '' },
      { name: 'Ben', deleted: false, text: 'No, you are right' },
    ]);
  });

  it('do not hold deleted words any more', () => {
    const doc = new Y.Doc();
    const store = new CommentStore(doc);
    const id = store.add(anywhere, place, '', ana, 'a secret word');
    store.remove(id, store.get(id)!.messages[0]!.id);
    expect(new TextDecoder().decode(Y.encodeStateAsUpdate(doc))).not.toContain('secret');
  });

  it('are resolved, and opened again by a reply', () => {
    const store = new CommentStore(new Y.Doc());
    const id = store.add(anywhere, place, '', ana, 'Check this');
    store.setResolved(id, { name: 'Ben', at: 1 });
    expect(store.get(id)!.resolved).toEqual({ name: 'Ben', at: 1 });
    store.reply(id, ana, 'Not quite');
    expect(store.get(id)!.resolved).toBeNull();
  });

  it('mark what was edited, and refuse what others would not read', () => {
    const store = new CommentStore(new Y.Doc());
    const id = store.add(anywhere, place, '', ana, 'one');
    const [first] = store.get(id)!.messages;
    store.edit(id, first!.id, 'two');
    expect(store.get(id)!.messages[0]).toMatchObject({ text: 'two', edited: true });
    for (let i = 1; i < MAX_MESSAGES; i += 1) store.reply(id, ben, `${i}`);
    expect(() => store.reply(id, ben, 'one more')).toThrow('at most');
    expect(store.get(id)!.messages).toHaveLength(MAX_MESSAGES);
  });

  it('report which threads changed', () => {
    const store = new CommentStore(new Y.Doc());
    const seen: string[][] = [];
    store.onChange((ids) => seen.push([...ids]));
    const id = store.add(anywhere, place, '', ana, 'one');
    store.reply(id, ben, 'two');
    store.edit(id, store.get(id)!.messages[1]!.id, 'three');
    expect(seen).toEqual([[id], [id], [id]]);
  });

  it('are untouched by undo and redo, also when both happened in one change', () => {
    const board = new Board();
    const store = new CommentStore(board.doc);
    const note: NewItem = {
      ...{ type: 'note', tone: 'sun', text: '', x: 0, y: 0, w: 10, h: 10 },
    };
    const item = board.add(note);
    board.checkpoint();
    const on: Anchor = { kind: 'point', item, asset: null, area: { x: 0, y: 0, w: 0, h: 0 } };
    const id = store.add(on, place, 'a note', ana, 'Look');
    // Deleting an item writes down where its comments were, in the same change.
    board.leaving = (ids) => {
      expect([...ids]).toEqual([item]);
      expect(board.get(item)).not.toBeNull();
      store.leaveAt(id, { x: 70, y: 80 });
    };
    board.remove([item]);
    expect(store.get(id)).toMatchObject({ place: { x: 70, y: 80 } });
    board.undo.undo();
    expect(board.get(item)).not.toBeNull();
    expect(store.get(id)).toMatchObject({ anchor: { item }, place: { x: 70, y: 80 } });
    board.undo.undo();
    expect(board.get(item)).toBeNull();
    expect(store.get(id)!.messages[0]!.text).toBe('Look');
    board.undo.redo();
    expect(store.get(id)).not.toBeNull();
  });

  it('travel in saved copies', async () => {
    const doc = new Y.Doc();
    const id = new CommentStore(doc).add(anywhere, place, '', ana, 'Keep me');
    const { document } = await readBackup(writeBackup(doc, []));
    const restored = new Y.Doc();
    Y.applyUpdate(restored, document);
    expect(new CommentStore(restored).get(id)).toMatchObject({ messages: [{ text: 'Keep me' }] });
  });
});

describe('reading comments that anyone can write', () => {
  const message = { id: 'm', by: 'x', name: 'Ana', color: '#112233', text: 'Hi', at: 5 };

  function entry(fields: object, messages: (object | string)[] = [message]): unknown {
    const map = new Y.Doc().getMap('comments');
    const thread = new Y.Map<unknown>(
      Object.entries({
        anchor: { kind: 'board', x: 1, y: 2, w: 0, h: 0 },
        place,
        about: '',
        ...fields,
      }),
    );
    const list = messages.map((one) =>
      typeof one === 'object' ? new Y.Map<unknown>(Object.entries(one)) : one,
    );
    if (!('messages' in fields)) thread.set('messages', Y.Array.from(list));
    map.set('t', thread);
    return map.get('t');
  }

  it('accepts what the app writes', () => {
    expect(decodeThread('t', entry({}))).toMatchObject({
      anchor: { kind: 'board', x: 1, y: 2 },
      messages: [{ text: 'Hi', edited: false, deleted: false }],
      resolved: null,
    });
  });

  it('ignores threads that are damaged', () => {
    for (const bad of [
      { place: null },
      { place: { x: 1, y: Infinity } },
      { messages: 'hello' },
      { messages: null },
    ]) {
      expect(decodeThread('t', entry(bad))).toBeNull();
    }
    for (const bad of [null, 'text', 7, {}, new Y.Array()]) {
      expect(decodeThread('t', bad)).toBeNull();
    }
  });

  it('ignores single messages that are damaged, and keeps the rest', () => {
    const bad = [
      { ...message, id: 'a', color: 'red;background:url(x)' },
      { ...message, id: 'b', name: 'n'.repeat(41) },
      { ...message, id: 'c', text: 'x'.repeat(MAX_TEXT + 1) },
      { ...message, id: 'd', text: { toString: 1 } },
      { ...message, id: 'e', at: -1 },
      { ...message, id: 'f', text: '  ' },
      'just words',
      // The same id twice.
      { ...message, text: 'again' },
    ];
    const thread = decodeThread('t', entry({}, [message, ...bad]));
    expect(thread!.messages.map(({ text }) => text)).toEqual(['Hi']);
  });

  it('shows places it does not know where the comment was made', () => {
    const later = { anchor: { kind: 'hologram', item: 'i', depth: 4 }, place: { x: 8, y: 9 } };
    expect(decodeThread('t', entry(later))!.anchor).toEqual({
      kind: 'board',
      x: 8,
      y: 9,
      w: 0,
      h: 0,
    });
  });

  it('checks every kind of place', () => {
    const area = { x: 0.1, y: 0.2, w: 0.3, h: 0 };
    const view = { yaw: 1, pitch: 0.5, distance: 1 };
    const good = [
      { kind: 'point', item: 'i', asset: HASH, area },
      { kind: 'time', item: 'i', asset: HASH, time: 4, area: null },
      { kind: 'spot', item: 'i', asset: HASH, x: 1, y: 2, z: 3, view },
      { kind: 'cell', item: 'i', asset: null, cell: 'B3' },
    ];
    for (const anchor of good) expect(decodeAnchor(anchor)).toEqual(anchor);
    for (const bad of [
      { ...good[0], item: 5 },
      { ...good[0], area: { ...area, x: -1 } },
      { ...good[0], area: { ...area, w: NaN } },
      { ...good[1], time: -3 },
      { ...good[2], z: '3' },
      { ...good[2], view: { ...view, pitch: 3 } },
      { ...good[3], cell: 'AA1' },
      { ...good[3], cell: 'A0' },
    ]) {
      expect(decodeAnchor(bad)).toBeNull();
    }
    expect(decodeAnchor({ ...good[0], asset: '../secret' })).toMatchObject({ asset: null });
  });
});

const base = { id: 'i', x: 100, y: 200, w: 400, h: 300, z: 0 };
const file = { asset: HASH, name: 'f', bytes: 1, gallery: null, slot: 0, versions: [] };
const image: Item = { ...base, ...file, type: 'image', mime: 'image/png' };
const video: Item = { ...base, ...file, type: 'video', mime: 'video/webm', playback: STOPPED };
const sheet: Item = {
  ...{ ...base, type: 'note', tone: 'paper', text: '', view: 'sheet', cells: {} },
  ...{ rows: 20, columns: 4 },
};

function target(item: Item, more: Partial<Target> = {}): Target {
  return { item, gallery: null, inside: {}, galleryInside: {}, current: null, view: null, ...more };
}

function gallery(members: Item[], kind: GalleryItem['kind']): GalleryItem {
  const all = members as GalleryItem['members'];
  return { ...base, id: 'g', type: 'gallery', kind, current: 'i', members: all };
}

describe('where comments are', () => {
  const on = (area: object): Anchor => ({
    ...{ kind: 'point', item: 'i', asset: HASH },
    area: { x: 0, y: 0, w: 0, h: 0, ...area },
  });

  it('moves and scales with the item', () => {
    const anchor = on({ x: 0.25, y: 0.5 });
    expect(locate(anchor, place, target(image))).toMatchObject({ x: 200, y: 350, tucked: false });
    const moved = { ...image, x: 0, y: 0, w: 800, h: 600 };
    expect(locate(anchor, place, target(moved))).toMatchObject({ x: 200, y: 300 });
  });

  it('goes from a place on the board to a part of an item and back', () => {
    for (const some of [target(image), target(video, { inside: { aspect: 2 } })]) {
      const area = { x: 150, y: 260, w: 80, h: 40 };
      const spot = locate(on(boardToPart(area, some)), place, some);
      for (const side of ['x', 'y', 'w', 'h'] as const) {
        expect(spot.area![side]).toBeCloseTo(area[side], 6);
      }
      // The pin stands at the top right corner.
      expect([spot.x, spot.y]).toEqual([expect.closeTo(230), expect.closeTo(260)]);
    }
  });

  it('keeps an area inside the picture', () => {
    const part = boardToPart({ x: 0, y: 350, w: 300, h: 900 }, target(image));
    expect(part).toEqual({ x: 0, y: 0.5, w: 0.5, h: 0.5 });
  });

  it('stays on the picture in a gallery, which leaves bars beside it', () => {
    const shown = gallery([image], 'image');
    const some = target(image, { gallery: shown, current: 'i', inside: { aspect: 1 } });
    // 398 by 260 are left, so a square picture is 260 wide and in the middle.
    expect(contentBox(some)).toEqual({ x: 170, y: 201, w: 260, h: 260 });
    expect(locate(on({ x: 1, y: 1 }), place, some)).toMatchObject({ x: 430, y: 461 });
  });

  it('fits a later version of another shape into the place of the first', () => {
    const version = {
      id: 'v',
      at: 0,
      by: '',
      remark: '',
      again: null,
      asset: HASH,
      name: 'f',
      bytes: 1,
    };
    const later = { ...image, versions: [version, { ...version, id: 'w' }] } as Item;
    const some = target(later, { inside: { aspect: 1 } });
    expect(contentBox(some)).toEqual({ x: 150, y: 200, w: 300, h: 300 });
  });

  it('gathers files that are not on show at the corner of their gallery', () => {
    const some = target(image, { gallery: gallery([image], 'image'), current: 'other' });
    expect(locate(on({}), place, some)).toMatchObject({ x: 486, y: 214, tucked: true });
  });

  it('does not slide along a note that grows with its text', () => {
    const note = { ...sheet, view: 'text' } as Item;
    const anchor = on(boardToPart({ x: 120, y: 260, w: 0, h: 0 }, target(note)));
    expect(locate(anchor, place, target({ ...note, h: 900 }))).toMatchObject({ y: 260 });
    // One that became too small for it keeps the pin on its edge.
    expect(locate(anchor, place, target({ ...note, h: 30 }))).toMatchObject({ y: 230 });
  });

  it('falls back to the last known place when the item is gone', () => {
    expect(locate(on({}), { x: 7, y: 8 }, null)).toMatchObject({ x: 7, y: 8, area: null });
  });

  it('finds moments on the line of a clip and back', () => {
    const track = { x: 50, y: 278, w: 212, duration: 20 };
    const some = target(video, { inside: { track } });
    const at = (time: number): Anchor => ({
      ...{ kind: 'time', item: 'i', asset: HASH, area: null },
      time,
    });
    expect(locate(at(0), place, some)).toMatchObject({ x: 156, y: 478, onTrack: true });
    expect(locate(at(10), place, some)).toMatchObject({ x: 256 });
    expect(locate(at(99), place, some)).toMatchObject({ x: 356 });
    expect(momentAt({ x: 256, y: 470 }, some)).toBe(10);
    expect(momentAt({ x: 151, y: 478 }, some)).toBe(0);
    expect(momentAt({ x: 256, y: 400 }, some)).toBeNull();
  });

  it('follows cells while a spreadsheet scrolls', () => {
    const cells = { head: 34, row: 24, column: 91.5, top: 0 };
    const at = (cell: string): Anchor => ({ kind: 'cell', item: 'i', asset: null, cell });
    const some = (y: number) => target(sheet, { inside: { cells, scroll: { x: 0, y } } });
    // The right end of B3: 1 for the edge, the numbers and two columns; the letters and two rows.
    expect(locate(at('B3'), place, some(0))).toMatchObject({ x: 318, y: 273, tucked: false });
    expect(locate(at('B3'), place, some(24))).toMatchObject({ y: 249, tucked: false });
    expect(locate(at('B3'), place, some(200))).toMatchObject({ y: 225, tucked: true });
    expect(locate(at('A20'), place, some(0)).tucked).toBe(true);
    expect(locate(at('Z9'), place, some(0)).tucked).toBe(true);
  });

  it('finds spots on a model exactly where the picture shows them', () => {
    const bounds = { center: { x: 10, y: -4, z: 2 }, radius: 3 };
    for (const [view, aspect] of [
      [{ yaw: 0, pitch: 0, distance: 1 }, 1.2],
      [{ yaw: 0.6, pitch: 0.35, distance: 1.3 }, 1.2],
      [{ yaw: -2.4, pitch: -1.1, distance: 0.7 }, 0.5],
    ] as const) {
      const { x, y, z } = cameraAt(view, bounds.radius, aspect);
      const camera = new PerspectiveCamera(FIELD_OF_VIEW, aspect);
      camera.position.set(x, y, z);
      camera.lookAt(0, 0, 0);
      camera.updateMatrixWorld();
      for (const spot of [
        { x: 11, y: -3, z: 2.5 },
        { x: 8, y: -5, z: 1 },
      ]) {
        const { center } = bounds;
        const expected = new Vector3(
          spot.x - center.x,
          spot.y - center.y,
          spot.z - center.z,
        ).project(camera);
        const found = project(spot, bounds, view, aspect)!;
        expect(found.x).toBeCloseTo((expected.x + 1) / 2, 9);
        expect(found.y).toBeCloseTo((1 - expected.y) / 2, 9);
      }
    }
    const behind = { x: 10, y: -4, z: 2000 };
    expect(project(behind, bounds, { yaw: 0, pitch: 0, distance: 1 }, 1)).toBeNull();
  });
});

describe('pins', () => {
  it('are put together only when they would cover each other', () => {
    const pins = [
      { x: 0, y: 0 },
      { x: 15, y: 0 },
      { x: 100, y: 0 },
    ];
    expect(group(pins, 1, 20).map(({ pins: { length } }) => length)).toEqual([2, 1]);
    expect(group(pins, 2, 20)).toHaveLength(3);
    expect(group(pins, 0.1, 20)).toHaveLength(1);
  });

  it('leave none out, whatever the zoom', () => {
    const pins = Array.from({ length: 300 }, (_, i) => ({ x: (i * 37) % 900, y: (i * 91) % 700 }));
    for (const zoom of [0.05, 0.5, 8]) {
      const groups = group(pins, zoom, 20);
      expect(groups.flatMap((one) => one.pins)).toHaveLength(300);
      for (const [i, a] of groups.entries()) {
        for (const b of groups.slice(i + 1)) {
          expect(Math.hypot(a.x - b.x, a.y - b.y) * zoom).toBeGreaterThanOrEqual(20 - 1e-6);
        }
      }
    }
  });

  it('have their bubble beside the marked area, not over it', () => {
    const view = { width: 1280, height: 800 };
    expect(besidePin({ x: 500, y: 300 }, 200, view, 300).x).toBeGreaterThan(500);
    expect(besidePin({ x: 1100, y: 300 }, 200, view, 800).x + BUBBLE_WIDTH).toBeLessThan(800);
  });

  it('have their bubble inside the view', () => {
    const view = { width: 1280, height: 800 };
    for (const x of [-50, 0, 640, 1270, 2000]) {
      for (const y of [-50, 400, 900]) {
        const at = besidePin({ x, y }, 300, view);
        expect(at.x).toBeGreaterThanOrEqual(0);
        expect(at.x + BUBBLE_WIDTH).toBeLessThanOrEqual(view.width);
        expect(at.y).toBeGreaterThanOrEqual(0);
        expect(at.y + 300).toBeLessThanOrEqual(view.height);
      }
    }
  });
});

describe('the words of comments', () => {
  it('have links that can be clicked, and only safe ones', () => {
    expect(pieces('See https://example.org/a?b=1, or not')).toEqual([
      { text: 'See ' },
      { text: 'https://example.org/a?b=1', href: 'https://example.org/a?b=1' },
      { text: ', or not' },
    ]);
    for (const text of ['javascript:alert(1)', 'data:text/html,hi', '<b>x</b>\n\nfile:///etc']) {
      expect(pieces(text)).toEqual([{ text }]);
    }
  });

  it('tell moments apart that are close together', () => {
    expect([0, 1.24, 59.96, 61.5, 600].map(moment)).toEqual([
      ...['0:00.0', '0:01.2', '1:00.0', '1:01.5', '10:00.0'],
    ]);
  });

  it('say when the file or the place has changed since', () => {
    const store = new CommentStore(new Y.Doc());
    const thread = (anchor: Anchor) => store.get(store.add(anchor, place, 'photo.png', ana, 'Hm'))!;
    const area = { x: 0, y: 0, w: 0, h: 0 };
    const onImage = thread({ kind: 'point', item: 'i', asset: HASH, area });
    expect(caveat(onImage, image)).toBeNull();
    expect(caveat(onImage, { ...image, asset: 'b'.repeat(64) } as Item)).toMatch('earlier version');
    expect(caveat(onImage, null)).toMatch('photo.png, which is no longer on the board');
    const onCell = thread({ kind: 'cell', item: 'i', asset: null, cell: 'D20' });
    expect(caveat(onCell, sheet)).toBeNull();
    expect(caveat(onCell, { ...sheet, rows: 19 } as Item)).toMatch('removed');
    expect(caveat(onCell, { ...sheet, view: 'text' } as Item)).toMatch('turned into text');
    expect(placeName(onCell.anchor, sheet, '')).toBe('Cell D20');
    const wiring = { id: 'a', type: 'area', title: 'Wiring', tone: 'moss', order: 1 };
    const onArea: Anchor = {
      kind: 'point',
      item: 'a',
      asset: null,
      area: { x: 1, y: 0, w: 0, h: 0 },
    };
    expect(placeName(onArea, wiring as unknown as Item, '')).toBe('“Wiring”');
    expect(placeName(onArea, { ...wiring, title: '' } as unknown as Item, '')).toBe(
      'An untitled area',
    );
  });
});
