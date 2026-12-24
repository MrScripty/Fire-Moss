import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as Y from 'yjs';
import { Board } from '../src/lib/board/board';
import type { FileLike, NewItem } from '../src/lib/board/items';
import { CommentStore } from '../src/lib/comments/store';
import { isOwner } from '../src/lib/history/db';
import { Maker } from '../src/lib/history/maker';
import {
  decodeMoment,
  encodeMoment,
  holdsOf,
  MAX_AUTOMATIC,
  MAX_NAMED,
  outdated,
  type Moment,
} from '../src/lib/history/moment';
import { capture, fingerprint, isMomentFile, pack, unpack } from '../src/lib/history/pack';
import { bringBack, differenceOf } from '../src/lib/history/restore';
import { EVERY_MS, isDrastic, isDue } from '../src/lib/history/rhythm';
import { HistoryStore } from '../src/lib/history/store';
import { rewrite } from '../src/lib/history/stored';
import { noteMove } from '../src/lib/storage';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const NOON = Date.UTC(2026, 11, 24, 12);

const note = (text = 'hello', x = 0): NewItem => ({
  ...{ type: 'note', tone: 'moss', text, x, y: 0, w: 200, h: 100 },
});
const hash = (n: number) => n.toString(16).padStart(8, '0').repeat(8);
const picture = (n: number, x = 0): NewItem => ({
  ...{ type: 'image', mime: 'image/png', asset: hash(n), name: `${n}.png`, bytes: 10 },
  ...{ x, y: 0, w: 100, h: 80 },
});
const box = (x: number): NewItem => ({
  ...{ type: 'shape', shape: 'rectangle', color: '#112233', size: 2, x, y: 0, w: 100, h: 100 },
  ...{ flipX: false, flipY: false, text: '' },
});

/** The board as it was, by way of the file that is stored and sent. */
async function momentOf(board: Board): Promise<Board> {
  const id = crypto.randomUUID();
  const file = new Blob([await pack(id, capture(board.doc).document)]);
  return new Board(await unpack(file, id), true);
}

function restore(live: Board, past: Board, chosen: string[] | null = null) {
  const known = new Set(live.ids());
  return bringBack({ live, past, chosen: chosen && new Set(chosen), known });
}

/** What everyone would see, without the order of things in memory. */
const contents = (board: Board) =>
  Object.fromEntries(board.ids().map((id) => [id, board.resolved(id)]));

function connect(a: Y.Doc, b: Y.Doc) {
  Y.applyUpdate(b, Y.encodeStateAsUpdate(a));
  Y.applyUpdate(a, Y.encodeStateAsUpdate(b));
}

