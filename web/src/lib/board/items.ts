/**
 * What can be placed on a board.
 *
 * Items live in a shared Yjs document that anyone in the room can write, so
 * `decodeItem` checks every field before the app uses it.
 */
import * as Y from 'yjs';
import { assetHash, finite, hexColor, isRecord, oneOf, text } from '../decode';
import { decodeNumbers } from '../net/protocol';

export const TONES = ['paper', 'moss', 'ember', 'sky', 'sun', 'clear'] as const;
export type Tone = (typeof TONES)[number];

export const SHAPES = ['rectangle', 'ellipse', 'line', 'arrow'] as const;
export type ShapeKind = (typeof SHAPES)[number];

export const MODEL_FORMATS = ['glb', 'stl', 'obj'] as const;
export type ModelFormat = (typeof MODEL_FORMATS)[number];

/** Only types browsers display passively; anything else is offered as a file. */
export const IMAGE_TYPES = [
  'image/png',
  'image/jpeg',
  'image/gif',
  'image/webp',
  'image/avif',
  'image/svg+xml',
] as const;
export const AUDIO_TYPES = [
  'audio/mpeg',
  'audio/mp4',
  'audio/aac',
  'audio/ogg',
  'audio/wav',
  'audio/webm',
  'audio/flac',
] as const;
export const VIDEO_TYPES = ['video/mp4', 'video/webm', 'video/ogg'] as const;

export const MAX_ASSET_BYTES = 100 * 1024 * 1024;
export const MIN_SIZE = 16;
/** x, y and pressure for each of up to 20,000 points. */
export const MAX_STROKE_NUMBERS = 60_000;

/** `at` is the sender's clock (ms since the epoch) when `position` was true. */
export interface Playback {
  playing: boolean;
  position: number;
  at: number;
}

interface Base {
  id: string;
  x: number;
  y: number;
  w: number;
  h: number;
  z: number;
}

interface WithAsset extends Base {
  asset: string;
  name: string;
  bytes: number;
}

export interface NoteItem extends Base {
  type: 'note';
  tone: Tone;
  text: string;
}

export interface StrokeItem extends Base {
  type: 'stroke';
  color: string;
  size: number;
  /** x, y, pressure triples: tenths of a unit in the original box, 0 to 100. */
  points: number[];
  /** Size of the box the points were drawn in. */
  boxW: number;
  boxH: number;
}

export interface ShapeItem extends Base {
  type: 'shape';
  shape: ShapeKind;
  color: string;
  size: number;
  /** For lines: whether they start at the right or bottom edge. */
  flipX: boolean;
  flipY: boolean;
}

export interface ImageItem extends WithAsset {
  type: 'image';
  mime: (typeof IMAGE_TYPES)[number];
}

export interface MediaItem extends WithAsset {
  type: 'audio' | 'video';
  mime: (typeof AUDIO_TYPES)[number] | (typeof VIDEO_TYPES)[number];
  playback: Playback;
}

export interface ModelItem extends WithAsset {
  type: 'model';
  format: ModelFormat;
  yaw: number;
  pitch: number;
  /** Camera distance relative to the one that fits the model exactly. */
  distance: number;
}

export interface FileItem extends WithAsset {
  type: 'file';
}

export type Item = NoteItem | StrokeItem | ShapeItem | ImageItem | MediaItem | ModelItem | FileItem;

export type ItemType = Item['type'];

/** The fields of a new item; its id and stacking order are assigned on insert. */
export type NewItem = Item extends infer T ? (T extends Item ? Omit<T, 'id' | 'z'> : never) : never;

export const STOPPED: Playback = { playing: false, position: 0, at: 0 };

/** Returns null when the entry is damaged or from a newer version. */
export function decodeItem(id: string, entry: Y.Map<unknown>): Item | null {
  const x = finite(entry.get('x'));
  const y = finite(entry.get('y'));
  const w = finite(entry.get('w'), 0.1, 1e6);
  const h = finite(entry.get('h'), 0.1, 1e6);
  const z = finite(entry.get('z')) ?? 0;
  if (x === null || y === null || w === null || h === null) return null;
  const base: Base = { id, x, y, w, h, z };

  switch (entry.get('type')) {
    case 'note': {
      const content = entry.get('text');
      if (!(content instanceof Y.Text)) return null;
      const tone = oneOf(entry.get('tone'), TONES) ?? 'paper';
      return { ...base, type: 'note', tone, text: content.toString() };
    }
    case 'stroke': {
      const color = hexColor(entry.get('color'));
      const size = finite(entry.get('size'), 0.1, 1000);
      const points = decodeNumbers(entry.get('points'), MAX_STROKE_NUMBERS);
      const boxW = finite(entry.get('boxW'), 0.1);
      const boxH = finite(entry.get('boxH'), 0.1);
      if (!color || !size || !points || points.length % 3 !== 0 || !boxW || !boxH) return null;
      return { ...base, type: 'stroke', color, size, points, boxW, boxH };
    }
    case 'shape': {
      const shape = oneOf(entry.get('shape'), SHAPES);
      const color = hexColor(entry.get('color'));
      const size = finite(entry.get('size'), 0.1, 1000);
      if (!shape || !color || !size) return null;
      const flipX = entry.get('flipX') === true;
      const flipY = entry.get('flipY') === true;
      return { ...base, type: 'shape', shape, color, size, flipX, flipY };
    }
    case 'image': {
      const file = decodeAsset(entry);
      const mime = oneOf(entry.get('mime'), IMAGE_TYPES);
      return file && mime && { ...base, ...file, type: 'image', mime };
    }
    case 'audio':
    case 'video': {
      const type = entry.get('type') as 'audio' | 'video';
      const file = decodeAsset(entry);
      const mime = oneOf(entry.get('mime'), type === 'audio' ? AUDIO_TYPES : VIDEO_TYPES);
      const playback = decodePlayback(entry.get('playback'));
      return file && mime && { ...base, ...file, type, mime, playback };
    }
    case 'model': {
      const file = decodeAsset(entry);
      const format = oneOf(entry.get('format'), MODEL_FORMATS);
      if (!file || !format) return null;
      const yaw = finite(entry.get('yaw')) ?? 0;
      const pitch = finite(entry.get('pitch'), -1.55, 1.55) ?? 0;
      const distance = finite(entry.get('distance'), 0.1, 20) ?? 1;
      return { ...base, ...file, type: 'model', format, yaw, pitch, distance };
    }
    case 'file': {
      const file = decodeAsset(entry);
      return file && { ...base, ...file, type: 'file' };
    }
    default:
      return null;
  }
}

function decodeAsset(entry: Y.Map<unknown>): { asset: string; name: string; bytes: number } | null {
  const asset = assetHash(entry.get('asset'));
  const name = text(entry.get('name'), 300);
  const bytes = finite(entry.get('bytes'), 0, MAX_ASSET_BYTES);
  return asset && name !== null && bytes !== null ? { asset, name, bytes } : null;
}

function decodePlayback(value: unknown): Playback {
  if (!isRecord(value)) return STOPPED;
  const position = finite(value.position, 0);
  const at = finite(value.at, 0, 1e15);
  if (position === null || at === null) return STOPPED;
  return { playing: value.playing === true, position, at };
}

/** Where a clip should be at time `now`. */
export function playbackPosition(playback: Playback, now: number): number {
  if (!playback.playing) return playback.position;
  // A sender whose clock runs ahead must not make us seek before the start.
  return playback.position + Math.max(0, now - playback.at) / 1000;
}
