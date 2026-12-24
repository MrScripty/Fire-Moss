import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Awareness, encodeAwarenessUpdate } from 'y-protocols/awareness';
import * as Y from 'yjs';
import { decodePresence, makeUser, People } from '../src/lib/board/presence.svelte';
import { decodeMessage, encodeMessage, maySend } from '../src/lib/net/protocol';
import { Asker } from '../src/lib/offers/asker';
import { choicesFor, pick } from '../src/lib/offers/choices';
import { Host, type Job } from '../src/lib/offers/host';
import {
  decodeOffer,
  MAX_ANSWER,
  MAX_OFFERED,
  MAX_PIECE,
  MAX_WAITING,
  pieces,
  publicName,
  WORK_MS,
  type OfferedModel,
  type WorkMessage,
} from '../src/lib/offers/messages';
import { PumasError } from '../src/lib/pumas/api';
import { MAX_CONTEXT, MAX_PROMPT, type Order } from '../src/lib/pumas/orders';
import { Pumas } from '../src/lib/pumas/pumas.svelte';
import { Network, type Member } from './network';

const HASH = 'ab'.repeat(32);
const TEXT: Order = { work: 'text', prompt: 'About moss', context: '' };
const IMAGE: Order = { work: 'image', prompt: 'A log', size: 'small' };

/** Lets promises that are ready go on. */
const settle = () => vi.advanceTimersByTimeAsync(0);

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

/** Work that goes on until the test ends it. */
interface Work {
  job: Job;
  signal: AbortSignal;
  write(piece: string): void;
  finish(file?: Blob): void;
  fail(error: Error): void;
}

/** Ana lends her models over a real channel, on which tests can listen in. */
class Lending {
  readonly network = new Network();
  readonly ana = this.network.join('ana');
  readonly begun: Work[] = [];
  readonly failures: string[] = [];
  readonly stored: Blob[] = [];
  offered: OfferedModel[] = [
    { name: 'writer', does: ['text'] },
    { name: 'painter', does: ['image'] },
  ];
  busy = false;
  /** Whether stopped work ends at once, as it does when a request is cancelled. */
  prompt = true;
  readonly host = new Host({
    send: (control, peer) => this.ana.send({ kind: 'control', control }, peer),
    guest: (peer) => (this.ana.isEditor(peer) ? peer : null),
    offered: () => this.offered,
    busy: () => this.busy,
    run: (job, write, signal) =>
      new Promise((resolve, reject) => {
        this.begun.push({ job, signal, write, finish: (f) => resolve(f ?? null), fail: reject });
        signal.addEventListener('abort', () => this.prompt && reject(new Error('aborted')));
      }),
    store: async (file) => {
      this.stored.push(file);
      return HASH;
    },
    changed: () => {},
    failed: (job, reason) => this.failures.push(`${job.peer}: ${reason}`),
  });

  constructor() {
    this.ana.on('message', (peer, message) => {
      if (message.kind === 'control') this.host.receive(peer, message.control as WorkMessage);
    });
    this.ana.on('peer-down', (peer) => this.host.leave(peer));
  }

  join(id: string, canEdit = true): Guest {
    const guest = new Guest(this.network.join(id, canEdit));
    this.network.connect('ana', id);
    return guest;
  }

  get now(): Work {
    return this.begun.at(-1)!;
  }
}

/** Someone who uses the models, with everything that they are told. */
class Guest {
  readonly heard: WorkMessage[] = [];
  readonly places: number[] = [];
  text = '';
  readonly asker = new Asker(
    (control, peer) => this.member.send({ kind: 'control', control }, peer),
    (place) => this.places.push(place),
  );

  constructor(readonly member: Member) {
    member.on('message', (peer, message) => {
      if (message.kind !== 'control') return;
      this.heard.push(message.control as WorkMessage);
      this.asker.receive(peer, message.control as WorkMessage);
    });
    member.on('peer-down', (peer) => this.asker.gone(peer));
  }

