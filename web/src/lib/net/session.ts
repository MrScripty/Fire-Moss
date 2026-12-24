/** A live membership in one room: decodes traffic and hands it to subscribers. */
import init, { RoomNode, invitesEditor, isMemory } from '../../generated/net/fire_moss_net';
import { Emitter } from '../emitter';
import { claimIdentity, type Identity } from './identity';
import { decodeMessage, encodeMessage, maySend, type Control, type Message } from './protocol';
import type { NetSettings } from './settings';

let ready: Promise<unknown> | undefined;

/** What a session starts from, besides the settings. */
export interface Membership {
  invite: string;
  /** What `memory` returned for this board last time. */
  memory?: Uint8Array | undefined;
}

/** Loads the networking module. Must finish before any other use of it. */
export function loadNetworking(): Promise<unknown> {
  ready ??= init();
  return ready;
}

export type SessionEvents = {
  online: [boolean];
  'peer-up': [peer: string];
  'peer-down': [peer: string];
  /** Only what the sender is allowed to send. */
  message: [peer: string, message: Message];
  datagram: [peer: string, data: Uint8Array];
  'room-full': [];
  /** The board has a new link. The session carries on under it by itself. */
  moved: [by: string, invite: string];
  /** Our link was replaced, and whoever says so may not give us the new one. */
  'link-replaced': [];
};

export class Session extends Emitter<SessionEvents> {
  readonly peers = new Set<string>();
  readonly id: string;
  readonly canEdit: boolean;
  #editors = new Set<string>();
  #node: RoomNode;
  #identity: Identity;
  #closed = false;

  private constructor(node: RoomNode, identity: Identity, canEdit: boolean) {
    super();
    this.#node = node;
    this.#identity = identity;
    this.id = node.id;
    this.canEdit = canEdit;
  }

  /** Subscribe to events, then call `start`; nothing is delivered before that. */
  static async join({ invite, memory }: Membership, settings: NetSettings): Promise<Session> {
    await loadNetworking();
    if (memory && !isMemory(memory)) {
      // People who were away while the link was replaced will have to ask.
      console.warn('The stored list of members is damaged and was left out');
      memory = undefined;
    }
    const identity = await claimIdentity();
    try {
      const node = await RoomNode.spawn(
        identity.secretKey,
        invite,
        settings.relayUrl,
        settings.lookupUrl,
        memory,
      );
      return new Session(node, identity, invitesEditor(invite));
    } catch (error) {
      identity.release();
      throw error;
    }
  }

  start(): void {
    void this.#run();
  }

  async #run(): Promise<void> {
    while (!this.#closed) {
      const event = await this.#node.nextEvent();
      if (!event) return;
      const { kind, peer, data, fromEditor, invite } = event;
      event.free();
      try {
        if (kind === 'moved' && peer && invite) this.emit('moved', peer, invite);
        else this.#dispatch(kind, peer, data, fromEditor);
      } catch (error) {
        // One bad message must not stop delivery of the rest.
        console.error(`Handling a ${kind} event failed`, error);
      }
    }
  }

  #dispatch(
    kind: string,
    peer: string | undefined,
    data: Uint8Array | undefined,
    fromEditor: boolean,
  ): void {
    if (kind === 'online' || kind === 'offline') {
      this.emit('online', kind === 'online');
    } else if (kind === 'room-full') {
      this.emit('room-full');
    } else if (kind === 'link-replaced') {
      this.emit('link-replaced');
    } else if (peer && kind === 'peer-up') {
      this.peers.add(peer);
      if (fromEditor) this.#editors.add(peer);
      else this.#editors.delete(peer);
      this.emit('peer-up', peer);
    } else if (peer && kind === 'peer-down') {
      this.peers.delete(peer);
      this.#editors.delete(peer);
      this.emit('peer-down', peer);
    } else if (peer && data && kind === 'datagram') {
      this.emit('datagram', peer, data);
    } else if (peer && data && kind === 'message') {
      const message = decodeMessage(data);
      if (!message) console.warn('Ignored a message this version does not understand');
      else if (!maySend(message, fromEditor)) {
        console.warn(`Ignored a ${message.kind} message from someone who may only look`);
      } else this.emit('message', peer, message);
    }
  }

  /** Whether a connected peer has proven that it may change the board. */
  isEditor(peer: string): boolean {
    return this.#editors.has(peer);
  }

  /**
   * An invite that includes our current address and some connected members.
   * Nobody can give away more than they have. There is room for four members, and
   * those in `first` come before others.
   */
  invite(canEdit: boolean, first: string[]): string {
    const invite = this.#node.invite(canEdit, first);
    if (!invite) throw new Error('Only someone who can edit can invite others to edit');
    return invite;
  }

  /** To be stored with the invite after each `peer-up` and `moved`. */
  memory(): Uint8Array {
    return this.#node.memory();
  }

  /** The ids of everyone who may return, whether or not they are here. */
  members(): string[] {
    return this.#node.members();
  }

  /** Shuts out everyone but `stay`. Done when `moved` arrives. */
  replaceLink(stay: string[]): void {
    this.#node.replaceLink(stay);
  }

  send(message: Message, peer?: string): void {
    if (this.#closed) return;
    this.#node.send(encodeMessage(message), peer);
  }

  sendControl(control: Control, peer?: string): void {
    this.send({ kind: 'control', control }, peer);
  }

  sendDatagram(data: Uint8Array, peer: string): void {
    if (this.#closed) return;
    this.#node.sendDatagram(data, peer);
  }

  addAsset(data: Uint8Array): Promise<string> {
    return this.#node.addAsset(data);
  }

  async fetchAsset(
    hash: string,
    maxSize: number,
    onProgress: (received: number) => void,
  ): Promise<Uint8Array> {
    return this.#node.fetchAsset(hash, maxSize, onProgress);
  }

  async close(): Promise<void> {
    if (this.#closed) return;
    this.#closed = true;
    await this.#node.shutdown();
    this.#identity.release();
  }
}
