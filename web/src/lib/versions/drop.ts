/** Dragging a file from the computer over one that is on the board. */
import { isFileLike, type FileLike, type FileLikeType, type Item } from '../board/items';
import { fileKind } from '../assets/import';
import type { Rect } from '../canvas/geometry';

export interface DropChoice {
  /** The file that would get a new version. */
  file: FileLike;
  /** The file or gallery that the new one would share a gallery with. */
  beside: Item;
  /** Where the two halves are, in the coordinates of the stage. */
  rect: Rect;
  half: 'version' | 'gallery';
}

/** Large enough to aim at and to read, however small the item is on screen. */
const LEAST = { w: 300, h: 84 };

/**
 * What letting go here would offer, or null when the file just goes on the
 * board: over an empty spot, with several files, or with Alt held down.
 */
export function dropChoice(
  event: DragEvent,
  stage: HTMLElement,
  items: ReadonlyMap<string, Item>,
  before: DropChoice | null,
): DropChoice | null {
  const dragged = [...(event.dataTransfer?.items ?? [])].filter(({ kind }) => kind === 'file');
  if (dragged.length !== 1 || event.altKey) return null;
  const frame = stage.getBoundingClientRect();
  const at = { x: event.clientX - frame.left, y: event.clientY - frame.top };
  // The halves can be larger than the item, and must not go away while aiming.
  if (before && inside(before.rect, at) && items.has(before.beside.id)) {
    return { ...before, half: halfAt(before.rect, at.x) };
  }
  const target = document.elementFromPoint(event.clientX, event.clientY);
  const place = target?.closest<HTMLElement>('[data-member]') ?? target?.closest('[data-item]');
  const beside = items.get(target?.closest<HTMLElement>('[data-item]')?.dataset.item ?? '');
  if (!place || !beside) return null;
  const member = place instanceof HTMLElement ? place.dataset.member : undefined;
  const file = beside.type === 'gallery' ? beside.members.find(({ id }) => id === member) : beside;
  if (!file || !isFileLike(file) || !mayBe(file.type, dragged[0]!.type)) return null;
  const box = place.getBoundingClientRect();
  const [w, h] = [Math.max(box.width, LEAST.w), Math.max(box.height, LEAST.h)];
  const rect = {
    x: box.left - frame.left + (box.width - w) / 2,
    y: box.top - frame.top + (box.height - h) / 2,
    w,
    h,
  };
  return { file, beside, rect, half: halfAt(rect, at.x) };
}

function halfAt(rect: Rect, x: number): DropChoice['half'] {
  return x < rect.x + rect.w / 2 ? 'version' : 'gallery';
}

function inside(rect: Rect, { x, y }: { x: number; y: number }): boolean {
  return x >= rect.x && x <= rect.x + rect.w && y >= rect.y && y <= rect.y + rect.h;
}

/**
 * Until a file is dropped, browsers tell at most its type, not its name.
 * Whether it really fits is checked once it is there.
 */
function mayBe(type: FileLikeType, mime: string): boolean {
  if (mime === 'application/x-moz-file') return true;
  const kind = fileKind('', mime);
  // 3D models and uncommon files come without a type of their own.
  return kind === type || (type === 'model' && kind === 'file');
}