  /** Settles to what the person ends up with, or is told. */
  ask(order = TEXT, model = order.work === 'text' ? 'writer' : 'painter'): Promise<string> {
    return this.asker
      .ask({ peer: 'ana', name: 'Ana' }, model, order, (piece) => (this.text += piece))
      .then(
        (asset) => asset ?? `text: ${this.text}`,
        (error: Error) => error.message,
      );
  }

  /** Sends what the app would not. */
  sendRaw(control: WorkMessage): void {
    this.member.send({ kind: 'control', control }, 'ana');
  }
}

describe('lending models', () => {
  it('passes text on in pieces, and files by their hash', async () => {
    const lending = new Lending();
    const ben = lending.join('ben');
    const text = ben.ask();
    lending.now.write('Moss ');
    await vi.advanceTimersByTimeAsync(200);
    expect(ben.text).toBe('Moss ');
    lending.now.write('grows');
    lending.now.finish();
    expect(await text).toBe('text: Moss grows');

    const picture = ben.ask(IMAGE);
    expect(lending.now.job).toMatchObject({ model: 'painter', order: IMAGE });
    lending.now.finish(new Blob(['png']));
    expect(await picture).toBe(HASH);
    expect(lending.stored).toHaveLength(1);
    expect(lending.host.jobs).toEqual([]);
  });

  it('does one thing at a time, in the order people asked', async () => {
    const lending = new Lending();
    const [ben, cleo, dan] = ['ben', 'cleo', 'dan'].map((id) => lending.join(id));
    const first = ben!.ask();
    void cleo!.ask();
    void dan!.ask();
    expect(lending.begun).toHaveLength(1);
    expect([ben!.places, cleo!.places, dan!.places]).toEqual([[0], [1], [2]]);
    lending.now.write('x');
    lending.now.finish();
    await first;
    await settle();
    // Whoever had a turn goes to the end of the queue.
    void ben!.ask();
    expect(lending.begun.map(({ job }) => job.peer)).toEqual(['ben', 'cleo']);
    expect(dan!.places).toEqual([2, 1]);
    expect(ben!.places).toEqual([0, 2]);
    expect(lending.host.jobs.map(({ peer }) => peer)).toEqual(['cleo', 'dan', 'ben']);
  });

  it('has one request of each person, and a short queue', async () => {
    const lending = new Lending();
    const guests = Array.from({ length: MAX_WAITING + 2 }, (_, i) => lending.join(`guest-${i}`));
    const answers = guests.map((guest) => guest.ask());
    expect(await answers.at(-1)).toContain('Too many people');
    expect(lending.host.jobs).toHaveLength(MAX_WAITING + 1);

    guests[1]!.sendRaw({ t: 'work-ask', id: 'second', model: 'writer', order: TEXT });
    expect(guests[1]!.heard.at(-1)).toEqual({ t: 'work-ended', id: 'second', why: 'busy' });
    expect(lending.host.jobs).toHaveLength(MAX_WAITING + 1);
  });

  it('lets the owner go first', async () => {
    const lending = new Lending();
    const ben = lending.join('ben');
    lending.busy = true;
    void ben.ask();
    expect(lending.begun).toHaveLength(0);
    expect(ben.places).toEqual([1]);
    lending.busy = false;
    lending.host.next();
    expect(lending.begun).toHaveLength(1);
    expect(ben.places).toEqual([1, 0]);
  });

  it('begins nothing that was taken back while it waited', async () => {
    const lending = new Lending();
    const ben = lending.join('ben');
    lending.busy = true;
    const answer = ben.ask();
    lending.offered = [{ name: 'painter', does: ['image'] }];
    lending.busy = false;
    lending.host.next();
    expect(await answer).toContain('does not offer that model');
    expect(lending.begun).toHaveLength(0);
  });

  it('does nothing for people who may only look', () => {
    const lending = new Lending();
    const vera = lending.join('vera', false);
    void vera.ask();
    expect(lending.begun).toHaveLength(0);
    // Also when a message gets past the check that every message goes through.
    lending.host.receive('vera', { t: 'work-ask', id: 'x', model: 'writer', order: TEXT });
    expect(lending.host.jobs).toHaveLength(0);
    expect(vera.heard).toEqual([{ t: 'work-ended', id: 'x', why: 'not-allowed' }]);
  });

  it('only runs what is offered, and only for the work it is offered for', async () => {
    const lending = new Lending();
    const ben = lending.join('ben');
    expect(await ben.ask(TEXT, 'secret')).toContain('does not offer that model');
    expect(await ben.ask(TEXT, 'painter')).toContain('does not offer that model');
    lending.offered = [];
    expect(await ben.ask()).toContain('does not offer that model');
    expect(lending.begun).toHaveLength(0);
  });

  it('stops when whoever asked stops, leaves, or is removed', async () => {
    const lending = new Lending();
    const [ben, cleo, dan] = ['ben', 'cleo', 'dan'].map((id) => lending.join(id));
    const [mine, theirs] = [ben!.ask(), cleo!.ask()];
    void dan!.ask();
    ben!.asker.stop();
    expect(await mine).toBe('text: ');
    expect(lending.begun[0]!.signal.aborted).toBe(true);
    await settle();
    expect(lending.now.job.peer).toBe('cleo');

    lending.network.disconnect('ana', 'cleo');
    expect(lending.begun[1]!.signal.aborted).toBe(true);
    expect(await theirs).toContain('connection to Ana was lost');
    await settle();
    expect(lending.now.job.peer).toBe('dan');
    // Nobody can stop what someone else asked for.
    ben!.sendRaw({ t: 'work-stop', id: lending.now.job.id });
    expect(lending.now.signal.aborted).toBe(false);
  });

  it('leaves out someone who left while they waited', async () => {
    const lending = new Lending();
    const [ben, cleo] = [lending.join('ben'), lending.join('cleo')];
    void ben.ask();
    void cleo.ask();
    lending.network.disconnect('ana', 'cleo');
    lending.now.finish();
    await settle();
    expect(lending.begun).toHaveLength(1);
  });

  it('begins nothing before stopped work has really ended', async () => {
    const lending = new Lending();
    lending.prompt = false;
    const [ben, cleo] = [lending.join('ben'), lending.join('cleo')];
    void ben.ask();
    void cleo.ask();
    ben.asker.stop();
    await settle();
    expect(lending.begun).toHaveLength(1);
    // Someone who stopped can ask again, and waits like everyone else.
    void ben.ask();
    expect(lending.host.jobs.map(({ peer }) => peer)).toEqual(['cleo', 'ben']);
    lending.begun[0]!.write('too late');
    lending.begun[0]!.finish(new Blob(['too late']));
    await settle();
    expect(lending.begun).toHaveLength(2);
    expect(lending.stored).toEqual([]);
    expect(ben.heard.filter(({ t }) => t === 'work-text' || t === 'work-done')).toEqual([]);
  });

  it('ends one job, or all of them when nothing is offered any more', async () => {
    const lending = new Lending();
    const [ben, cleo, dan] = ['ben', 'cleo', 'dan'].map((id) => lending.join(id));
    const answers = [ben!, cleo!, dan!].map((guest) => guest.ask());
    lending.host.end(lending.host.jobs[0]!, 'stopped');
    expect(await answers[0]).toBe('Ana stopped this.');
    await settle();
    lending.now.write('half');
    lending.offered = [];
    lending.host.recheck('withdrawn');
    expect(lending.now.signal.aborted).toBe(true);
    expect(await answers[1]).toContain('Ana stopped offering models');
    expect(await answers[2]).toContain('Ana stopped offering models');
    await settle();
    expect(lending.begun).toHaveLength(2);
    expect(lending.host.jobs).toEqual([]);
  });

  it('limits how long work takes and how much is written', async () => {
    const lending = new Lending();
    const ben = lending.join('ben');
    const slow = ben.ask();
    await vi.advanceTimersByTimeAsync(WORK_MS);
    expect(await slow).toContain('not done after 10 minutes');
    expect(lending.now.signal.aborted).toBe(true);
    expect(lending.failures).toEqual(['ben: it took longer than 10 minutes']);

    const long = ben.ask();
    for (let i = 0; i < 6; i += 1) lending.now.write('m'.repeat(10_000));
    expect(await long).toContain('too long');
    expect(ben.text).toHaveLength(MAX_ANSWER);
    expect(lending.now.signal.aborted).toBe(true);
  });

  it('keeps the words of errors on the computer where they happened', async () => {
    const lending = new Lending();
    const ben = lending.join('ben');
    const secret = 'Pumas: cannot open /home/ana/models/x.gguf';
    for (const [error, told] of [
      [new PumasError(secret), 'Ana can see why'],
      [new Error(secret), 'Ana can see why'],
      [new PumasError(secret, 'unreachable'), 'does not answer'],
      [new PumasError(secret, 'outdated'), 'have to update'],
    ] as const) {
      const answer = ben.ask();
      lending.now.fail(error);
      expect(await answer).toContain(told);
      await settle();
    }
    expect(JSON.stringify(ben.heard)).not.toContain('/home');
    expect(lending.failures).toHaveLength(4);
    expect(lending.failures[0]).toContain(secret);
  });
});

