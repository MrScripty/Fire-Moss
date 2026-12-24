/**
 * Who is here and what they are doing.
 *
 * Built on Yjs awareness so collaborative text cursors work, with one extra
 * rule: a peer may only speak for itself. Its connection is authenticated, so
 * nobody can move someone else's cursor or fake their name.
 */
import { SvelteMap } from 'svelte/reactivity';
import * as decoding from 'lib0/decoding';
import {
  Awareness,
  applyAwarenessUpdate,
  encodeAwarenessUpdate,
  removeAwarenessStates,
} from 'y-protocols/awareness';
import type * as Y from 'yjs';
import { finite, hexColor, isRecord, text } from '../decode';
import type { Channel } from './sync';

export interface User {
  name: string;
  color: string;
  /** Used behind selected text. */
  colorLight: string;
}

export interface View {
  x: number;
  y: number;
  zoom: number;
}

export interface Presence {
  user: User;
  /** Pointer position on the board, or null when it is elsewhere. */
  pointer: { x: number; y: number } | null;
  view: View;
  selection: string[];
  /** The item whose content is being used, such as a note. */
  editing: string | null;
  /** The spreadsheet cell being edited, within `editing`. */
  cell: string | null;
  /** The item that shows this person's screen, while they share it. */
  screen: string | null;
  /** null when not in the voice chat. */
  voice: { muted: boolean } | null;
  /** Files and folders on this person's computer that the board keeps up with. */
  linked?: LinkedNote[];
}

export interface LinkedNote {
  name: string;
  kind: 'file' | 'folder';
}

const MAX_NAME = 40;
const MAX_SELECTION = 500;
export const MAX_LINKED = 20;
const SEND_INTERVAL_MS = 40;

export const COLORS = [
  '#b3203a',
  '#2f6b34',
  '#1f5f8b',
  '#8a4b0f',
  '#6a3d8f',
  '#0f6f6a',
  '#9c2f78',
  '#4d5a12',
] as const;

export function makeUser(name: string, color: string): User {
  return { name: name.trim().slice(0, MAX_NAME) || 'Guest', color, colorLight: `${color}33` };
}

export function decodePresence(state: unknown): Presence | null {
  if (!isRecord(state) || !isRecord(state.user) || !isRecord(state.view)) return null;
  const name = text(state.user.name, MAX_NAME);
  const color = hexColor(state.user.color);
  const x = finite(state.view.x);
  const y = finite(state.view.y);
  const zoom = finite(state.view.zoom, 0.001, 1000);
  if (!name || !color || state.user.colorLight !== `${color}33`) return null;
  if (x === null || y === null || zoom === null) return null;

  let pointer: Presence['pointer'] = null;
  if (isRecord(state.pointer)) {
    const px = finite(state.pointer.x);
    const py = finite(state.pointer.y);
    if (px !== null && py !== null) pointer = { x: px, y: py };
  }
  const selection = Array.isArray(state.selection)
    ? state.selection.filter((id) => text(id, 64) !== null).slice(0, MAX_SELECTION)
    : [];
  const linked: LinkedNote[] = [];
  for (const each of Array.isArray(state.linked) ? state.linked.slice(0, MAX_LINKED) : []) {
    const label = isRecord(each) ? text(each.name, 300) : null;
    if (label) linked.push({ name: label, kind: each.kind === 'file' ? 'file' : 'folder' });
  }
  return {
    user: { name, color, colorLight: `${color}33` },
    pointer,
    view: { x, y, zoom },
    selection,
    editing: text(state.editing, 64),
    cell: text(state.cell, 8),
    screen: text(state.screen, 64),
    voice: isRecord(state.voice) ? { muted: state.voice.muted === true } : null,
    ...(linked.length > 0 && { linked }),
  };
}

interface Claim {
  client: number;
  state: unknown;
}

function readClaims(update: Uint8Array): Claim[] {
  const reader = decoding.createDecoder(update);
  const count = decoding.readVarUint(reader);
  const claims: Claim[] = [];
  for (let i = 0; i < count; i += 1) {
    const client = decoding.readVarUint(reader);
    decoding.readVarUint(reader);
    claims.push({ client, state: JSON.parse(decoding.readVarString(reader)) });
  }
  return claims;
}

export class People {
  /** Everyone else, by endpoint id. */
  readonly others = new SvelteMap<string, Presence>();
  readonly awareness: Awareness;
  #channel: Channel;
  /** Which Yjs client each peer speaks for. */
  #clients = new Map<string, number>();
  #stop: (() => void)[] = [];
  #sendTimer: ReturnType<typeof setTimeout> | undefined;
  #lastSent = 0;

  constructor(doc: Y.Doc, channel: Channel, initial: Presence) {
    this.awareness = new Awareness(doc);
    this.#channel = channel;
    this.awareness.setLocalState({ ...initial });

    const onUpdate = (_: unknown, origin: unknown) => {
      if (origin === 'local') this.#scheduleSend();
    };
    this.awareness.on('update', onUpdate);
    this.#stop.push(
      () => this.awareness.off('update', onUpdate),
      channel.on('peer-up', (peer) => this.#send(peer)),
      channel.on('peer-down', (peer) => this.#forget(peer)),
      channel.on('message', (peer, message) => {
        if (message.kind === 'presence') this.#receive(peer, message.data);
      }),
    );
  }

  set<K extends keyof Presence>(field: K, value: Presence[K]): void {
    this.awareness.setLocalStateField(field, value);
  }

  /** Coalesces bursts such as pointer movement into one message per interval. */
  #scheduleSend(): void {
    if (this.#sendTimer !== undefined) return;
    const wait = Math.max(0, this.#lastSent + SEND_INTERVAL_MS - performance.now());
    this.#sendTimer = setTimeout(() => {
      this.#sendTimer = undefined;
      this.#lastSent = performance.now();
      this.#send();
    }, wait);
  }

  #send(peer?: string): void {
    const data = encodeAwarenessUpdate(this.awareness, [this.awareness.clientID]);
    this.#channel.send({ kind: 'presence', data }, peer);
  }

  #receive(peer: string, data: Uint8Array): void {
    const [claim, ...rest] = readClaims(data);
    if (!claim || rest.length > 0 || claim.client === this.awareness.clientID) return;
    const presence = decodePresence(claim.state);
    if (!presence) return;
    const taken = [...this.#clients].some(([id, c]) => c === claim.client && id !== peer);
    if (taken) return;
    const previous = this.#clients.get(peer);
    if (previous !== undefined && previous !== claim.client) this.#forget(peer);
    this.#clients.set(peer, claim.client);
    applyAwarenessUpdate(this.awareness, data, 'remote');
    this.others.set(peer, presence);
  }

  #forget(peer: string): void {
    const client = this.#clients.get(peer);
    this.#clients.delete(peer);
    this.others.delete(peer);
    if (client !== undefined) removeAwarenessStates(this.awareness, [client], 'remote');
  }

  destroy(): void {
    clearTimeout(this.#sendTimer);
    for (const stop of this.#stop) stop();
    this.awareness.destroy();
  }
}
