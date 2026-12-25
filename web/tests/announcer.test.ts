import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Board, type ChangedBy } from '../src/lib/board/board';
import type { Item, NewItem } from '../src/lib/board/items';
import { Announcer, type Around } from '../src/lib/effects/announcer';
import type { Comings } from '../src/lib/effects/comings';
import { playCue } from '../src/lib/effects/sounds';

vi.mock('../src/lib/effects/sounds', () => ({ playCue: vi.fn() }));
const settings = vi.hoisted(() => ({ animations: true }));
vi.mock('../src/lib/effects/effects.svelte', () => ({ effects: settings }));

const box = { x: 0, y: 0, w: 100, h: 80 };
const note = { type: 'note', tone: 'paper', text: '', ...box } as NewItem;
const stroke = {
  type: 'stroke',
  ...box,
  boxW: 100,
  boxH: 80,
  color: '#000000',
  size: 4,
  points: [0, 0, 50, 100, 100, 50],
} as NewItem;

/** A board whose changes are announced, as the open board does it. */
function open() {
  const board = new Board();
  let connect = () => {};
  const around = {
    board,
    quiet: false,
    occasion: null,
    session: { on: (_: string, handler: () => void) => ((connect = handler), () => {}) },
  };
  const announcer = new Announcer(around as unknown as Around);
  const shown: { by: ChangedBy; added: string[]; deleted: string[] }[] = [];
  announcer.show = ({ added, deleted }: Comings, by) =>
    shown.push({ by, added: added.map(({ id }) => id), deleted: deleted.map(({ id }) => id) });
  const items = new Map<string, Item>();
  board.onItems((ids, by) => {
    const changes = [...ids].map((id) => ({ before: items.get(id), after: board.get(id) }));
    for (const [index, id] of [...ids].entries()) {
      const { after } = changes[index]!;
      if (after) items.set(id, after);
      else items.delete(id);
    }
    announcer.tell(changes, by);
  });
  return { announcer, around, board, connect: () => connect(), shown };
}

const settled = () => Promise.resolve();
const change = (after: Item) => ({ before: undefined, after });

describe('announcing changes', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['performance'] });
    vi.stubGlobal('document', { hidden: false });
    settings.animations = true;
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.mocked(playCue).mockClear();
  });

  it('shows what this person adds, deletes and undoes', () => {
    const { board, shown } = open();
    const id = board.add(note);
    board.checkpoint();
    board.remove([id]);
    board.undo.undo();
    expect(shown).toEqual([
      { by: 'me', added: [id], deleted: [] },
      { by: 'me', added: [], deleted: [id] },
      { by: 'undo', added: [id], deleted: [] },
    ]);
  });

  it('does not show what others did before we came, or while we were away', () => {
    const { announcer, connect, shown } = open();
    const item = { id: 'a', ...note } as unknown as Item;
    announcer.tell([change(item)], 'others');
    vi.advanceTimersByTime(4000);
    connect();
    vi.advanceTimersByTime(2000);
    announcer.tell([change(item)], 'others');
    expect(shown).toEqual([]);
    vi.advanceTimersByTime(2000);
    announcer.tell([change(item)], 'others');
    expect(shown).toHaveLength(1);
    // More than anyone adds at once.
    const many = Array.from({ length: 60 }, (_, index) => change({ ...item, id: `${index}` }));
    announcer.tell(many, 'others');
    expect(shown).toHaveLength(1);
  });

  it('clears what is left of items that come back, also when their return is not shown', () => {
    const { announcer, around, board, connect, shown } = open();
    const forgotten: string[][] = [];
    announcer.forget = (items) => forgotten.push(items.map(({ id }) => id));
    const item = board.get(board.add(note))!;
    forgotten.length = shown.length = 0;
    connect();
    announcer.tell([change(item)], 'others');
    around.quiet = true;
    announcer.tell([change(item)], 'me');
    announcer.tell([{ before: item, after: null }], 'me');
    expect(forgotten).toEqual([[item.id], [item.id], []]);
    expect(shown).toEqual([]);
  });

  it('leaves out what was drawn there, and shared screens that end', () => {
    const { announcer, board, shown } = open();
    announcer.draft = { kind: 'stroke', points: [], color: '#000000', size: 4 };
    board.add(stroke);
    const area = { id: 'area', type: 'area', ...box } as unknown as Item;
    announcer.draft = { kind: 'marquee', rect: box };
    announcer.tell([change(area)], 'me');
    announcer.draft = null;
    const screen = { id: 'screen', type: 'screen', ...box } as unknown as Item;
    announcer.tell([{ before: screen, after: null }], 'itself');
    expect(shown).toEqual([]);
    // A click places an area that nobody drew.
    announcer.tell([change(area)], 'me');
    expect(shown).toHaveLength(1);
  });

  it('shows nothing when animations are off, and is silent over an earlier moment', async () => {
    const { around, board, shown } = open();
    settings.animations = false;
    board.add(note);
    await settled();
    expect(shown).toEqual([]);
    expect(playCue).toHaveBeenCalledTimes(1);
    around.quiet = true;
    settings.animations = true;
    board.checkpoint();
    board.add(note);
    await settled();
    expect(shown).toEqual([]);
    expect(playCue).toHaveBeenCalledTimes(1);
  });

  it('plays one sound for each thing that this person does', async () => {
    const { announcer, board } = open();
    const ids = [board.add(note), board.add(note)];
    await settled();
    ids.push(board.add(note));
    await settled();
    expect(vi.mocked(playCue).mock.calls).toEqual([['add', null]]);

    board.checkpoint();
    board.add(stroke);
    await settled();
    const erased = board.undo.begin();
    for (const id of ids) {
      board.remove([id]);
      await settled();
    }
    erased();
    expect(vi.mocked(playCue).mock.calls).toEqual([
      ['add', null],
      ['remove', null],
    ]);

    board.undo.undo();
    announcer.tell([change({ id: 'theirs', ...note } as unknown as Item)], 'others');
    await settled();
    expect(playCue).toHaveBeenCalledTimes(2);
  });
});
