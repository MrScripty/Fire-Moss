/** Turns files that were dropped, pasted or picked into board items. */
import {
  AUDIO_TYPES,
  IMAGE_TYPES,
  STOPPED,
  VIDEO_TYPES,
  type FileLikeType,
  type ModelFormat,
  type NewItem,
} from '../board/items';
import type { FileFields } from '../versions/versions';
import { gridFrom, MAX_CELL_TEXT, MAX_COLUMNS, MAX_ROWS, parseCsv } from '../sheet/grid';

const TEXT_LIMIT = 200_000;
const MAX_SIDE = 480;

/** Browsers disagree on, or omit, the types of these. */
const TYPE_BY_EXTENSION: Record<string, string> = {
  mp3: 'audio/mpeg',
  m4a: 'audio/mp4',
  aac: 'audio/aac',
  ogg: 'audio/ogg',
  oga: 'audio/ogg',
  wav: 'audio/wav',
  flac: 'audio/flac',
  weba: 'audio/webm',
  mp4: 'video/mp4',
  webm: 'video/webm',
  ogv: 'video/ogg',
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  avif: 'image/avif',
  svg: 'image/svg+xml',
};

const MODEL_EXTENSIONS: Record<string, ModelFormat> = { glb: 'glb', stl: 'stl', obj: 'obj' };

function extension(name: string): string {
  return /\.([^.]+)$/.exec(name)?.[1]?.toLowerCase() ?? '';
}

export type FileKind =
  | { type: 'image'; mime: (typeof IMAGE_TYPES)[number] }
  | { type: 'audio'; mime: (typeof AUDIO_TYPES)[number] }
  | { type: 'video'; mime: (typeof VIDEO_TYPES)[number] }
  | { type: 'model'; format: ModelFormat }
  | { type: 'text' }
  | { type: 'table' }
  | { type: 'file' };

export function classify(name: string, reportedType: string): FileKind {
  const ext = extension(name);
  const format = MODEL_EXTENSIONS[ext];
  if (format) return { type: 'model', format };
  const mime = TYPE_BY_EXTENSION[ext] ?? reportedType.split(';')[0] ?? '';
  const image = IMAGE_TYPES.find((type) => type === mime);
  if (image) return { type: 'image', mime: image };
  const audio = AUDIO_TYPES.find((type) => type === mime);
  if (audio) return { type: 'audio', mime: audio };
  const video = VIDEO_TYPES.find((type) => type === mime);
  if (video) return { type: 'video', mime: video };
  if (ext === 'txt' || ext === 'md') return { type: 'text' };
  if (ext === 'csv' || ext === 'tsv') return { type: 'table' };
  return { type: 'file' };
}

export function fitWithin(width: number, height: number, max: number): { w: number; h: number } {
  const scale = Math.min(1, max / Math.max(width, height, 1));
  return { w: Math.max(24, width * scale), h: Math.max(24, height * scale) };
}

/**
 * Builds an item centred on (x, y). `store` saves the file and returns its hash.
 * With `asFile`, texts and tables do not become notes, so that they can have versions.
 */
export async function itemFromFile(
  file: File,
  x: number,
  y: number,
  store: (file: Blob) => Promise<string>,
  asFile = false,
): Promise<NewItem> {
  const kind = classify(file.name, file.type);
  if (!asFile && kind.type === 'text' && file.size <= TEXT_LIMIT) {
    const text = await file.text();
    return { type: 'note', tone: 'paper', text, x: x - 160, y: y - 120, w: 320, h: 240 };
  }
  if (!asFile && kind.type === 'table' && file.size <= TEXT_LIMIT) {
    const table = readTable(file.name, await file.text());
    // One that is too large for a note stays whole as a file.
    if (table) return sheetNote(table, x, y);
  }
  // Measure first, so a broken file is reported before it is shared.
  const { w, h } = await measure(file, kind);
  const asset = await store(file);
  const base = {
    x: x - w / 2,
    y: y - h / 2,
    w,
    h,
    asset,
    name: file.name.slice(-300),
    bytes: file.size,
  };
  switch (kind.type) {
    case 'image':
      return { ...base, type: 'image', mime: kind.mime };
    case 'audio':
    case 'video':
      return { ...base, type: kind.type, mime: kind.mime, playback: STOPPED };
    case 'model':
      return { ...base, type: 'model', format: kind.format, yaw: 0.6, pitch: 0.35, distance: 1.3 };
    default:
      return { ...base, type: 'file' };
  }
}

