/** Keeps a Yjs document identical across everyone in the room. */
import * as Y from 'yjs';
import type { Message } from '../net/protocol';

/** The part of a session that shared state needs. */
export interface Channel {
  /** Whether we may change the board. */
  readonly canEdit: boolean;
  /** Whether a connected peer may. */
  isEditor(peer: string): boolean;
  /** Delivers only what the sender is allowed to send. */
  on(event: 'peer-up' | 'peer-down', handler: (peer: string) => void): () => void;
  on(event: 'message', handler: (peer: string, message: Message) => void): () => void;
  send(message: Message, peer?: string): void;
}

/** How often to compare notes, for peers that cannot reach each other directly. */
const RECONCILE_MS = 12_000;

export function syncDocument(doc: Y.Doc, channel: Channel): () => void {
  const snapshot = () => Y.encodeSnapshot(Y.snapshot(doc));

  const onUpdate = (data: Uint8Array, origin: unknown) => {
    if (origin !== channel && channel.canEdit) channel.send({ kind: 'sync-update', data });
  };
  doc.on('update', onUpdate);

  const stopPeers = channel.on('peer-up', (peer) => {
    channel.send({ kind: 'sync-state', data: snapshot() }, peer);
  });

  const stopMessages = channel.on('message', (peer, message) => {
    if (message.kind === 'sync-update') {
      Y.applyUpdate(doc, message.data, channel);
    } else if (message.kind === 'sync-state') {
      // Nobody would accept it from us.
      if (!channel.canEdit) return;
      const theirs = Y.decodeSnapshot(message.data);
      if (Y.equalSnapshots(theirs, Y.snapshot(doc))) return;
      const data = Y.encodeStateAsUpdate(doc, Y.encodeStateVector(theirs.sv));
      channel.send({ kind: 'sync-update', data }, peer);
    }
  });

  const timer = setInterval(
    () => channel.send({ kind: 'sync-state', data: snapshot() }),
    RECONCILE_MS,
  );

  return () => {
    clearInterval(timer);
    doc.off('update', onUpdate);
    stopPeers();
    stopMessages();
  };
}
