/**
 * Messages exchanged between members of a room.
 *
 * Reliable messages start with a kind byte. Datagrams carry voice only and
 * have their own layout. Everything is decoded into checked values here, so
 * the rest of the app never touches raw peer data.
 */
import { assetHash, finite, hexColor, isRecord, oneOf, text } from '../decode';
import { decodeWorkMessage, type WorkMessage } from '../offers/messages';

const enum Kind {
  SyncState = 0,
  SyncUpdate = 1,
  Presence = 2,
  Control = 3,
  ScreenFrame = 4,
}

export type Signal =
  | { kind: 'description'; type: 'offer' | 'answer'; sdp: string }
  | { kind: 'candidate'; candidate: RTCIceCandidateInit };

export type Control =
  | { t: 'rtc'; signal: Signal }
  /** A chunk of a stroke that is still being drawn. */
  | { t: 'stroke'; id: string; color: string; size: number; points: number[] }
  | { t: 'stroke-end'; id: string }
  /** Asks everyone to come and look at a comment. */
  | { t: 'show-comment'; id: string }
  /** The last screen picture was shown, so the next one may be sent. */
  | { t: 'frame-shown' }
  /** Nobody offered this file over iroh. Whoever has it saved should. */
  | { t: 'asset-wanted'; hash: string }
  /** One member has another's models make something. */
  | WorkMessage;

export type Message =
  | { kind: 'sync-state'; data: Uint8Array }
  | { kind: 'sync-update'; data: Uint8Array }
  | { kind: 'presence'; data: Uint8Array }
  | { kind: 'control'; control: Control }
  /** One JPEG picture of a shared screen, for peers without a direct link. */
  | { kind: 'screen-frame'; data: Uint8Array };

/**
 * What changes the board may only come from someone who can edit it. Every
 * member decides this for itself about what it receives: what a viewer's own
 * program holds back is no protection against a modified one.
 */
const CHANGES_BOARD: Record<Exclude<Message['kind'], 'control'> | Control['t'], boolean> = {
  /** Asks for what the sender does not have yet. */
  'sync-state': false,
  'sync-update': true,
  /** People speak for themselves only (see `People`). */
  presence: false,
  /** Voice and files use the same direct connection as shared screens. */
  rtc: false,
  /** Shows on everyone's board while it is drawn. */
  stroke: true,
  'stroke-end': true,
  /** Sharing a screen puts it on the board. */
  'screen-frame': true,
  /** Takes people away from what they are doing. */
  'show-comment': true,
  /** Whoever watches a screen says this. */
  'frame-shown': false,
  'asset-wanted': false,
  /** Uses someone else's computer to make something for the board. */
  'work-ask': true,
  /** Only ends what the sender asked for. */
  'work-stop': false,
  /** What comes back ends up on the board. */
  'work-place': true,
  'work-text': true,
  'work-done': true,
  'work-ended': true,
};

export function maySend(message: Message, canEdit: boolean): boolean {
  return canEdit || !CHANGES_BOARD[message.kind === 'control' ? message.control.t : message.kind];
}

const encoder = new TextEncoder();
const decoder = new TextDecoder('utf-8', { fatal: true });

function tagged(kind: Kind, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(data.length + 1);
  out[0] = kind;
  out.set(data, 1);
  return out;
}

export function encodeMessage(message: Message): Uint8Array {
  switch (message.kind) {
    case 'sync-state':
      return tagged(Kind.SyncState, message.data);
    case 'sync-update':
      return tagged(Kind.SyncUpdate, message.data);
    case 'presence':
      return tagged(Kind.Presence, message.data);
    case 'control':
      return tagged(Kind.Control, encoder.encode(JSON.stringify(message.control)));
    case 'screen-frame':
      return tagged(Kind.ScreenFrame, message.data);
  }
}

/** Returns null for anything this version does not understand. */
export function decodeMessage(bytes: Uint8Array): Message | null {
  const data = bytes.subarray(1);
  switch (bytes[0]) {
    case Kind.SyncState:
      return { kind: 'sync-state', data };
    case Kind.SyncUpdate:
      return { kind: 'sync-update', data };
    case Kind.Presence:
      return { kind: 'presence', data };
    case Kind.Control: {
      const control = decodeControl(data);
      return control && { kind: 'control', control };
    }
    case Kind.ScreenFrame:
      return data.length <= MAX_SCREEN_FRAME ? { kind: 'screen-frame', data } : null;
    default:
      return null;
  }
}

const MAX_SDP = 100_000;
export const MAX_STROKE_CHUNK = 3000;
export const MAX_SCREEN_FRAME = 2 * 1024 * 1024;

function decodeControl(data: Uint8Array): Control | null {
  let value: unknown;
  try {
    value = JSON.parse(decoder.decode(data));
  } catch {
    return null;
  }
  if (!isRecord(value)) return null;
  switch (value.t) {
    case 'rtc': {
      const signal = decodeSignal(value.signal);
      return signal && { t: 'rtc', signal };
    }
    case 'stroke': {
      const id = text(value.id, 64);
      const color = hexColor(value.color);
      const size = finite(value.size, 0.1, 1000);
      const points = decodeNumbers(value.points, MAX_STROKE_CHUNK);
      if (!id || !color || size === null || !points || points.length % 3 !== 0) return null;
      return { t: 'stroke', id, color, size, points };
    }
    case 'stroke-end': {
      const id = text(value.id, 64);
      return id ? { t: 'stroke-end', id } : null;
    }
    case 'show-comment': {
      const id = text(value.id, 64);
      return id ? { t: 'show-comment', id } : null;
    }
    case 'frame-shown':
      return { t: 'frame-shown' };
    case 'asset-wanted': {
      const hash = assetHash(value.hash);
      return hash ? { t: 'asset-wanted', hash } : null;
    }
    default:
      return decodeWorkMessage(value);
  }
}

export function decodeNumbers(value: unknown, maxLength: number): number[] | null {
  if (!Array.isArray(value) || value.length > maxLength) return null;
  return value.every((n) => finite(n) !== null) ? (value as number[]) : null;
}

function decodeSignal(value: unknown): Signal | null {
  if (!isRecord(value)) return null;
  if (value.kind === 'description') {
    const type = oneOf(value.type, ['offer', 'answer']);
    const sdp = text(value.sdp, MAX_SDP);
    return type && sdp ? { kind: 'description', type, sdp } : null;
  }
  if (value.kind === 'candidate' && isRecord(value.candidate)) {
    const { candidate, sdpMid, sdpMLineIndex, usernameFragment } = value.candidate;
    const line = text(candidate, 2000);
    if (line === null) return null;
    return {
      kind: 'candidate',
      candidate: {
        candidate: line,
        sdpMid: text(sdpMid, 64),
        sdpMLineIndex: finite(sdpMLineIndex, 0, 1000),
        usernameFragment: text(usernameFragment, 256),
      },
    };
  }
  return null;
}

/** Voice datagram: a wrapping 32 bit sequence number followed by one Opus packet. */
export function encodeVoice(sequence: number, packet: Uint8Array): Uint8Array {
  const out = new Uint8Array(4 + packet.length);
  new DataView(out.buffer).setUint32(0, sequence, true);
  out.set(packet, 4);
  return out;
}

export function decodeVoice(bytes: Uint8Array): { sequence: number; packet: Uint8Array } | null {
  if (bytes.length <= 4) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return { sequence: view.getUint32(0, true), packet: bytes.subarray(4) };
}