describe('bringing a board back', () => {
  it('restores text, sheets, labels, galleries, connections and files', async () => {
    const board = new Board();
    const words = board.add(note('# Plan\nfirst 🌿 line'));
    const sheet = board.add(note('', 400));
    board.setNoteView(sheet, 'sheet');
    board.setCells(sheet, { A1: '2', B1: '=A1*2' });
    const [left, right] = [board.add(box(0)), board.add(box(500))];
    board.textOf(left)!.insert(0, 'Start');
    const arrow = board.add({
      ...{ type: 'shape', shape: 'arrow', color: '#112233', size: 2, x: 0, y: 0, w: 1, h: 1 },
      ...{ flipX: false, flipY: false, from: left, to: right },
    });
    const [one, two] = [board.add(picture(1)), board.add(picture(2))];
    const gallery = board.collect(one, [two])!;
    const before = contents(board);
    const past = await momentOf(board);
    expect(contents(past)).toEqual(before);

    board.replaceText(words, 0, '# Plan');
    board.setCells(sheet, { A1: '9', B1: '', C3: 'new' });
    board.update([[right, { x: 900 }]]);
    board.remove([left, gallery]);
    const later = board.add(note('came later'));
    restore(board, past);

    expect(contents(board)).toEqual(before);
    expect(board.get(later)).toBeNull();
    // Shared again, so that people can go on writing in them together.
    expect(board.textOf(words)).toBeInstanceOf(Y.Text);
    board.appendText(words, '!');
    board.setCells(sheet, { A1: '3' });
    expect(board.get(sheet)).toMatchObject({ cells: { A1: '3', B1: '=A1*2' } });
    expect(board.resolved(arrow)).toMatchObject({ from: left, to: right });
  });

  it('is taken back by undo in one step, and by redo again', async () => {
    const board = new Board();
    const [a, b] = [board.add(note('first')), board.add(picture(1))];
    const past = await momentOf(board);
    board.remove([a]);
    board.update([[b, { x: 700 }]]);
    const c = board.add(note('third'));
    const messy = contents(board);
    restore(board, past);
    const restored = contents(board);
    expect(Object.keys(restored).sort()).toEqual([a, b].sort());
    board.undo.undo();
    expect(contents(board)).toEqual(messy);
    expect(board.get(c)).toMatchObject({ text: 'third' });
    board.undo.redo();
    expect(contents(board)).toEqual(restored);
  });

  it('merges with what others do at the same moment', async () => {
    const [mine, theirs] = [new Board(), new Board()];
    const id = mine.add(note('The quick brown fox'));
    const other = mine.add(note('untouched'));
    connect(mine.doc, theirs.doc);
    const past = await momentOf(mine);
    mine.replaceText(id, 4, 'slow!');
    connect(mine.doc, theirs.doc);

    restore(mine, past);
    theirs.appendText(id, ' jumps');
    const added = theirs.add(note('meanwhile'));
    theirs.update([[other, { x: 50 }]]);
    connect(mine.doc, theirs.doc);

    expect(mine.get(id)).toMatchObject({ text: 'The quick brown fox jumps' });
    expect(contents(mine)).toEqual(contents(theirs));
    expect(mine.get(added)).toMatchObject({ text: 'meanwhile' });
    expect(mine.get(other)).toMatchObject({ x: 50 });
  });

  it('does not remove what others added after the decision', async () => {
    const board = new Board();
    board.add(note());
    const past = await momentOf(board);
    const known = new Set(board.ids());
    const late = board.add(note('late'));
    expect(bringBack({ live: board, past, chosen: null, known }).removed).toBe(0);
    expect(board.get(late)).not.toBeNull();
  });

  it('brings back only what was picked, with the files of a gallery', async () => {
    const board = new Board();
    const [one, two] = [board.add(picture(1)), board.add(picture(2))];
    const gallery = board.collect(one, [two])!;
    const other = board.add(note('stays deleted'));
    const past = await momentOf(board);
    board.remove(board.ids());
    const later = board.add(note('later'));
    restore(board, past, [gallery]);
    expect(board.resolved(gallery)).toMatchObject({ members: [{ id: one }, { id: two }] });
    expect(board.get(other)).toBeNull();
    expect(board.get(later)).not.toBeNull();
  });

  it('connects lines again that were left loose by the deletion', async () => {
    const board = new Board();
    const [left, right] = [board.add(box(0)), board.add(box(500))];
    const line = () =>
      board.add({
        ...{ type: 'shape', shape: 'line', color: '#112233', size: 2, x: 0, y: 0, w: 1, h: 1 },
        ...{ flipX: false, flipY: false, from: left, to: right },
      });
    const [kept, moved] = [line(), line()];
    const past = await momentOf(board);
    board.remove([left]);
    board.update([[moved, { y: 300, to: null }]]);
    restore(board, past, [left]);
    expect(board.get(kept)).toMatchObject({ from: left, to: right });
    expect(board.get(moved)).toMatchObject({ from: null });
  });

  it('leaves a line where it was when what it held on to does not come back', async () => {
    const board = new Board();
    const [left, right] = [board.add(box(0)), board.add(box(500))];
    const line = board.add({
      ...{ type: 'shape', shape: 'line', color: '#112233', size: 2, x: 0, y: 0, w: 1, h: 1 },
      ...{ flipX: false, flipY: false, from: left, to: right },
    });
    const seen = board.resolved(line)!;
    const past = await momentOf(board);
    board.remove([left, right, line]);
    restore(board, past, [line]);
    const { x, y, w, h } = seen;
    expect(board.get(line)).toMatchObject({ x, y, w, h, from: null, to: null });
  });

  it('keeps fields it does not know, and versions that were added since', async () => {
    const board = new Board();
    const id = board.add(picture(1));
    const entry = board.doc.getMap<Y.Map<unknown>>('items').get(id)!;
    entry.set('version:a', { asset: hash(1), name: 'first' });
    entry.set('later', { nested: [1, { deep: true }] });
    const past = await momentOf(board);
    entry.set('version:b', { asset: hash(2), name: 'second' });
    entry.set('asset', hash(2));
    entry.delete('later');
    restore(board, past);
    expect(entry.toJSON()).toMatchObject({
      asset: hash(1),
      later: { nested: [1, { deep: true }] },
      'version:a': { name: 'first' },
      'version:b': { name: 'second' },
    });
    board.remove([id]);
    restore(board, past);
    expect(board.doc.getMap<Y.Map<unknown>>('items').get(id)!.get('version:a')).toEqual({
      asset: hash(1),
      name: 'first',
    });
  });

  it('goes back to the version on show, and keeps those added since', async () => {
    const board = new Board();
    board.author = 'Ana';
    const id = board.add(picture(1));
    const file = (n: number) => ({ asset: hash(n), name: `${n}.png`, bytes: n, mime: 'image/png' });
    board.addVersion(id, file(2));
    const past = await momentOf(board);
    const versions = () => (board.get(id) as FileLike).versions.map(({ name }) => name);
    const difference = () => differenceOf(past.resolved(id)!, board, past);
    expect(difference()).toBeNull();
    board.addVersion(id, file(3));
    expect(difference()).toBe('changed');
    restore(board, past);
    expect(board.get(id)).toMatchObject(file(2));
    expect(versions()).toEqual(['1.png', '3.png', '2.png']);
    // Nothing is left to bring back, though there is a version more than then.
    expect(difference()).toBeNull();
    board.undo.undo();
    expect(versions()).toEqual(['1.png', '2.png', '3.png']);
    board.remove([id]);
    restore(board, past);
    expect(versions()).toEqual(['1.png', '2.png']);
  });

  it('never mixes a file with one that is added at the same moment', async () => {
    for (let round = 0; round < 12; round += 1) {
      const [a, b] = [new Board(), new Board()];
      const id = a.add(picture(1));
      const past = await momentOf(a);
      const file = (n: number, name: string) => ({ asset: hash(n), name, bytes: n });
      // Has the same name and size as before, so only the content goes back.
      a.addVersion(id, { ...file(2, '1.png'), bytes: 10, mime: 'image/png' });
      connect(a.doc, b.doc);
      restore(a, past);
      b.addVersion(id, { ...file(3, 'other.jpg'), mime: 'image/jpeg' });
      connect(a.doc, b.doc);
      const now = a.get(id) as FileLike;
      expect(now).toEqual(b.get(id));
      const names: Record<string, string> = { [hash(1)]: '1.png', [hash(3)]: 'other.jpg' };
      expect(now.name).toBe(names[now.asset]);
      expect(now.versions).toHaveLength(3);
    }
  });

  it('does not start clips, and lets one that plays go on', async () => {
    const board = new Board();
    const clip = (): NewItem => ({
      ...{ type: 'audio', mime: 'audio/mpeg', asset: hash(3), name: 'a.mp3', bytes: 9 },
      ...{ x: 0, y: 0, w: 300, h: 90, playback: { playing: true, position: 5, at: 1000 } },
    });
    const [gone, plays] = [board.add(clip()), board.add(clip())];
    const past = await momentOf(board);
    expect(past.get(gone)).toMatchObject({ playback: { playing: false, position: 0 } });
    board.remove([gone]);
    restore(board, past);
    expect(board.get(gone)).toMatchObject({ playback: { playing: false } });
    expect(board.get(plays)).toMatchObject({ playback: { playing: true, position: 5 } });
  });

  it('leaves comments, the title, the background and shared screens alone', async () => {
    const board = new Board();
    const id = board.add(note());
    board.setTitle('Before');
    const past = await momentOf(board);
    board.setTitle('After');
    board.setBackdrop('grid');
    const comments = new CommentStore(board.doc);
    const author = { by: 'me', name: 'Ana', color: '#112233' };
    const thread = comments.add(
      { kind: 'item', item: id } as never,
      { x: 1, y: 2 },
      'a note',
      author,
      'Keep this',
    );
    const screen = board.addTransient({ type: 'screen', owner: 'me', x: 0, y: 0, w: 9, h: 9 });
    restore(board, past);
    expect(board.title).toBe('After');
    expect(board.backdrop).toBe('grid');
    expect(board.doc.getMap<Y.Map<unknown>>('comments').has(thread)).toBe(true);
    expect(board.get(screen)).not.toBeNull();
    expect(past.ids()).toEqual([id]);
  });

  it('leaves alone what this version of the app cannot read', async () => {
    const board = new Board();
    const items = board.doc.getMap<Y.Map<unknown>>('items');
    items.set('future', new Y.Map(Object.entries({ type: 'hologram', x: 1 })));
    const past = await momentOf(board);
    items.set('newer', new Y.Map(Object.entries({ type: 'hologram', x: 2 })));
    items.get('future')!.set('x', 5);
    restore(board, past);
    expect(items.get('newer')!.get('x')).toBe(2);
    expect(items.get('future')!.get('x')).toBe(5);
  });

  it('changes nothing in the past while it is looked at', async () => {
    const board = new Board();
    const id = board.add(note('as it was'));
    const past = await momentOf(board);
    past.remove([id]);
    past.appendText(id, '!');
    past.setCells(id, { A1: 'x' });
    expect(past.get(id)).toMatchObject({ text: 'as it was', cells: {} });
  });
});

