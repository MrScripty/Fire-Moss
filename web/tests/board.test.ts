import { describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import { readBackup, writeBackup } from '../src/lib/backup';
import { Board, byStacking } from '../src/lib/board/board';
import { playbackPosition, type NewItem } from '../src/lib/board/items';

const note = (text = ''): NewItem => ({
  type: 'note',
  tone: 'sun',
  text,
  x: 0,
  y: 0,
  w: 100,
  h: 100,
});

describe('board', () => {
  it('stacks new items on top and restacks them in order', () => {
    const board = new Board();
    const [a, b, c] = [board.add(note('a')), board.add(note('b')), board.add(note('c'))];
    const order = () =>
      board
        .ids()
        .map((id) => board.get(id)!)
        .sort(byStacking)
        .map((item) => item.id);
    expect(order()).toEqual([a, b, c]);
    board.restack([c, b], 'back');
    expect(order()).toEqual([b, c, a]);
    board.restack([b], 'front');
    expect(order()).toEqual([c, a, b]);
  });

  it('undoes only local changes, and not playback', () => {
    const [mine, theirs] = [new Board(), new Board()];
    const kept = theirs.add(note('theirs'));
    Y.applyUpdate(mine.doc, Y.encodeStateAsUpdate(theirs.doc));
    const id = mine.add(note('mine'));
    mine.setTitle('Plans');
    mine.undo.undo();
    mine.undo.undo();
    expect(mine.get(id)).toBeNull();
    expect(mine.get(kept)).toMatchObject({ text: 'theirs' });
    expect(mine.title).toBe('Plans');
    mine.undo.redo();
    expect(mine.get(id)).toMatchObject({ text: 'mine' });
  });

  it('duplicates text into an independent note', () => {
    const board = new Board();
    const id = board.add(note('one'));
    const [copy] = board.duplicate([id], 10);
    board.noteText(copy!)!.insert(3, ' two');
    expect(board.get(id)).toMatchObject({ text: 'one', x: 0 });
    expect(board.get(copy!)).toMatchObject({ text: 'one two', x: 10 });
  });

  it('reports which items changed', () => {
    const board = new Board();
    const id = board.add(note());
    const seen: string[][] = [];
    board.onItems((ids) => seen.push([...ids]));
    board.noteText(id)!.insert(0, 'x');
    board.update([[id, { x: 5 }]]);
    board.remove([id]);
    expect(seen).toEqual([[id], [id], [id]]);
  });

  it('hides damaged items instead of failing', () => {
    const board = new Board();
    const items = board.doc.getMap<Y.Map<unknown>>('items');
    const good = {
      type: 'image',
      x: 0,
      y: 0,
      w: 10,
      h: 10,
      z: 1,
      asset: 'a'.repeat(64),
      name: 'n',
      bytes: 1,
      mime: 'image/png',
    };
    const put = (id: string, fields: object) =>
      items.set(id, new Y.Map<unknown>(Object.entries(fields)));
    put('good', good);
    put('script', { ...good, mime: 'text/html' });
    put('hash', { ...good, asset: '../secret' });
    put('size', { ...good, w: Infinity });
    put('type', { ...good, type: 'widget' });
    expect(board.get('good')).not.toBeNull();
    for (const id of ['script', 'hash', 'size', 'type']) expect(board.get(id)).toBeNull();
  });
});

describe('playback', () => {
  it('advances with time only while playing', () => {
    const at = 1_000_000;
    expect(playbackPosition({ playing: true, position: 3, at }, at + 2500)).toBe(5.5);
    expect(playbackPosition({ playing: false, position: 3, at }, at + 2500)).toBe(3);
  });
  it('tolerates a sender whose clock is ahead', () => {
    expect(playbackPosition({ playing: true, position: 3, at: 5000 }, 1000)).toBe(3);
  });
});

describe('backup', () => {
  it('restores the document and its files', async () => {
    const board = new Board();
    const id = board.add(note('keep me'));
    const assets = [
      { hash: 'a'.repeat(64), blob: new Blob(['first']) },
      { hash: 'b'.repeat(64), blob: new Blob([]) },
      { hash: 'c'.repeat(64), blob: new Blob(['third']) },
    ];
    const backup = await readBackup(writeBackup(board.doc, assets));
    const restored = new Board();
    Y.applyUpdate(restored.doc, backup.document);
    expect(restored.get(id)).toMatchObject({ text: 'keep me' });
    const contents = await Promise.all(backup.assets.map(({ blob }) => blob.text()));
    expect(contents).toEqual(['first', '', 'third']);
  });

  it('rejects other files and truncated backups', async () => {
    const whole = writeBackup(new Board().doc, [
      { hash: 'a'.repeat(64), blob: new Blob(['data']) },
    ]);
    for (const file of [
      new Blob(['PNG']),
      new Blob([]),
      whole.slice(0, 11),
      whole.slice(0, whole.size - 1),
    ]) {
      await expect(readBackup(file)).rejects.toThrow('not a Fire Moss board');
    }
  });
});
