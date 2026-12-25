/** Opens pictures so that they can be edited. */
import type { Size } from './frame';
import { canvasOf, contextOf, largest, shrunk } from './surface';

/** The pixels of a picture as the browser shows it, so turned as its camera noted. */
export interface Source extends Size {
  canvas: HTMLCanvasElement;
  /** Whether something shows through anywhere. */
  transparent: boolean;
  /** The size in the file, when that is more than this browser can edit. */
  larger: Size | null;
}

/** Why editing changes what kind of picture it is, for the person to know before. */
export type Still = 'moving' | 'drawing' | null;

/** Drawings have no pixels of their own, so they get enough to look sharp. */
const DRAWING_SIDE = 2000;

export async function stillOf(blob: Blob, mime: string): Promise<Still> {
  if (mime === 'image/svg+xml') return 'drawing';
  return moves(new Uint8Array(await blob.arrayBuffer()), mime) ? 'moving' : null;
}

/** Whether a file has more than one frame, of which canvases only get the first. */
export function moves(bytes: Uint8Array, mime: string): boolean {
  const word = (at: number) => String.fromCharCode(...bytes.subarray(at, at + 4));
  switch (mime) {
    case 'image/gif':
      return framesOfGif(bytes) > 1;
    case 'image/webp':
      return word(12) === 'VP8X' && (bytes[20]! & 2) !== 0;
    case 'image/avif':
      return word(8) === 'avis';
    case 'image/png': {
      // An animated one says so before its first pixels.
      const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
      for (let at = 8; at + 8 <= bytes.length; at += view.getUint32(at) + 12) {
        const kind = word(at + 4);
        if (kind === 'acTL') return true;
        if (kind === 'IDAT') return false;
      }
      return false;
    }
    default:
      return false;
  }
}

/** Counts up to two. */
function framesOfGif(bytes: Uint8Array): number {
  const colours = (flags: number) => (flags & 0x80 ? 3 * 2 ** ((flags & 7) + 1) : 0);
  let at = 13 + colours(bytes[10] ?? 0);
  /** Data comes in pieces that begin with their length, up to an empty one. */
  const skipPieces = () => {
    while (bytes[at]) at += bytes[at]! + 1;
    at += 1;
  };
  let frames = 0;
  while (at < bytes.length && frames < 2) {
    const block = bytes[at];
    if (block === 0x21) {
      at += 2;
      skipPieces();
    } else if (block === 0x2c) {
      frames += 1;
      at += 10 + colours(bytes[at + 9] ?? 0) + 1;
      skipPieces();
    } else break;
  }
  return frames;
}

/** Rejects when the browser cannot show the file, or does not give out its pixels. */
export async function openSource(blob: Blob, mime: string, name: string): Promise<Source> {
  const drawing = mime === 'image/svg+xml';
  const data = drawing ? await sizedDrawing(blob) : blob.slice(0, blob.size, mime);
  const url = URL.createObjectURL(data);
  try {
    const image = new Image();
    image.src = url;
    await image.decode().catch(() => {
      throw new Error(`This browser cannot open ${name}`);
    });
    const file = { w: image.naturalWidth, h: image.naturalHeight };
    if (file.w === 0 || file.h === 0) throw new Error(`This browser cannot open ${name}`);
    const size = largest(file);
    const canvas = canvasOf(size.w, size.h);
    const context = contextOf(canvas);
    context.drawImage(image, 0, 0, size.w, size.h);
    return {
      canvas,
      ...size,
      transparent: mime !== 'image/jpeg' && seesThrough(canvas),
      larger: size === file ? null : file,
    };
  } catch (error) {
    if (error instanceof DOMException && error.name === 'SecurityError') {
      throw new Error(`This browser does not allow editing ${name}`, { cause: error });
    }
    throw error;
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** Looks at a small copy, in which whatever is transparent still shows. */
function seesThrough(canvas: HTMLCanvasElement): boolean {
  const scale = Math.min(1, 512 / Math.max(canvas.width, canvas.height));
  const w = Math.max(1, Math.round(canvas.width * scale));
  const h = Math.max(1, Math.round(canvas.height * scale));
  const { data } = contextOf(shrunk(canvas, w, h)).getImageData(0, 0, w, h);
  for (let i = 3; i < data.length; i += 4) if (data[i]! < 255) return true;
  return false;
}

/** Firefox draws nothing for a drawing that does not say how large it is in pixels. */
async function sizedDrawing(blob: Blob): Promise<Blob> {
  const page = new DOMParser().parseFromString(await blob.text(), 'image/svg+xml');
  const root = page.documentElement;
  const { w, h } = drawingSize(
    root.getAttribute('width'),
    root.getAttribute('height'),
    root.getAttribute('viewBox'),
  );
  if (!root.hasAttribute('viewBox')) root.setAttribute('viewBox', `0 0 ${w} ${h}`);
  const scale = Math.max(1, DRAWING_SIDE / Math.max(w, h));
  root.setAttribute('width', String(Math.round(w * scale)));
  root.setAttribute('height', String(Math.round(h * scale)));
  return new Blob([new XMLSerializer().serializeToString(page)], { type: 'image/svg+xml' });
}

/** Pixels in each unit of length. */
const UNITS: Record<string, number> = {
  '': 1,
  px: 1,
  pt: 96 / 72,
  pc: 16,
  mm: 96 / 25.4,
  cm: 96 / 2.54,
  in: 96,
};

/** What browsers make of the size that a drawing has or does not have. */
export function drawingSize(
  width: string | null,
  height: string | null,
  viewBox: string | null,
): Size {
  const length = (text: string | null) => {
    const [, number, unit = ''] = /^\s*([\d.]+)\s*([a-z]*)\s*$/.exec(text ?? '') ?? [];
    const pixels = Number(number) * (UNITS[unit] ?? NaN);
    return pixels > 0 ? pixels : null;
  };
  const box = (viewBox ?? '')
    .trim()
    .split(/[\s,]+/)
    .map(Number);
  const [, , boxW, boxH] = box;
  const boxed = boxW && boxH && boxW > 0 && boxH > 0 ? { w: boxW, h: boxH } : null;
  const [w, h] = [length(width), length(height)];
  if (w && h) return { w, h };
  if (!boxed) return { w: w ?? 300, h: h ?? 150 };
  if (w) return { w, h: (w * boxed.h) / boxed.w };
  if (h) return { w: (h * boxed.w) / boxed.h, h };
  return boxed;
}