describe('text that changes back', () => {
  it.each([
    ['abc', 'abc'],
    ['', 'new'],
    ['old', ''],
    ['aaa', 'aa'],
    ['one two', 'one 2 two'],
    ['a 🌿 b', 'a 🌳 b'],
    ['🌿🌿', '🌿'],
    ['🌿', '🌿🌿'],
    ['x🌳', 'x🌿🌳'],
  ])('turns %j into %j', (from, to) => {
    const text = new Y.Doc().getText();
    text.insert(0, from);
    rewrite(text, to);
    expect(text.toString()).toBe(to);
  });
});

describe('what happened since', () => {
  it('tells deleted from changed, and not from playing or turning', async () => {
    const board = new Board();
    const [gone, edited, same, model] = [
      board.add(note()),
      board.add(note()),
      board.add(note()),
      board.add({
        ...{ type: 'model', format: 'glb', asset: hash(4), name: 'a.glb', bytes: 9 },
        ...{ x: 0, y: 0, w: 90, h: 90, yaw: 0, pitch: 0, distance: 1 },
      }),
    ];
    const [one, two, three] = [1, 2, 3].map((n) => board.add(picture(n)));
    const gallery = board.collect(one!, [two!, three!])!;
    const past = await momentOf(board);
    const differences = () =>
      [gone, edited, same, model, gallery].map((id) => {
        return differenceOf(past.resolved(id)!, board, past);
      });
    board.setModelView(model, { yaw: 2, pitch: 0, distance: 1 });
    board.turnTo(gallery, two!);
    expect(differences()).toEqual([null, null, null, null, null]);
    board.remove([gone]);
    board.appendText(edited, '!');
    board.takeOut(gallery, [three!]);
    expect(differences()).toEqual(['deleted', 'changed', null, null, 'changed']);
  });
});