describe('using the models of others', () => {
  function asking(order = TEXT) {
    const sent: WorkMessage[] = [];
    let text = '';
    const asker = new Asker(
      (message) => sent.push(message),
      () => {},
    );
    const result = asker
      .ask({ peer: 'ana', name: 'Ana' }, 'm', order, (piece) => (text += piece))
      .catch((error: Error) => error.message);
    return { asker, sent, result, id: sent[0]!.id, text: () => text };
  }

  it('ignores answers from others, to other requests, and after the end', async () => {
    const { asker, id, result, text } = asking();
    asker.receive('mallory', { t: 'work-text', id, text: 'lies' });
    asker.receive('mallory', { t: 'work-ended', id, why: 'stopped' });
    asker.receive('ana', { t: 'work-text', id: 'other', text: 'lies' });
    asker.receive('ana', { t: 'work-text', id, text: 'truth' });
    asker.gone('mallory');
    asker.receive('ana', { t: 'work-done', id, asset: null });
    asker.receive('ana', { t: 'work-text', id, text: 'more' });
    expect(await result).toBeNull();
    expect(text()).toBe('truth');
  });

  it('refuses an answer of the wrong kind', async () => {
    const written = asking();
    written.asker.receive('ana', { t: 'work-done', id: written.id, asset: HASH });
    expect(await written.result).toContain('could not do that');
    const nothing = asking();
    nothing.asker.receive('ana', { t: 'work-done', id: nothing.id, asset: null });
    expect(await nothing.result).toContain('wrote nothing');
    const picture = asking(IMAGE);
    picture.asker.receive('ana', { t: 'work-text', id: picture.id, text: 'lies' });
    expect(picture.text()).toBe('');
    picture.asker.receive('ana', { t: 'work-done', id: picture.id, asset: null });
    expect(await picture.result).toContain('could not do that');
  });

  it('cuts off a flood of text, and tells the other side to stop', async () => {
    const { asker, id, sent, result, text } = asking();
    for (let i = 0; i <= MAX_ANSWER / MAX_PIECE; i += 1) {
      asker.receive('ana', { t: 'work-text', id, text: 'm'.repeat(MAX_PIECE) });
    }
    expect(await result).toContain('too long');
    expect(text().length).toBeLessThanOrEqual(MAX_ANSWER);
    expect(sent.at(-1)).toEqual({ t: 'work-stop', id });
  });

  it('does not wait forever for an answer, but does wait in a queue', async () => {
    const silent = asking();
    await vi.advanceTimersByTimeAsync(20_000);
    expect(await silent.result).toContain('did not answer');

    const { asker, id, result, sent } = asking();
    asker.receive('ana', { t: 'work-place', id, place: 2 });
    await vi.advanceTimersByTimeAsync(3 * WORK_MS);
    expect(sent).toHaveLength(1);
    asker.receive('ana', { t: 'work-place', id, place: 0 });
    await vi.advanceTimersByTimeAsync(WORK_MS + 60_000);
    expect(await result).toContain('did not answer');
  });

  it('never moves a request to another person’s computer by itself', () => {
    const models = [{ name: 'writer', does: ['text' as const] }];
    const ana = { peer: 'a', name: 'Ana', models };
    const ben = { peer: 'b', name: 'Ben', models };
    const own = [{ id: 'mine', does: null }];
    const both = choicesFor('text', [], [ana, ben]);
    expect(both.map(({ key }) => key)).toEqual(['a writer', 'b writer']);
    expect(choicesFor('image', [], [ana, ben])).toEqual([]);
    expect(pick(both, undefined)).toBe(both[0]);
    expect(pick(both, 'b writer')).toBe(both[1]);
    expect(pick(choicesFor('text', [], [ben]), 'a writer')).toBeNull();
    expect(pick(choicesFor('text', own, [ben]), 'a writer')).toMatchObject({ model: 'mine' });
  });
});

