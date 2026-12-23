/** A live membership in one room: decodes traffic and hands it to subscribers. */
import init, { RoomNode } from '../../generated/net/fire_moss_net';
import { Emitter } from '../emitter';
import { claimIdentity, type Identity } from './identity';
import { decodeMessage, encodeMessage, type Control, type Message } from './protocol';
import type { NetSettings } from './settings';

let ready: Promise<unknown> | undefined;

/** Loads the networking module. Must finish before any other use of it. */
export function loadNetworking(): Promise<unknown> {
  ready ??= init();
  return ready;
}

export type SessionEvents = {
  online: [boolean];
  'peer-up': [peer: string];
  'peer-down': [peer: string];
  message: [peer: string, message: Message];
  datagram: [peer: string, data: Uint8Array];
  'room-full': [];
};

export class Session extends Emitter<SessionEvents> {
  readonly peers = new Set<string>();
  readonly id: string;
  #node: RoomNode;
  #identity: Identity;
  #closed = false;

  private constructor(node: RoomNode, identity: Identity) {
    super();
    this.#node = node;
    this.#identity = identity;
    this.id = node.id;
  }

  /** Subscribe to events, then call `start`; nothing is delivered before that. */
  static async join(invite: string, settings: NetSettings): Promise<Session> {
    await loadNetworking();
    const identity = await claimIdentity();
    try {
      const node = await RoomNode.spawn(
        identity.secretKey,
        invite,
        settings.relayUrl,
        settings.lookupUrl,
      );
      return new Session(node, identity);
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
      const { kind, peer, data } = event;
      event.free();
      try {
        this.#dispatch(kind, peer, data);
      } catch (error) {
        // One bad message must not stop delivery of the rest.
        console.error(`Handling a ${kind} event failed`, error);
      }
    }
  }

  #dispatch(kind: string, peer: string | undefined, data: Uint8Array | undefined): void {
    if (kind === 'online' || kind === 'offline') {
      this.emit('online', kind === 'online');
    } else if (kind === 'room-full') {
      this.emit('room-full');
    } else if (peer && kind === 'peer-up') {
      this.peers.add(peer);
      this.emit('peer-up', peer);
    } else if (peer && kind === 'peer-down') {
      this.peers.delete(peer);
      this.emit('peer-down', peer);
    } else if (peer && data && kind === 'datagram') {
      this.emit('datagram', peer, data);
    } else if (peer && data && kind === 'message') {
      const message = decodeMessage(data);
      if (message) this.emit('message', peer, message);
      else console.warn('Ignored a message this version does not understand');
    }
  }

  /** An invite that includes our current address and some connected members. */
  invite(): string {
    return this.#node.invite();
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