describe('the file of a moment', () => {
  const gzip = async (data: BlobPart) =>
    new Response(
      new Blob([data]).stream().pipeThrough(new CompressionStream('gzip')),
    ).arrayBuffer();
  const id = crypto.randomUUID();

  it('is the same for the same contents, whoever wrote them and in whatever order', async () => {
    const [a, b] = [new Board(), new Board()];
    const [first, second] = [crypto.randomUUID(), crypto.randomUUID()];
    a.add(note('one'), first);
    connect(a.doc, b.doc);
    b.add(note('two'), second);
    b.appendText(first, 'x');
    b.replaceText(first, 3, 'x');
    connect(a.doc, b.doc);
    const prints = await Promise.all([a, b].map(({ doc }) => fingerprint(capture(doc).document)));
    expect(prints[0]).toBe(prints[1]);
    a.setPlayback(first, { playing: true, position: 1, at: 1 });
    expect(await fingerprint(capture(a.doc).document)).toBe(prints[0]);
    a.appendText(first, '!');
    expect(await fingerprint(capture(a.doc).document)).not.toBe(prints[0]);
  });

  it('leaves out what was deleted and what is not an item', () => {
    const board = new Board();
    const secret = board.add(note('a secret that was deleted'));
    board.add(note('visible'));
    board.remove([secret]);
    new HistoryStore(board.doc).add(moment({}), [hash(9)]);
    const words = new TextDecoder().decode(capture(board.doc).document);
    expect(words).toContain('visible');
    expect(words).not.toContain('secret');
    expect(words).not.toContain('history');
  });

  it('names every file at any depth, once', () => {
    const board = new Board();
    const item = board.add(picture(1));
    board.add(picture(1));
    const entry = board.doc.getMap<Y.Map<unknown>>('items').get(item)!;
    entry.set('version:x', { asset: hash(2) });
    entry.set('list', Y.Array.from([{ asset: hash(3) }]));
    entry.set('map', new Y.Map([['asset', hash(4)]]));
    entry.set('plain', [{ deep: [{ asset: hash(5) }] }]);
    entry.set('other', hash(6));
    expect(capture(board.doc).files.sort()).toEqual([1, 2, 3, 4, 5].map(hash));
  });

  it('is refused when it is damaged, someone else’s, or not one at all', async () => {
    const board = new Board();
    board.add(note());
    const good = new Blob([await pack(id, capture(board.doc).document)]);
    await expect(unpack(good, id)).resolves.toBeInstanceOf(Y.Doc);
    const bytes = new Uint8Array(await good.arrayBuffer());
    const flipped = bytes.slice();
    flipped[70]! ^= 0xff;
    const bad = [
      new Blob([bytes.slice(0, -12)]),
      new Blob([flipped]),
      new Blob([]),
      new Blob(['FIREMOSSMOMENT1', id]),
      new Blob(['FIREMOSSMOMENT1', id, await gzip('not a document')]),
      new Blob([bytes.slice(1)]),
    ];
    for (const file of bad) await expect(unpack(file, id)).rejects.toThrow('damaged');
    await expect(unpack(good, crypto.randomUUID())).rejects.toThrow('damaged');
    expect(await isMomentFile(new Blob([new Uint8Array(100)]), id)).toBe(false);
  });

  it('is refused while it unpacks to more than a board holds', async () => {
    // 2 GB of zeros, of which only the start may ever be in memory.
    const megabyte = new Uint8Array(1024 * 1024);
    let sent = 0;
    const zeros = new ReadableStream<Uint8Array<ArrayBuffer>>({
      pull(controller) {
        sent += 1;
        if (sent > 256) controller.close();
        else controller.enqueue(megabyte);
      },
    });
    const bomb = await new Response(zeros.pipeThrough(new CompressionStream('gzip'))).arrayBuffer();
    expect(bomb.byteLength).toBeLessThan(1024 * 1024);
    await expect(unpack(new Blob(['FIREMOSSMOMENT1', id, bomb]), id)).rejects.toMatchObject({
      cause: { message: expect.stringContaining('more than a board') },
    });
  });

  it('is refused when it claims to have millions of parts', async () => {
    const parts = new Uint8Array(4_000_010).fill(0);
    // One author, 2,000,000 parts, author 1.
    parts.set([1, 0x80, 0x89, 0x7a, 1, 0]);
    const file = new Blob(['FIREMOSSMOMENT1', id, await gzip(parts)]);
    await expect(unpack(file, id)).rejects.toMatchObject({
      cause: { message: expect.stringContaining('not written by') },
    });
  });

  it('shows what is left when some of it makes no sense', async () => {
    const doc = new Y.Doc();
    doc.clientID = 1;
    const items = doc.getMap<unknown>('items');
    doc.transact(() => {
      let deep: Y.Map<unknown> = new Y.Map();
      // Made from the outside in, as making it whole first is too deep for Yjs itself.
      items.set('deep', deep);
      for (let i = 0; i < 3000; i += 1) {
        const inner = new Y.Map<unknown>();
        deep.set('text', inner);
        deep = inner;
      }
      items.set('number', 7);
      items.set('huge', new Y.Map(Object.entries({ type: 'note', x: Infinity, y: 0 })));
      items.set(
        'good',
        new Y.Map<unknown>(
          Object.entries({
            type: 'image',
            mime: 'image/png',
            asset: hash(1),
            name: 'a',
            bytes: 1,
          }).concat(Object.entries({ x: 0, y: 0, w: 10, h: 10 }) as never),
        ),
      );
    });
    const update = Y.encodeStateAsUpdate(doc) as Uint8Array<ArrayBuffer>;
    const file = new Blob(['FIREMOSSMOMENT1', id, await gzip(update)]);
    const past = new Board(await unpack(file, id), true);
    const board = new Board();
    restore(board, past);
    expect(board.ids()).toEqual(['good']);
    expect(capture(past.doc).ids.size).toBeGreaterThan(0);
  });
});

