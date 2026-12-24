import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as Y from 'yjs';
import { Board } from '../src/lib/board/board';
import { Contacts } from '../src/lib/board/contacts';
import { LookOnlyDoc } from '../src/lib/board/lookonly';
import { People, makeUser } from '../src/lib/board/presence.svelte';
import { syncDocument } from '../src/lib/board/sync';
import { maySend, type Control, type Message } from '../src/lib/net/protocol';
import {
  currentInvite,
  finishMove,
  formerRooms,
  noteMove,
  recentBoards,
  rememberBoard,
  replaceBoard,
  unfinishedMoves,
} from '../src/lib/storage';
import { Network } from './network';

beforeEach(() => void vi.useFakeTimers());
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function editor(network: Network, id: string) {
  const doc = new Y.Doc();
  syncDocument(doc, network.join(id));
  return doc.getText('t');
}

function viewer(network: Network, id: string) {
  const doc = new LookOnlyDoc();
  const member = network.join(id, false);
  syncDocument(doc, member);
  return { doc, member, text: doc.getText('t') };
}

describe('someone who may only look', () => {
  it('may send what does not change the board, and nothing else', () => {
    const data = new Uint8Array();
    const control = (control: Control): Message => ({ kind: 'control', control });
    const signal = { kind: 'description', type: 'offer', sdp: 'v=0' } as const;
    const allowed: Message[] = [
      { kind: 'sync-state', data },
      { kind: 'presence', data },
      control({ t: 'rtc', signal }),
      control({ t: 'frame-shown' }),
      control({ t: 'asset-wanted', hash: 'ab'.repeat(32) }),
    ];
    const refused: Message[] = [
      { kind: 'sync-update', data },
      { kind: 'screen-frame', data },
      control({ t: 'stroke', id: 'a', color: '#112233', size: 4, points: [] }),
      control({ t: 'stroke-end', id: 'a' }),
      control({ t: 'show-comment', id: 'a' }),
    ];
    for (const message of allowed) expect(maySend(message, false)).toBe(true);
    for (const message of refused) expect(maySend(message, false)).toBe(false);
    for (const message of [...allowed, ...refused]) expect(maySend(message, true)).toBe(true);
  });

  it('receives what editors wrote, before and after joining', () => {
    const network = new Network();
    const ana = editor(network, 'ana');
    const vera = viewer(network, 'vera');
    ana.insert(0, 'before');
    network.connect('ana', 'vera');
    ana.insert(6, ' and after');
    expect(vera.text.toString()).toBe('before and after');
  });

  it('is ignored by everyone when a modified program sends changes anyway', () => {
    const network = new Network();
    const ana = editor(network, 'ana');
    const [mallory, vera] = [viewer(network, 'mallory'), viewer(network, 'vera')];
    network.connect('ana', 'mallory');
    network.connect('mallory', 'vera');
    ana.insert(0, 'real');

    const forged = new Y.Doc();
    Y.applyUpdate(forged, Y.encodeStateAsUpdate(mallory.doc));
    forged.getText('t').insert(0, 'un');
    const update: Message = { kind: 'sync-update', data: Y.encodeStateAsUpdate(forged) };
    mallory.member.send(update);
    expect(ana.toString()).toBe('real');
    expect(vera.text.toString()).toBe('');

    // The same from an editor counts, so the above can fail.
    const ben = network.join('ben');
    network.connect('ana', 'ben');
    ben.send(update);
    expect(ana.toString()).toBe('unreal');
  });

  it('does not offer others what they would ignore', () => {
    const network = new Network();
    const vera = viewer(network, 'vera');
    editor(network, 'ana').insert(0, 'hello');
    network.connect('ana', 'vera');
    expect(vera.text.toString()).toBe('hello');
    editor(network, 'ben');
    const deliver = vi.spyOn(network, 'deliver');
    network.connect('ben', 'vera');
    const sent = deliver.mock.calls.filter(([from]) => from === 'vera');
    expect(sent.map(([, message]) => message.kind)).toEqual(['sync-state']);
  });

  it('cannot change the document in any way the app has', () => {
    const source = new Board();
    const note = source.add({
      type: 'note',
      tone: 'paper',
      text: 'hi',
      ...{ x: 0, y: 0, w: 100, h: 100 },
    });
    const file = (letter: string) => ({
      ...{ type: 'file' as const, name: `${letter}.pdf`, bytes: 1, mime: 'application/pdf' },
      asset: letter.repeat(64),
    });
    const pdf = source.add({ ...file('a'), x: 0, y: 0, w: 100, h: 100 });
    source.addVersion(pdf, file('b'));
    const doc = new LookOnlyDoc();
    Y.applyUpdate(doc, Y.encodeStateAsUpdate(source.doc));
    const board = new Board(doc);
    const seen = board.get(pdf);
    const versions = seen?.type === 'file' ? seen.versions : [];
    expect(versions.map(({ name }) => name)).toEqual(['a.pdf', 'b.pdf']);
    const firstVersion = versions[0]!.id;
    const before = Y.encodeStateAsUpdate(doc);
    for (const attempt of [
      () => board.setTitle('x'),
      () => board.setBackdrop('plain'),
      () => board.update([[note, { x: 5 }]]),
      () => board.remove([note]),
      () => board.duplicate([note], 5),
      () => board.appendText(note, 'x'),
      () => board.growTo(note, 500),
      () => board.setNoteView(note, 'sheet'),
      () => board.setCells(note, { A1: '1' }),
      () => board.addVersion(pdf, file('c')),
      () => board.bringBack(pdf, firstVersion),
      () => board.remarkOn(pdf, firstVersion, 'x'),
      // The way the text editor does it.
      () => doc.transact(() => board.textOf(note)!.insert(0, 'x')),
    ]) {
      expect(attempt).toThrow('only look');
    }
    expect(Y.encodeStateAsUpdate(doc)).toEqual(before);

    // Undoing repairs versions, which would throw here. With nothing of one's
    // own to undo it never gets that far, whatever arrives from others.
    source.undo.undo();
    source.addVersion(pdf, file('d'));
    Y.applyUpdate(doc, Y.encodeStateAsUpdate(source.doc), 'remote');
    expect(board.undo.canUndo() || board.undo.canRedo()).toBe(false);
    expect(board.undo.undo()).toBeNull();
    expect(board.undo.redo()).toBeNull();
    expect(board.get(pdf)).toMatchObject({ name: 'd.pdf' });
  });

  it('is shown as such, and cannot seem to share a screen or call everyone along', () => {
    const network = new Network();
    const person = (id: string, canEdit: boolean) =>
      new People(new Y.Doc(), network.join(id, canEdit), {
        user: makeUser(id, '#112233'),
        pointer: null,
        view: { x: 0, y: 0, zoom: 1 },
        selection: [],
        editing: null,
        cell: null,
        screen: 'item',
        voice: null,
        presenting: { area: 'area', closeUp: null, inviting: true, laser: false },
        following: null,
        linked: [{ name: 'renders', kind: 'folder' }],
      });
    const ana = person('ana', true);
    person('ben', true);
    person('vera', false);
    network.connect('ana', 'ben');
    network.connect('ana', 'vera');
    expect(ana.others.get('ben')).toMatchObject({
      ...{ canEdit: true, screen: 'item' },
      presenting: { inviting: true },
      linked: [{ name: 'renders', kind: 'folder' }],
    });
    expect(ana.others.get('vera')).toMatchObject({
      ...{ canEdit: false, screen: null },
      presenting: { area: 'area', inviting: false },
      linked: [],
    });
  });
});