describe('messages about work', () => {
  const pass = (control: unknown) => {
    const bytes = encodeMessage({ kind: 'control', control: control as WorkMessage });
    const message = decodeMessage(bytes);
    return message?.kind === 'control' ? message.control : null;
  };
  const ask = { t: 'work-ask', id: 'a', model: 'm', order: TEXT };

  it.each<WorkMessage>([
    { t: 'work-ask', id: 'a', model: 'm', order: { ...TEXT, context: 'notes' } },
    { t: 'work-ask', id: 'a', model: 'm', order: IMAGE },
    { t: 'work-ask', id: 'a', model: 'm', order: { work: 'speech', prompt: 'Hi' } },
    { t: 'work-stop', id: 'a' },
    { t: 'work-place', id: 'a', place: 3 },
    { t: 'work-text', id: 'a', text: 'moss 🌿' },
    { t: 'work-done', id: 'a', asset: null },
    { t: 'work-done', id: 'a', asset: HASH },
    { t: 'work-ended', id: 'a', why: 'stopped' },
  ])('round trip: $t', (message) => {
    expect(pass(message)).toEqual(message);
  });

  it.each([
    { ...ask, id: '' },
    { ...ask, id: 'a'.repeat(65) },
    { ...ask, model: ['m'] },
    { ...ask, order: null },
    { ...ask, order: { ...TEXT, prompt: ' ' } },
    { ...ask, order: { ...TEXT, prompt: 'p'.repeat(MAX_PROMPT + 1) } },
    { ...ask, order: { ...TEXT, context: 'c'.repeat(MAX_CONTEXT + 1) } },
    { ...ask, order: { work: 'text', prompt: 'p' } },
    { ...ask, order: { ...TEXT, work: 'shell' } },
    { ...ask, order: { ...IMAGE, size: { width: 99999, height: 1 } } },
    { ...ask, order: { ...IMAGE, size: 'toString' } },
    { t: 'work-place', id: 'a', place: -1 },
    { t: 'work-place', id: 'a', place: 0.5 },
    { t: 'work-place', id: 'a', place: null },
    { t: 'work-text', id: 'a', text: '' },
    { t: 'work-text', id: 'a', text: 'm'.repeat(MAX_PIECE + 1) },
    { t: 'work-text', id: 'a', text: 'half \ud83c' },
    { t: 'work-done', id: 'a' },
    { t: 'work-done', id: 'a', asset: '../../etc/passwd' },
    { t: 'work-ended', id: 'a' },
  ])('ignores nonsense: %j', (message) => {
    expect(pass(message)).toBeNull();
  });

  it('drops everything that was not agreed on', () => {
    const order = { ...TEXT, path: '/v1/models', headers: {}, temperature: 9 };
    expect(pass({ ...ask, address: 'http://127.0.0.1:1', order })).toEqual(ask);
  });

  it('understands that work ended, whatever the reason is called', () => {
    const ended = { t: 'work-ended', id: 'a', why: 'something new' };
    expect(pass(ended)).toEqual({ ...ended, why: 'failed' });
  });

  it('counts only from people who can edit, except to stop', () => {
    const may = (control: WorkMessage) => maySend({ kind: 'control', control }, false);
    expect(may(ask as WorkMessage)).toBe(false);
    expect(may({ t: 'work-text', id: 'a', text: 'x' })).toBe(false);
    expect(may({ t: 'work-done', id: 'a', asset: HASH })).toBe(false);
    expect(may({ t: 'work-stop', id: 'a' })).toBe(true);
  });

  it('cuts texts without breaking characters', () => {
    const text = `a${'🌿'.repeat(MAX_PIECE)}`;
    const cut = pieces(text);
    expect(cut.join('')).toBe(text);
    for (const piece of cut) {
      expect(pass({ t: 'work-text', id: 'a', text: piece })).not.toBeNull();
    }
    expect(pieces('')).toEqual([]);
  });
});