function moment(change: Partial<Moment>): Moment {
  return {
    ...{ id: crypto.randomUUID(), asset: hash(100), bytes: 1000, at: NOON, by: 'Ana' },
    ...{ cause: 'work', name: '', state: 'abc', items: 1, amount: 0, holds: '', ...change },
  };
}

describe('the list of moments', () => {
  it('reads back what it wrote, and ignores what is damaged', () => {
    const doc = new Y.Doc();
    const store = new HistoryStore(doc);
    const good = moment({ name: 'Before the call', holds: holdsOf([hash(1)]) });
    store.add(good, [hash(1)]);
    const entry = encodeMoment(good);
    const damaged = [
      null,
      'text',
      { ...entry, asset: 'x' },
      { ...entry, bytes: 1e12 },
      { ...entry, at: Infinity },
      { ...entry, cause: 'magic' },
      { ...entry, holds: 'abc' },
      { ...entry, holds: 'zzzzzzzz' },
      new Y.Map(),
    ];
    for (const value of damaged) doc.getMap('history').set(crypto.randomUUID(), value);
    doc.getMap('history').set('not-an-id', entry);
    doc.getMap('history-files').set('x', { asset: 'nonsense' });
    expect(store.all()).toEqual([good]);
    expect(store.files()).toEqual([hash(1)]);
    expect(decodeMoment(good.id, { ...entry, name: 'x'.repeat(500) })?.name).toBe('');
  });

  it('is empty for boards from before there was a history', () => {
    const board = new Board();
    board.add(note());
    const store = new HistoryStore(board.doc);
    expect(store.all()).toEqual([]);
    expect(store.files()).toEqual([]);
  });

  it('lists files for as long as a moment needs them', () => {
    const store = new HistoryStore(new Y.Doc());
    const [a, b] = [
      moment({ holds: holdsOf([hash(1), hash(2)]) }),
      moment({ holds: holdsOf([hash(2), hash(3)]) }),
    ];
    store.add(a, [hash(1), hash(2)]);
    store.add(b, [hash(2), hash(3)]);
    store.remove([a.id]);
    expect(store.files().sort()).toEqual([hash(2), hash(3)]);
    store.remove([b.id]);
    expect(store.files()).toEqual([]);
  });

  it('keeps a file when one person needs it while another tidies up', () => {
    const [mine, theirs] = [new Y.Doc(), new Y.Doc()];
    const [a, b] = [new HistoryStore(mine), new HistoryStore(theirs)];
    const old = moment({ holds: holdsOf([hash(1)]) });
    a.add(old, [hash(1)]);
    connect(mine, theirs);
    a.remove([old.id]);
    const next = moment({ holds: holdsOf([hash(1)]) });
    b.add(next, [hash(1)]);
    connect(mine, theirs);
    expect(a.all()).toEqual([next]);
    expect(a.files()).toEqual([hash(1)]);
  });

  it('keeps a moment that is named while another person thins it out', () => {
    const [mine, theirs] = [new Y.Doc(), new Y.Doc()];
    const [a, b] = [new HistoryStore(mine), new HistoryStore(theirs)];
    const old = moment({ holds: holdsOf([hash(1)]) });
    a.add(old, [hash(1)]);
    connect(mine, theirs);
    a.remove([old.id]);
    b.rename(old.id, 'Keep');
    connect(mine, theirs);
    expect(a.all()).toMatchObject([{ id: old.id, name: 'Keep' }]);
    expect(a.files()).toEqual([hash(1)]);
  });
});

