/**
 * The keeper reads and writes documents with another library than the browser.
 * This edits at random with the real Yjs, on two sides that only meet through
 * the keeper, and checks that all three end up with the same.
 */
import { spawn, type ChildProcess } from 'node:child_process';
import { createInterface } from 'node:readline';
import * as Y from 'yjs';
import { syncDocument, type Channel } from '../src/lib/board/sync';
import { Emitter } from '../src/lib/emitter';
import type { Message } from '../src/lib/net/protocol';
import { BUILD_MS, build } from './keeper';
import { expect, test } from '@playwright/test';

type Events = { 'peer-up': [string]; 'peer-down': [string]; message: [string, Message] };

/** Passes messages between the browser's own code and the keeper's. */
class ToKeeper extends Emitter<Events> implements Channel {
  readonly canEdit = true;
  readonly sent: Message[] = [];
  isEditor(): boolean {
    return true;
  }
  send(message: Message): void {
    this.sent.push(message);
  }
}

class Exchange {
  #process: ChildProcess;
  #waiting: { resolve(answer: Uint8Array): void; reject(error: Error): void }[] = [];

  constructor(program: string) {
    this.#process = spawn(program, { stdio: ['pipe', 'pipe', 'inherit'] });
    createInterface(this.#process.stdout!).on('line', (line) =>
      this.#waiting.shift()!.resolve(new Uint8Array(Buffer.from(line, 'hex'))),
    );
    this.#process.once('exit', () => {
      for (const { reject } of this.#waiting) reject(new Error('The keeper ended'));
    });
  }

  ask(
    request: 'u' | 's' | 'q' | 'd' | 'a',
    data: Uint8Array = new Uint8Array(),
  ): Promise<Uint8Array> {
    this.#process.stdin!.write(`${request}${Buffer.from(data).toString('hex')}\n`);
    return new Promise((resolve, reject) => this.#waiting.push({ resolve, reject }));
  }

  close(): void {
    this.#process.kill();
  }
}

/** A side of the board, with everything that the app stores in documents. */
class Side {
  readonly doc = new Y.Doc();
  readonly channel = new ToKeeper();
  readonly items = this.doc.getMap<Y.Map<unknown>>('items');
  readonly undo = new Y.UndoManager(this.items, { captureTimeout: 0 });
  readonly stop = syncDocument(this.doc, this.channel);

  edit(random: () => number): void {
    const pick = (count: number) => Math.floor(random() * count);
    const ids = [...this.items.keys()];
    const item = ids.length > 0 ? this.items.get(ids[pick(ids.length)]!) : undefined;
    const action = pick(10);
    if (!item || action < 2) {
      const made = new Y.Map<unknown>();
      made.set('text', new Y.Text('moss 🌿 '));
      made.set('points', Y.Array.from([1, 2.5, -3]));
      made.set('cells', new Y.Map([['A1', 'x']]));
      made.set('asset', pick(16).toString(16).repeat(64));
      this.items.set(`item-${pick(12)}`, made);
      return;
    }
    const written = item.get('text') as Y.Text;
    const points = item.get('points') as Y.Array<unknown>;
    if (action === 2) this.items.delete(ids[pick(ids.length)]!);
    else if (action === 3) written.insert(pick(written.length + 1), 'ä🔥b');
    else if (action === 4) written.delete(0, pick(written.length + 1));
    else if (action === 5) written.format(0, pick(written.length + 1), { bold: pick(2) === 0 });
    else if (action === 6)
      points.insert(pick(points.length + 1), [random(), { deep: [null, true] }]);
    else if (action === 7) points.delete(0, pick(points.length + 1));
    else if (action === 8) this.undo.undo();
    else this.undo.redo();
  }
}

/** Repeatable, so that a failure can be looked at again. */
function randomFrom(seed: number): () => number {
  return () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 2 ** 32;
  };
}

let program = '';
test.beforeAll(async () => {
  test.setTimeout(BUILD_MS);
  program = await build('--example', 'exchange');
});

for (const seed of [1, 2, 3, 4]) {
  test(`documents stay the same as in the browser, round ${seed}`, async () => {
    const random = randomFrom(seed);
    const keeper = new Exchange(program);
    const sides = [new Side(), new Side()];

    /** Delivers what was sent, or loses some of it. Returns whether anything moved. */
    const deliver = async (loss: number): Promise<boolean> => {
      let moved = false;
      for (const side of sides) {
        const other = sides.find((one) => one !== side)!;
        for (const message of side.channel.sent.splice(0)) {
          if (random() < loss) continue;
          if (message.kind === 'sync-update') {
            const news = await keeper.ask('u', message.data);
            if (news.length === 0) continue;
            moved = true;
            // The keeper itself passes nothing on, but members compare with it.
            if (random() < 0.5) other.channel.emit('message', 'keeper', { ...message, data: news });
          } else if (message.kind === 'sync-state') {
            const data = await keeper.ask('s', message.data);
            if (data.length === 0) continue;
            moved = true;
            side.channel.emit('message', 'keeper', { kind: 'sync-update', data });
          }
        }
      }
      return moved;
    };
    /** What happens when a member meets the keeper, or every few seconds. */
    const compare = async (side: Side) => {
      side.channel.emit('peer-up', 'keeper');
      const data = await keeper.ask('q');
      side.channel.emit('message', 'keeper', { kind: 'sync-state', data });
    };

    for (let step = 0; step < 250; step += 1) {
      sides[Math.floor(random() * 2)]!.edit(random);
      if (random() < 0.4) await deliver(0.3);
      if (random() < 0.05) await compare(sides[Math.floor(random() * 2)]!);
    }
    for (let round = 0; round < 3; round += 1) {
      for (const side of sides) await compare(side);
      await deliver(0);
    }

    // Everyone has the same, and nobody has anything left to say about it.
    for (const side of sides) await compare(side);
    expect(await deliver(0)).toBe(false);
    const [one, two] = sides.map(({ doc }) => doc);
    expect(one!.getMap('items').size).toBeGreaterThan(0);
    expect(one!.getMap('items').toJSON()).toEqual(two!.getMap('items').toJSON());
    const copy = new Y.Doc();
    Y.applyUpdate(copy, await keeper.ask('d'));
    expect(copy.getMap('items').toJSON()).toEqual(one!.getMap('items').toJSON());
    const snapshot = Y.decodeSnapshot(await keeper.ask('q'));
    expect(Y.equalSnapshots(snapshot, Y.snapshot(one!))).toBe(true);
    for (const [id, item] of one!.getMap<Y.Map<unknown>>('items')) {
      const same = copy.getMap<Y.Map<unknown>>('items').get(id)!;
      expect((same.get('text') as Y.Text).toDelta()).toEqual(
        (item.get('text') as Y.Text).toDelta(),
      );
    }

    const named = [...one!.getMap<Y.Map<unknown>>('items').values()].map((item) =>
      item.get('asset'),
    );
    const found =
      Buffer.from(await keeper.ask('a'))
        .toString('hex')
        .match(/.{64}/g) ?? [];
    expect(found.sort()).toEqual([...new Set(named)].sort());
    for (const { stop } of sides) stop();
    keeper.close();
  });
}
