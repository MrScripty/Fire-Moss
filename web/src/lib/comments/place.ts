/**
 * Where comments are on the board: from what they are about to a position, and
 * back. Pure, so that it can be tested without a page.
 */
import { contains, type Point, type Rect } from '../canvas/geometry';
import type { GalleryItem, Item } from '../board/items';
import { project, type ModelBounds, type ModelView } from '../models/view';
import { parseRef } from '../sheet/grid';
import type { Anchor } from './thread';

/** Text does not stretch with its note, so places in one are measured in units. */
const NOTE_SPAN = 1000;
/** The controls below a video, and the strip below what a gallery shows. */
const CLIP_BAR = 44;
export const GALLERY_BAR = 40;
/** Rows of a gallery that is a list, and the button at their end. */
const ROWS = { audio: 84, file: 64 } as const;
const ROW_END = 36;
/** Half of what drags a timeline: its middle never reaches the ends. */
const THUMB = 6;

/** What only the component that shows an item knows. In units, from its top left corner. */
export interface Inside {
  /** Width by height of a picture, or of the picture of a video. */
  aspect?: number;
  /** The line that shows how far a clip is, and how many seconds it stands for. */
  track?: Point & { w: number; duration: number };
  /** What a clip shows at this moment. */
  time?: () => number;
  /** How far a list or a spreadsheet is scrolled. */
  scroll?: Point;
  /** Sizes in a spreadsheet. `top` is the height of the line for editing. */
  cells?: { head: number; row: number; column: number; top: number };
  model?: {
    bounds: ModelBounds;
    /** Width by height of the picture it was drawn in. */
    aspect: number;
    pick: (at: Point) => (Point & { z: number }) | null;
  };
}

/** Something that can be commented on, and where it is seen. */
export interface Target {
  item: Item;
  gallery: GalleryItem | null;
  inside: Inside;
  /** What a gallery that is a list knows. */
  galleryInside: Inside;
  /** The member the gallery shows here. */
  current: string | null;
  /** The angle a model is seen from here. */
  view: ModelView | null;
}

export interface Spot extends Point {
  /** Something is in the way: it is scrolled off, on the far side, or not on show. */
  tucked: boolean;
  /** Belongs on the line of a clip, where there is little room. */
  onTrack: boolean;
  area: Rect | null;
}

export function isListed({ kind }: GalleryItem): boolean {
  return kind === 'audio' || kind === 'file';
}

/** The largest box of a shape inside another, in its middle. */
function fitted(box: Rect, aspect: number): Rect {
  const w = Math.min(box.w, box.h * aspect);
  const h = Math.min(box.h, box.w / aspect);
  return { x: box.x + (box.w - w) / 2, y: box.y + (box.h - h) / 2, w, h };
}

function inset({ x, y, w, h }: Rect, by: number): Rect {
  return { x: x + by, y: y + by, w: Math.max(1, w - by * 2), h: Math.max(1, h - by * 2) };
}

/** The whole of the item as it is shown, and the part of it that can be seen. */
function frames({ item, gallery, galleryInside }: Target): { box: Rect; seen: Rect } {
  if (!gallery) return { box: item, seen: item };
  const inner = inset(gallery, 1);
  if (!isListed(gallery)) {
    const box = { ...inner, h: Math.max(1, gallery.h - GALLERY_BAR) };
    return { box, seen: box };
  }
  const row = Math.max(
    0,
    gallery.members.findIndex(({ id }) => id === item.id),
  );
  const h = ROWS[gallery.kind as keyof typeof ROWS];
  const y = inner.y + row * h - (galleryInside.scroll?.y ?? 0);
  return { box: { x: inner.x, y, w: Math.max(1, inner.w - ROW_END), h }, seen: inner };
}

/** What the fractions of an anchor are fractions of. */
export function contentBox(target: Target): Rect {
  const { item, gallery, inside } = target;
  const { box } = frames(target);
  switch (item.type) {
    case 'note':
      return { x: box.x, y: box.y, w: box.w, h: NOTE_SPAN };
    case 'image':
      // By itself a picture fills its item, also one that was squeezed. A later
      // version may have another shape, so then it is fitted in.
      return gallery || item.versions.length > 1
        ? fitted(box, inside.aspect ?? item.w / item.h)
        : box;
    case 'video': {
      const picture = gallery ? box : inset(box, 1);
      const h = Math.max(1, picture.h - CLIP_BAR);
      const aspect = inside.aspect ?? item.w / Math.max(1, item.h - CLIP_BAR);
      return fitted({ ...picture, h }, aspect);
    }
    case 'model':
      return gallery ? box : inset(box, 1);
    default:
      return box;
  }
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(min, max), Math.max(min, value));
}

function clampInto({ x, y }: Point, { x: left, y: top, w, h }: Rect): Point {
  return { x: clamp(x, left, left + w), y: clamp(y, top, top + h) };
}

/** Where a comment is now. `target` is null when the item is gone. */
export function locate(anchor: Anchor, place: Point, target: Target | null): Spot {
  if (anchor.kind === 'board') return areaSpot(anchor);
  if (!target) return { ...place, tucked: false, onTrack: false, area: null };
  const { gallery, item, current } = target;
  if (gallery && !isListed(gallery) && current !== item.id) {
    // All files behind the one on show share a corner, and so one pin.
    const corner = { x: gallery.x + gallery.w - 14, y: gallery.y + 14 };
    return { ...corner, tucked: true, onTrack: false, area: null };
  }
  const { box, seen } = frames(target);
  const spot = within(anchor, target, box);
  if (contains(seen, spot)) return spot;
  return { ...spot, ...clampInto(spot, seen), tucked: true, area: null };
}