describe('thinning out', () => {
  const kept = (moments: Moment[], now = NOON) => {
    const gone = new Set(outdated(moments, now));
    return moments.filter((each) => !gone.has(each));
  };

  it('keeps ever fewer the longer ago they are', () => {
    const moments: Moment[] = [];
    for (let age = 0; age < 40 * DAY; age += 10 * MINUTE) moments.push(moment({ at: NOON - age }));
    const left = kept(moments);
    const between = (from: number, to: number) =>
      left.filter(({ at }) => NOON - at >= from && NOON - at < to).length;
    expect(between(0, 4 * HOUR)).toBe(24);
    expect(between(4 * HOUR, DAY)).toBeGreaterThanOrEqual(20);
    expect(between(4 * HOUR, DAY)).toBeLessThanOrEqual(21);
    expect(between(DAY, 32 * DAY)).toBeGreaterThanOrEqual(30);
    expect(left.length).toBeLessThanOrEqual(MAX_AUTOMATIC);
    // Doing it again at the same time changes nothing.
    expect(kept(left)).toEqual(left);
  });

  it('leaves as much when it is done in small steps as at once', () => {
    const all: Moment[] = [];
    let left: Moment[] = [];
    for (let at = NOON - 3 * DAY; at <= NOON; at += 20 * MINUTE) {
      const next = moment({ at });
      all.push(next);
      left = kept([...left, next], at);
    }
    const atOnce = kept(all);
    expect(left).toHaveLength(atOnce.length);
    left.forEach(({ at }, i) => expect(Math.abs(at - atOnce[i]!.at)).toBeLessThan(HOUR));
  });

  it('never drops one that has a name', () => {
    const named = moment({ at: NOON - 400 * DAY, name: 'The first idea' });
    const plain = moment({ at: NOON - 400 * DAY });
    expect(kept([named, plain])).toEqual([named]);
  });

  it('prefers what was there before a lot was deleted', () => {
    const start = NOON - 10 * HOUR;
    const before = moment({ at: start + MINUTE, cause: 'delete' });
    expect(kept([moment({ at: start }), before, moment({ at: start + 9 * MINUTE })])).toEqual([
      before,
    ]);
  });

  it('limits their number and size, and lets go of the oldest first', () => {
    const many = Array.from({ length: 200 }, (_, i) => moment({ at: NOON - i * 1000 }));
    expect(kept(many)).toEqual(many.slice(0, MAX_AUTOMATIC));
    const heavy = Array.from({ length: 10 }, (_, i) =>
      moment({ at: NOON - i * 1000, bytes: 15 * 1024 * 1024 }),
    );
    expect(kept(heavy)).toEqual(heavy.slice(0, 4));
  });
});