describe('what presence says about offers', () => {
  it('is limited, and left out when it makes no sense', () => {
    expect(decodeOffer('everything')).toEqual([]);
    expect(
      decodeOffer([
        null,
        { name: 'a', does: ['text', 'mining', 'text'], address: 'x' },
        { name: 'b', does: [] },
        { name: '', does: ['text'] },
        { name: 'c'.repeat(201), does: ['text'] },
        { name: 'd', does: 'text' },
      ]),
    ).toEqual([{ name: 'a', does: ['text'] }]);
    const many = Array.from({ length: 99 }, (_, i) => ({ name: `m${i}`, does: ['text'] }));
    expect(decodeOffer(many)).toHaveLength(MAX_OFFERED);

    const state = {
      user: { name: 'Ana', color: '#112233', colorLight: '#11223333' },
      view: { x: 0, y: 0, zoom: 1 },
    };
    expect(decodePresence({ ...state, offering: many })?.offering).toHaveLength(MAX_OFFERED);
    expect(decodePresence({ ...state, offering: 7 })).not.toHaveProperty('offering');
  });

  it('counts only from people who can edit, and never from a keeper', () => {
    const network = new Network();
    const view = { x: 0, y: 0, zoom: 1 };
    const user = makeUser('Ana', '#112233');
    const nothing = { pointer: null, editing: null, cell: null, screen: null, voice: null };
    const ana = new People(new Y.Doc(), network.join('ana'), {
      ...{ user, view, selection: [], presenting: null, following: null },
      ...nothing,
    });
    const offering = [{ name: 'writer', does: ['text'] }];
    const says = (id: string, canEdit: boolean, state: object) => {
      const member = network.join(id, canEdit);
      network.connect('ana', id);
      const awareness = new Awareness(new Y.Doc());
      awareness.setLocalState({ user, view, offering, ...state });
      const data = encodeAwarenessUpdate(awareness, [awareness.clientID]);
      member.send({ kind: 'presence', data }, 'ana');
      awareness.destroy();
    };
    says('ben', true, {});
    says('vera', false, {});
    says('attic', true, { keeper: { name: 'the attic', missing: 0 } });
    // The same place is asked whose requests to take.
    expect([...ana.others.keys()]).toEqual(['ben', 'vera']);
    expect(ana.others.get('ben')?.offering).toEqual(offering);
    expect(ana.others.get('vera')?.offering).toEqual([]);
    expect([...ana.keepers.keys()]).toEqual(['attic']);
    ana.destroy();
  });

  it('does not say where files are', () => {
    expect(publicName('llm/qwen/qwen3-8b')).toBe('llm/qwen/qwen3-8b');
    expect(publicName('/home/ana/models/qwen.gguf')).toBe('qwen.gguf');
    expect(publicName('C:\\Users\\Ana\\qwen.gguf')).toBe('qwen.gguf');
    expect(publicName('~/models/qwen/')).toBe('qwen');
  });
});

describe('one job at a time on this computer', () => {
  it('makes the owner wait for work that has begun, until they change their mind', async () => {
    vi.stubGlobal('localStorage', { getItem: () => null });
    const pumas = new Pumas();
    let finish = () => {};
    const lent = pumas.lend(() => new Promise<void>((resolve) => (finish = resolve)));
    const job = vi.fn(async () => 'mine');
    const stopped = pumas.run('text', job);
    pumas.stop();
    expect(await stopped).toBeNull();
    const own = pumas.run('text', job);
    await settle();
    expect(job).not.toHaveBeenCalled();
    expect(pumas.working).toBe('text');
    finish();
    await lent;
    expect(await own).toBe('mine');
    expect(pumas.guest).toBeNull();
    vi.unstubAllGlobals();
  });
});
