import type { Channel } from '../src/lib/board/sync';
import { Emitter } from '../src/lib/emitter';
import { maySend, type Message } from '../src/lib/net/protocol';

/** Members joined by links that tests can cut. Delivery is immediate. */
export class Network {
  readonly #members = new Map<string, Member>();
  readonly #links = new Set<string>();

  join(id: string, canEdit = true): Member {
    const member = new Member(id, this, canEdit);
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

  isEditor(id: string): boolean {
    return this.#members.get(id)!.canEdit;
  }

  deliver(from: string, message: Message, to?: string) {
    for (const [id, member] of this.#members) {
      if (id === from || (to && id !== to)) continue;
      // Every receiver decides this for itself, as sessions do.
      if (!maySend(message, this.isEditor(from))) continue;
      if (this.#links.has([from, id].sort().join())) member.emit('message', from, message);
    }
  }
}

type Events = { 'peer-up': [string]; 'peer-down': [string]; message: [string, Message] };

export class Member extends Emitter<Events> implements Channel {
  constructor(
    readonly id: string,
    readonly network: Network,
    readonly canEdit: boolean,
  ) {
    super();
  }
  isEditor(peer: string) {
    return this.network.isEditor(peer);
  }
  send(message: Message, peer?: string) {
    this.network.deliver(this.id, message, peer);
  }
}