const KIND_NAMES: Record<FileLikeType, string> = {
  image: 'a picture',
  audio: 'an audio file',
  video: 'a video',
  model: 'a 3D model',
  file: 'another kind of file',
};

/** What kind of item shows a file, when it is kept as a file. */
export function fileKind(name: string, reportedType: string): FileLikeType {
  const { type } = classify(name, reportedType);
  return type === 'text' || type === 'table' ? 'file' : type;
}

/** Prepares a file to take the place of `current`. Rejects one of another kind. */
export async function versionFromFile(
  file: File,
  current: { name: string; type: FileLikeType },
  store: (file: Blob) => Promise<string>,
): Promise<FileFields> {
  const kind = classify(file.name, file.type);
  const type = fileKind(file.name, file.type);
  if (type !== current.type) {
    const wanted = current.type === 'file' ? 'a file of the same kind' : KIND_NAMES[current.type];
    throw new Error(
      `${file.name} is ${KIND_NAMES[type]}. A new version of ${current.name} has to be ${wanted}.`,
    );
  }
  await measure(file, kind);
  const asset = await store(file);
  return {
    asset,
    name: file.name.slice(-300),
    bytes: file.size,
    ...('mime' in kind && { mime: kind.mime }),
    ...('format' in kind && { format: kind.format }),
  };
}

function readTable(name: string, text: string): string[][] | null {
  const lines = text.replaceAll('\r\n', '\n').replace(/\n+$/, '');
  const table =
    extension(name) === 'tsv' ? lines.split('\n').map((line) => line.split('\t')) : parseCsv(lines);
  const fits =
    table.length <= MAX_ROWS &&
    table.every((row) => row.length <= MAX_COLUMNS) &&
    table.flat().every((field) => field.length <= MAX_CELL_TEXT);
  return fits ? table : null;
}

function sheetNote(table: string[][], x: number, y: number): NewItem {
  const grid = gridFrom(table);
  const w = Math.min(720, Math.max(320, 34 + grid.columns * 96));
  const h = Math.min(480, Math.max(150, 60 + grid.rows * 24));
  const place = { x: x - w / 2, y: y - h / 2, w, h };
  return { type: 'note', tone: 'paper', text: '', view: 'sheet', ...grid, ...place };
}

async function measure(file: File, kind: FileKind): Promise<{ w: number; h: number }> {
  switch (kind.type) {
    case 'image':
      return measureElement(file, kind.mime, new Image(), 'load', (image) =>
        // SVGs without a size report zero.
        fitWithin(image.naturalWidth || 300, image.naturalHeight || 300, MAX_SIDE),
      );
    case 'video':
      return measureElement(
        file,
        kind.mime,
        document.createElement('video'),
        'loadedmetadata',
        (video) => {
          const { w, h } = fitWithin(video.videoWidth || 480, video.videoHeight || 270, MAX_SIDE);
          return { w: Math.max(w, 260), h: h + 44 };
        },
      );
    case 'audio':
      return measureElement(
        file,
        kind.mime,
        document.createElement('audio'),
        'loadedmetadata',
        () => ({ w: 340, h: 92 }),
      );
    case 'model':
      return { w: 380, h: 320 };
    default:
      return { w: 280, h: 72 };
  }
}

async function measureElement<E extends HTMLImageElement | HTMLMediaElement>(
  file: File,
  mime: string,
  element: E,
  loaded: string,
  size: (element: E) => { w: number; h: number },
): Promise<{ w: number; h: number }> {
  const url = URL.createObjectURL(file.slice(0, file.size, mime));
  try {
    await new Promise<void>((resolve, reject) => {
      element.addEventListener(loaded, () => resolve(), { once: true });
      element.addEventListener(
        'error',
        () => reject(new Error(`This browser cannot open ${file.name}`)),
        { once: true },
      );
      element.src = url;
    });
    return size(element);
  } finally {
    element.removeAttribute('src');
    URL.revokeObjectURL(url);
  }
}