describe('a link that was replaced', () => {
  beforeEach(() => {
    const stored = new Map<string, string>();
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => stored.get(key) ?? null,
      setItem: (key: string, value: string) => void stored.set(key, value),
    });
  });

  it('leads to the newest one, however often it was replaced', () => {
    expect(currentInvite('a')).toBeNull();
    noteMove('a', 'b', 'to b');
    noteMove('b', 'c', 'to c');
    expect(currentInvite('a')).toBe('to c');
    expect(currentInvite('b')).toBe('to c');
    expect(currentInvite('c')).toBeNull();
    // Another replacement won over the first.
    noteMove('a', 'd', 'to d');
    expect(currentInvite('a')).toBe('to d');
  });

  it('does not lead in circles', () => {
    noteMove('a', 'b', 'to b');
    noteMove('b', 'a', 'to a');
    expect(currentInvite('a')).toBe('to a');
    expect(unfinishedMoves('a')).toEqual(['b']);
    expect(formerRooms('a')).toEqual(['b']);
  });

  it('knows whose stored data was not copied yet', () => {
    noteMove('a', 'b', 'to b');
    noteMove('b', 'c', 'to c');
    expect(unfinishedMoves('c')).toEqual(['a', 'b']);
    finishMove('a');
    expect(unfinishedMoves('c')).toEqual(['b']);
    finishMove('b');
    expect(unfinishedMoves('c')).toEqual([]);
    expect(formerRooms('c')).toEqual(['b', 'a']);
    expect(formerRooms('a')).toEqual([]);
    expect(currentInvite('a')).toBe('to c');
  });

  it('takes the place of the old one among recent boards', () => {
    const board = (room: string, lookOnly = false) => ({
      ...{ room, lookOnly, invite: `invite ${room}`, title: room, openedAt: 5 },
    });
    // Someone can have both kinds of link to the same board.
    for (const entry of [board('a'), board('look', true), board('x')]) rememberBoard(entry);
    replaceBoard('a', board('b'));
    expect(recentBoards()).toEqual([board('b'), board('x'), board('look', true)]);
  });
});

describe('people met before', () => {
  it('survive storage, without those who cannot return', () => {
    const contacts = new Contacts();
    expect(contacts.meet('1', 'Ana', 10)).toBe(true);
    expect(contacts.meet('1', 'Ana', 20)).toBe(false);
    contacts.meet('2', 'Ben', 30);
    const stored = contacts.toStore(['1', '3']);
    expect(stored).toEqual({ 1: { name: 'Ana', seenAt: 20 } });
    expect(new Contacts(stored).get('1')).toEqual({ name: 'Ana', seenAt: 20 });
  });

  it('ignores damaged data', () => {
    const contacts = new Contacts({ 1: 'x', 2: { name: 5, seenAt: 1 }, 3: { name: 'Cleo' } });
    expect(['1', '2', '3'].map((id) => contacts.get(id))).toEqual([null, null, null]);
    expect(new Contacts([]).get('0')).toBeNull();
  });
});