describe('when moments are kept', () => {
  it('waits for a pause, and for whose turn it is', () => {
    const quiet = 5000;
    expect(isDue({ age: EVERY_MS - 1, quiet, turn: 0 })).toBe(false);
    expect(isDue({ age: EVERY_MS, quiet, turn: 0 })).toBe(true);
    expect(isDue({ age: EVERY_MS, quiet: 1000, turn: 0 })).toBe(false);
    expect(isDue({ age: EVERY_MS, quiet, turn: 1 })).toBe(false);
    expect(isDue({ age: EVERY_MS + MINUTE, quiet, turn: 1 })).toBe(true);
    expect(isDue({ age: 3 * EVERY_MS, quiet: 1000, turn: 0 })).toBe(true);
    expect(isDue({ age: 30 * EVERY_MS, quiet: 100, turn: 0 })).toBe(false);
  });

  it('knows when a deletion is large', () => {
    expect(isDrastic(1, 1)).toBe(false);
    expect(isDrastic(3, 4)).toBe(true);
    expect(isDrastic(3, 40)).toBe(false);
    expect(isDrastic(10, 400)).toBe(true);
  });

  /** People at work on one board, whose changes reach the others at once. */
  function group(...ids: string[]) {
    const people = ids.map((id) => {
      const board = new Board();
      const store = new HistoryStore(board.doc);
      const present = new Set(ids.filter((other) => other !== id));
      const files = new Map<string, Uint8Array>();
      const problems: (Error | null)[] = [];
      const person = { id, board, store, present, files, problems, canEdit: true, broken: false };
      const maker = new Maker({
        ...{ board, store, me: id, author: () => id },
        others: () => present,
        canEdit: () => person.canEdit,
        onProblem: (problem) => problems.push(problem),
        addFile: (data) => {
          if (person.broken) return Promise.reject(new Error('The disk is full'));
          const name = hash(Math.floor(Math.random() * 0xffffffff));
          files.set(name, data);
          return Promise.resolve(name);
        },
      });
      return Object.assign(person, { maker, kept: vi.spyOn(maker, 'keep') });
    });
    for (const from of people) {
      from.board.doc.on('update', (data: Uint8Array, origin: unknown) => {
        if (origin === people) return;
        for (const to of people) if (to !== from) Y.applyUpdate(to.board.doc, data, people);
      });
    }
    return people;
  }

  /** Compressing is not a matter of timers, so it needs real time to finish. */
  async function pass(people: ReturnType<typeof group>, ms: number) {
    for (let left = ms; left > 0; left -= MINUTE / 2) {
      vi.advanceTimersByTime(Math.min(left, MINUTE / 2));
      const kept = people.flatMap((person) => person.kept.mock.results.map(({ value }) => value));
      await Promise.allSettled(kept);
      await new Promise((resolve) => setTimeout(resolve));
    }
  }

  beforeEach(
    () => void vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'Date'], now: NOON }),
  );
  afterEach(() => void vi.useRealTimers());

  const settled = (people: ReturnType<typeof group>) => {
    for (const { maker } of people) maker.stop();
  };

  it('has one person keep a moment, and only after something changed', async () => {
    const people = group('b', 'a', 'c');
    const [first] = people;
    first!.board.add(note());
    await pass(people, 9 * MINUTE);
    expect(first!.store.all()).toHaveLength(0);
    await pass(people, 5 * MINUTE);
    expect(first!.store.all()).toMatchObject([{ by: 'a', cause: 'work', items: 1 }]);
    await pass(people, 60 * MINUTE);
    expect(first!.store.all()).toHaveLength(1);
    first!.board.add(note('more'));
    await pass(people, 15 * MINUTE);
    expect(first!.store.all()).toHaveLength(2);
    settled(people);
  });

  it('goes on to the next person when the first may not, or does not know how', async () => {
    const people = group('a', 'b');
    people[0]!.canEdit = false;
    // Someone with an older version of the app, or an app that only keeps boards online.
    for (const { present } of people) present.add('0');
    people[1]!.board.add(note());
    await pass(people, 11 * MINUTE);
    expect(people[1]!.store.all()).toHaveLength(0);
    await pass(people, 3 * MINUTE);
    expect(people[1]!.store.all()).toMatchObject([{ by: 'b' }]);
    settled(people);
  });

  it('keeps the board before a large deletion, as it was at that moment', async () => {
    const people = group('a');
    const [{ board, store, maker, files }] = people as [(typeof people)[0]];
    const ids = [1, 2, 3, 4].map((n) => board.add(picture(n)));
    const safe = maker.beforeDeleting(new Set(ids));
    board.remove(ids);
    await safe;
    const [kept] = store.all();
    expect(kept).toMatchObject({ cause: 'delete', amount: 4, items: 4 });
    expect(store.files().sort()).toEqual([1, 2, 3, 4].map(hash));
    const doc = await unpack(new Blob([files.get(kept!.asset) as BlobPart]), kept!.id);
    expect(new Board(doc).ids().sort()).toEqual([...ids].sort());
    // Nothing is kept twice, and nothing for a few items.
    await maker.keep('restore');
    await maker.keep('restore');
    expect(store.all()).toHaveLength(2);
    const [one] = [board.add(note())];
    await maker.beforeDeleting(new Set([one]));
    expect(store.all()).toHaveLength(2);
    settled(people);
  });

  it('gives a name to the last moment when nothing changed since', async () => {
    const people = group('a');
    const [{ board, store, maker }] = people as [(typeof people)[0]];
    board.add(note());
    await maker.keep('work');
    await maker.keep('saved', { name: 'First draft' });
    expect(store.all()).toMatchObject([{ name: 'First draft' }]);
    await maker.keep('saved', { name: 'Also this' });
    expect(store.all().map(({ name }) => name)).toEqual(['First draft', 'Also this']);
    settled(people);
  });

  it('says so when moments cannot be kept, and tries again later', async () => {
    const people = group('a');
    const [person] = people as [(typeof people)[0]];
    person.broken = true;
    person.board.add(note());
    await pass(people, 12 * MINUTE);
    expect(person.problems).toHaveLength(1);
    expect(person.problems[0]?.message).toBe('The disk is full');
    await expect(person.maker.keep('saved', { name: 'x' })).rejects.toThrow('The disk is full');
    person.broken = false;
    await pass(people, 12 * MINUTE);
    expect(person.problems.at(-1)).toBeNull();
    expect(person.store.all()).toHaveLength(1);
    settled(people);
  });

  it('refuses more saved moments than a board keeps', async () => {
    const people = group('a');
    const [{ board, store, maker }] = people as [(typeof people)[0]];
    for (let i = 0; i < MAX_NAMED; i += 1) store.add(moment({ name: `${i}`, state: `${i}` }), []);
    board.add(note());
    await expect(maker.keep('saved', { name: 'One more' })).rejects.toThrow('Delete one');
    expect(store.all()).toHaveLength(MAX_NAMED);
    settled(people);
  });
});

