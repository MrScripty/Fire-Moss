import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as Y from 'yjs';
import { People, makeUser, type Presence } from '../src/lib/board/presence.svelte';
import { syncDocument, type Channel } from '../src/lib/board/sync';
import { Emitter } from '../src/lib/emitter';
import type { Message } from '../src/lib/net/protocol';

/** Members joined by links that tests can cut. Delivery is immediate. */
class Network {
  readonly #members = new Map<string, Member>();
  readonly #links = new Set<string>();

  join(id: string): Member {
    const member = new Member(id, this);
    this.#members.set(id, member);
    return member;
  }

  connect(a: string, b: string) {
    this.#links.add([a, b].sort().join());
    this.#members.get(a)!.emit('peer-up', b);
    this.#members.get(b)!.emit('peer-up', a);
  }

  disconnect(a: string, b: string) {
    this.#links.delete([a, b].sort().join());
    this.#members.get(a)!.emit('peer-down', b);
    this.#members.get(b)!.emit('peer-down', a);
  }

  deliver(from: string, message: Message, to?: string) {
    for (const [id, member] of this.#members) {
      if (id === from || (to && id !== to)) continue;
      if (this.#links.has([from, id].sort().join())) member.emit('message', from, message);
    }
  }
}

type Events = { 'peer-up': [string]; 'peer-down': [string]; message: [string, Message] };

class Member extends Emitter<Events> implements Channel {
  constructor(
    readonly id: string,
    readonly network: Network,
  ) {
    super();
  }
  send(message: Message, peer?: string) {
    this.network.deliver(this.id, message, peer);
  }
}

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

function writer(network: Network, id: string) {
  const doc = new Y.Doc();
  syncDocument(doc, network.join(id));
  return doc.getText('t');
}

describe('document sync', () => {
  it('merges what was written apart, and keeps up afterwards', () => {
    const network = new Network();
    const [a, b] = [writer(network, 'a'), writer(network, 'b')];
    a.insert(0, 'left ');
    b.insert(0, 'right ');
    network.connect('a', 'b');
    expect(a.toString()).toBe(b.toString());
    expect(a.toString()).toContain('left ');
    expect(a.toString()).toContain('right ');
    a.insert(0, '1');
    b.insert(0, '2');
    expect(a.toString()).toBe(b.toString());
  });

  it('merges simultaneous edits at the same position', () => {
    const network = new Network();
    const [a, b] = [writer(network, 'a'), writer(network, 'b')];
    network.connect('a', 'b');
    a.insert(0, 'shared text');
    network.disconnect('a', 'b');
    a.insert(6, ' AAA');
    b.insert(6, ' BBB');
    b.delete(0, 2);
    network.connect('a', 'b');
    expect(a.toString()).toBe(b.toString());
    expect(a.toString()).toMatch(/^ared( AAA BBB| BBB AAA) text$/);
  });

  it('reaches people who are only connected through someone else', () => {
    const network = new Network();
    const [a, , c] = [writer(network, 'a'), writer(network, 'b'), writer(network, 'c')];
    network.connect('a', 'b');
    network.connect('b', 'c');
    a.insert(0, 'hello');
    expect(c.toString()).toBe('');
    vi.advanceTimersByTime(12_000);
    expect(c.toString()).toBe('hello');
  });

  it('stays quiet when everyone agrees', () => {
    const network = new Network();
    const a = writer(network, 'a');
    writer(network, 'b');
    network.connect('a', 'b');
    a.insert(0, 'hello');
    a.delete(0, 1);
    const deliver = vi.spyOn(network, 'deliver');
    vi.advanceTimersByTime(12_000);
    const kinds = deliver.mock.calls.map(([, message]) => message.kind);
    expect(kinds).toEqual(['sync-state', 'sync-state']);
  });
});

describe('presence', () => {
  const presence = (name: string): Presence => ({
    user: makeUser(name, '#112233'),
    pointer: null,
    view: { x: 0, y: 0, zoom: 1 },
    selection: [],
    editing: null,
    cell: null,
    screen: null,
    voice: null,
    presenting: null,
    following: null,
  });
  const person = (network: Network, id: string) => {
    const member = network.join(id);
    return { member, people: new People(new Y.Doc(), member, presence(id)) };
  };

  it('shows people while they are connected', () => {
    const network = new Network();
    const [a, b] = [person(network, 'a'), person(network, 'b')];
    network.connect('a', 'b');
    b.people.set('pointer', { x: 4, y: 5 });
    vi.advanceTimersByTime(100);
    expect(a.people.others.get('b')).toMatchObject({
      user: { name: 'b' },
      pointer: { x: 4, y: 5 },
    });
    network.disconnect('a', 'b');
    expect(a.people.others.size).toBe(0);
    expect(a.people.awareness.getStates().size).toBe(1);
  });

  it('does not let one person speak for another', () => {
    const network = new Network();
    const [a, b, mallory] = [person(network, 'a'), person(network, 'b'), person(network, 'm')];
    network.connect('a', 'b');
    network.connect('a', 'm');
    const send = vi.spyOn(b.member, 'send');
    b.people.set('selection', ['x']);
    vi.advanceTimersByTime(100);
    const [message] = send.mock.calls[0]!;
    mallory.member.send(message);
    b.people.set('pointer', { x: 1, y: 1 });
    vi.advanceTimersByTime(100);
    expect(a.people.others.get('m')?.user.name).toBe('m');
    expect(a.people.others.get('b')).toMatchObject({
      user: { name: 'b' },
      pointer: { x: 1, y: 1 },
    });
  });
});
