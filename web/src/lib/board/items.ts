/**
 * What can be placed on a board.
 *
 * Items live in a shared Yjs document that anyone in the room can write, so
 * `decodeItem` checks every field before the app uses it.
 */
import * as Y from 'yjs';
import { assetHash, finite, hexColor, isRecord, oneOf, text } from '../decode';
import { decodeNumbers } from '../net/protocol';
import { MAX_CELL_TEXT, MAX_COLUMNS, MAX_ROWS, parseRef } from '../sheet/grid';
import type { Version } from '../versions/versions';

export const TONES = ['paper', 'moss', 'ember', 'sky', 'sun', 'clear'] as const;
export type Tone = (typeof TONES)[number];

/** Stored for ink that stands out from the board, whatever the theme. */
export const PLAIN_INK = '#1c2b21';

/** Shapes that enclose an area. They can be filled and labelled. */
export const BOXES = ['rectangle', 'pill', 'ellipse', 'diamond', 'cylinder'] as const;
/** Shapes with two ends, each of which can hold on to another item. */
export const LINES = ['line', 'arrow'] as const;
export const SHAPES = [...BOXES, ...LINES] as const;
export type BoxKind = (typeof BOXES)[number];
export type LineKind = (typeof LINES)[number];
export type ShapeKind = BoxKind | LineKind;

export const ROUTES = ['straight', 'elbow'] as const;
export type Route = (typeof ROUTES)[number];
export type Bend = 'across' | 'down';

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
export const MAX_AREA_TITLE = 120;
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
  /** The gallery this belongs to, which then decides where it is shown. */
  gallery: string | null;
  /** Order within the gallery. */
  slot: number;
  /** Not stored like this: every version there was, the one on show last. See `versions.ts`. */
  versions: Version[];
}

export interface NoteItem extends Base {
  type: 'note';
  tone: Tone;
  text: string;
  /** Which of its two contents the note shows. Both are kept. */
  view: 'text' | 'sheet';
  /** What was typed into each cell, by reference such as `B3`. */
  cells: Record<string, string>;
  rows: number;
  columns: number;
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
  /** Background of an enclosed area; `clear` for none. */
  fill: Tone;
  text: string;
  /** For lines: the items their ends hold on to. */
  from: string | null;
  to: string | null;
  route: Route;
  /** Not stored: whether an elbow leaves sideways, or up and down. */
  bend: Bend;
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

/** Someone's screen. Only the item is stored; the picture is a live stream. */
export interface ScreenItem extends Base {
  type: 'screen';
  /** Endpoint id of the person sharing. */
  owner: string;
}

/** Anything that is a file. Several of one type can share a gallery. */
export type FileLike = ImageItem | MediaItem | ModelItem | FileItem;
export type FileLikeType = FileLike['type'];
export const FILE_LIKE_TYPES = ['image', 'audio', 'video', 'model', 'file'] as const;

export interface GalleryItem extends Base {
  type: 'gallery';
  kind: FileLikeType;
  /** The member on show, for everyone. */
  current: string | null;
  /** Not stored: derived from the items that name this gallery. */
  members: FileLike[];
}

/** A named part of the board. What belongs to it follows from its place: see areas.ts. */
export interface AreaItem extends Base {
  type: 'area';
  title: string;
  tone: Tone;
  /** The order areas are listed in. */
  order: number;
}

export type Item =
  NoteItem | StrokeItem | ShapeItem | FileLike | ScreenItem | GalleryItem | AreaItem;

export type ItemType = Item['type'];

/** Fields with a sensible value when a new item does not mention them. */
type Defaulted =
  | 'gallery'
  | 'slot'
  | 'view'
  | 'cells'
  | 'rows'
  | 'columns'
  | 'fill'
  | 'from'
  | 'to'
  | 'route'
  | 'bend'
  | 'members'
  | 'order'
  | 'versions';

/** The fields of a new item; its id and stacking order are assigned on insert. */
export type NewItem = Item extends infer T
  ? T extends Item
    ? Omit<T, 'id' | 'z' | Defaulted | (T extends ShapeItem ? 'text' : never)> &
        Partial<Pick<T, Extract<keyof T, Defaulted | (T extends ShapeItem ? 'text' : never)>>>
    : never
  : never;

export function isFileLike(item: Item): item is FileLike {
  return 'asset' in item;
}

export function isLine(item: Item): item is ShapeItem & { shape: LineKind } {
  return item.type === 'shape' && (LINES as readonly string[]).includes(item.shape);
}

export function isBox(item: Item): item is ShapeItem & { shape: BoxKind } {
  return item.type === 'shape' && !isLine(item);
}

export const NEW_SHEET = { rows: 8, columns: 4 } as const;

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
      return {
        ...base,
        type: 'note',
        tone,
        text: content.toString(),
        view: entry.get('view') === 'sheet' ? 'sheet' : 'text',
        cells: decodeCells(entry.get('cells')),
        rows: whole(entry.get('rows'), 1, MAX_ROWS) ?? NEW_SHEET.rows,
        columns: whole(entry.get('columns'), 1, MAX_COLUMNS) ?? NEW_SHEET.columns,
      };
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
      const label = entry.get('text');
      return {
        ...base,
        type: 'shape',
        shape,
        color,
        size,
        flipX,
        flipY,
        fill: oneOf(entry.get('fill'), TONES) ?? 'clear',
        text: label instanceof Y.Text ? label.toString() : '',
        from: text(entry.get('from'), 64),
        to: text(entry.get('to'), 64),
        route: oneOf(entry.get('route'), ROUTES) ?? 'straight',
        bend: base.w >= base.h ? 'across' : 'down',
      };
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
    case 'screen': {
      const owner = text(entry.get('owner'), 128);
      return owner ? { ...base, type: 'screen', owner } : null;
    }
    case 'gallery': {
      const kind = oneOf(entry.get('kind'), FILE_LIKE_TYPES);
      const current = text(entry.get('current'), 64);
      return kind && { ...base, type: 'gallery', kind, current, members: [] };
    }
    case 'area': {
      const title = entry.get('title');
      return {
        ...base,
        type: 'area',
        title: typeof title === 'string' ? title.slice(0, MAX_AREA_TITLE) : '',
        tone: oneOf(entry.get('tone'), TONES) ?? 'clear',
        order: finite(entry.get('order')) ?? 0,
      };
    }
    default:
      return null;
  }
}

function decodeAsset(entry: Y.Map<unknown>): Omit<WithAsset, keyof Base> | null {
  const asset = assetHash(entry.get('asset'));
  const name = text(entry.get('name'), 300);
  const bytes = finite(entry.get('bytes'), 0, MAX_ASSET_BYTES);
  if (!asset || name === null || bytes === null) return null;
  const gallery = text(entry.get('gallery'), 64);
  const slot = finite(entry.get('slot')) ?? 0;
  return { asset, name, bytes, gallery, slot, versions: [] };
}

function whole(value: unknown, min: number, max: number): number | null {
  const number = finite(value, min, max);
  return number !== null && Number.isInteger(number) ? number : null;
}

function decodeCells(value: unknown): Record<string, string> {
  const cells: Record<string, string> = {};
  if (!(value instanceof Y.Map)) return cells;
  for (const [ref, content] of value as Y.Map<unknown>) {
    const raw = text(content, MAX_CELL_TEXT);
    if (raw && parseRef(ref)) cells[ref] = raw;
  }
  return cells;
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