it('knows its files under the id from before the link was replaced', () => {
  const stored = new Map<string, string>();
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => stored.get(key) ?? null,
    setItem: (key: string, value: string) => void stored.set(key, value),
  });
  try {
    noteMove('first', 'second', 'invite');
    noteMove('second', 'third', 'invite');
    expect(isOwner('first', 'third')).toBe(true);
    expect(isOwner('third', 'third')).toBe(true);
    expect(isOwner('another', 'third')).toBe(false);
    // Files that several boards need belong to none of them.
    expect(isOwner('', 'third')).toBe(false);
  } finally {
    vi.unstubAllGlobals();
  }
});

it('shows items without reaching past the board they are on', () => {
  // These appear on earlier boards as well. The compiler checks what they use of
  // `Surroundings`; `getWorkspace` would let them reach the open board.
  const sources = import.meta.glob<string>('../src/items/*.svelte', {
    query: '?raw',
    import: 'default',
    eager: true,
  });
  const reaching = Object.entries(sources)
    .filter(([, source]) => source.includes('getWorkspace'))
    .map(([path]) => path.split('/').at(-1));
  // An earlier board has no shared screens, and nobody writes in it.
  expect(reaching.sort()).toEqual(['Screen.svelte', 'TextEditor.svelte']);
  expect(Object.keys(sources).length).toBeGreaterThan(8);
});

it('gives back an item type that keeps its file', () => {
  // Guards the helper above: a picture without a file would make the tests about files vacuous.
  const board = new Board();
  expect((board.get(board.add(picture(7))) as FileLike).asset).toBe(hash(7));
});