function within(anchor: Exclude<Anchor, { kind: 'board' }>, target: Target, box: Rect): Spot {
  const { inside, item, view } = target;
  const middle = { x: box.x + box.w / 2, y: box.y + box.h / 2 };
  const unknown = { ...middle, tucked: true, onTrack: false, area: null };
  switch (anchor.kind) {
    case 'point':
      return areaSpot(partToBoard(anchor.area, contentBox(target)), box);
    case 'time': {
      const { track } = inside;
      if (!track) return { ...unknown, y: box.y + box.h - 22, tucked: false };
      const share = clamp(anchor.time / (track.duration || 1), 0, 1);
      return {
        x: box.x + track.x + THUMB + share * Math.max(0, track.w - THUMB * 2),
        y: box.y + track.y,
        tucked: false,
        onTrack: true,
        area: anchor.area && partToBoard(anchor.area, contentBox(target)),
      };
    }
    case 'spot': {
      if (!inside.model || !view) return unknown;
      const canvas = contentBox(target);
      const at = project(anchor, inside.model.bounds, view, inside.model.aspect);
      if (!at) return unknown;
      const spot = { x: canvas.x + at.x * canvas.w, y: canvas.y + at.y * canvas.h };
      const outside = !contains(canvas, spot);
      return { ...clampInto(spot, canvas), tucked: outside, onTrack: false, area: null };
    }
    case 'cell': {
      const cell = parseRef(anchor.cell);
      if (!cell || item.type !== 'note' || !inside.cells) return unknown;
      if (cell.row >= item.rows || cell.column >= item.columns) return unknown;
      const { head, row, column, top } = inside.cells;
      const grid = inset(box, 1);
      const [left, first] = [grid.x + head, grid.y + top + row];
      const spot = {
        x: left + (cell.column + 1) * column - (inside.scroll?.x ?? 0),
        y: first + cell.row * row - (inside.scroll?.y ?? 0),
      };
      const body = { x: left, y: first, w: grid.x + grid.w - left, h: grid.y + grid.h - first };
      // The pin is at the cell's right end, which may be cut off when the cell is not.
      const cut = clampInto(spot, body);
      const hidden = spot.y !== cut.y || spot.x <= left || spot.x - column >= left + body.w;
      return { ...cut, tucked: hidden, onTrack: false, area: null };
    }
  }
}

function areaSpot({ x, y, w, h }: Rect, box?: Rect): Spot {
  // An area has its pin at the top right corner, where it covers the least.
  const corner = { x: x + w, y };
  const area = w > 0 && h > 0 ? { x, y, w, h } : null;
  return { ...(box ? clampInto(corner, box) : corner), tucked: false, onTrack: false, area };
}

function partToBoard(part: Rect, content: Rect): Rect {
  return {
    x: content.x + part.x * content.w,
    y: content.y + part.y * content.h,
    w: part.w * content.w,
    h: part.h * content.h,
  };
}

/** The part of the content that a rectangle on the board covers. */
export function boardToPart(rect: Rect, target: Target): Rect {
  const content = contentBox(target);
  const from = clampInto(rect, content);
  const to = clampInto({ x: rect.x + rect.w, y: rect.y + rect.h }, content);
  return {
    x: (from.x - content.x) / content.w,
    y: (from.y - content.y) / content.h,
    w: (to.x - from.x) / content.w,
    h: (to.y - from.y) / content.h,
  };
}

/** The moment that a place on a clip's line stands for, or null beside the line. */
export function momentAt(at: Point, target: Target): number | null {
  const { track } = target.inside;
  if (!track) return null;
  const { box } = frames(target);
  const [dx, dy] = [at.x - box.x - track.x, at.y - box.y - track.y];
  if (Math.abs(dy) > 12 || dx < 0 || dx > track.w) return null;
  return clamp((dx - THUMB) / Math.max(1, track.w - THUMB * 2), 0, 1) * track.duration;
}

export interface Group<T> extends Point {
  pins: T[];
}

/**
 * Puts pins together that would cover each other. Depends on the zoom but not
 * on what is in view, so that moving the board never regroups them.
 */
export function group<T extends Point>(pins: Iterable<T>, zoom: number, reach: number): Group<T>[] {
  const distance = reach / zoom;
  const groups: Group<T>[] = [];
  const grid = new Map<string, Group<T>[]>();
  for (const pin of pins) {
    const [column, row] = [Math.floor(pin.x / distance), Math.floor(pin.y / distance)];
    let near: Group<T> | undefined;
    for (let dx = -1; dx <= 1 && !near; dx += 1) {
      for (let dy = -1; dy <= 1 && !near; dy += 1) {
        near = grid
          .get(`${column + dx},${row + dy}`)
          ?.find(({ x, y }) => Math.hypot(x - pin.x, y - pin.y) < distance);
      }
    }
    if (near) {
      near.pins.push(pin);
      continue;
    }
    const alone = { x: pin.x, y: pin.y, pins: [pin] };
    groups.push(alone);
    const key = `${column},${row}`;
    grid.set(key, [...(grid.get(key) ?? []), alone]);
  }
  return groups;
}
