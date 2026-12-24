/**
 * What the pointer does on the board. One gesture runs at a time, from the
 * first pointer going down until the last one goes up.
 */
import { areaAround, isArea } from '../board/areas';
import { galleryKind, type Patch } from '../board/board';
import { attach, endsOf, holderOf, lineBox } from '../board/diagram';
import {
  BOXES,
  isBox,
  isLine,
  NEW_SHEET,
  type Bend,
  type BoxKind,
  type Item,
  type LineKind,
  type NewItem,
  type Route,
  type ShapeItem,
  type ShapeKind,
  type Tone,
} from '../board/items';
import { Move } from '../board/move';
import type { BoardHistory } from '../board/undo';
import { MAX_STROKE_CHUNK } from '../net/protocol';
import type { Workspace } from '../workspace.svelte';
import {
  boxStroke,
  contains,
  coverage,
  encloses,
  overlaps,
  packPoint,
  rectBetween,
  resize,
  type Corner,
  type PackedPoints,
  type Point,
  type Rect,
} from './geometry';

/** Preview of something that is not on the board yet. */
export type Draft =
  | { kind: 'stroke'; points: PackedPoints; color: string; size: number }
  | {
      kind: 'shape';
      shape: ShapeKind;
      rect: Rect;
      flipX: boolean;
      flipY: boolean;
      color: string;
      size: number;
      fill: Tone;
      route: Route;
      bend: Bend;
      /** The item a line would hold on to if it ended here. */
      target: string | null;
    }
  | { kind: 'marquee'; rect: Rect };

export interface PointerInfo {
  /** Position in the viewport, in CSS pixels. */
  px: number;
  py: number;
  shift: boolean;
  alt: boolean;
  pressure: number;
}

export interface Gesture {
  move(pointer: PointerInfo): void;
  end(): void;
  /** The gesture was interrupted, for example by a second finger. */
  cancel(): void;
}

/** Makes all that a gesture changes one undo step, also when it is interrupted. */
export function asOneStep(history: BoardHistory, begin: () => Gesture | null): Gesture | null {
  const settle = history.begin();
  let gesture: Gesture | null = null;
  try {
    gesture = begin();
  } finally {
    if (!gesture) settle();
  }
  if (!gesture) return null;
  const { move, end, cancel } = gesture;
  const last = (step: () => void) => () => {
    try {
      step();
    } finally {
      settle();
    }
  };
  return { move, end: last(end), cancel: last(cancel) };
}

const DRAG_THRESHOLD_PX = 4;
const STROKE_SEND_MS = 50;
const NOTE_SIZE = { w: 240, h: 180 };
/** Shows every row of a new sheet, also below the line for editing. */
const SHEET_SIZE = { w: 420, h: 250 };
/** Items this much on top of each other are meant to go together. */
const TOGETHER = 0.5;

/** Everything written is sent to everyone, so moving very much at once takes bigger steps. */
const MS_PER_MOVED_ITEM = 0.2;

/** Runs `apply` at most once per frame, always with the newest value. */
function perFrame<T>(apply: (value: T) => void, least: () => number = () => 0) {
  let frame = 0;
  let last = -Infinity;
  let pending: { value: T } | null = null;
  const next = () => {
    if (performance.now() - last < least()) frame = requestAnimationFrame(next);
    else flush();
  };
  const flush = () => {
    cancelAnimationFrame(frame);
    frame = 0;
    last = performance.now();
    if (pending) {
      const { value } = pending;
      pending = null;
      apply(value);
    }
  };
  return {
    push(value: T) {
      pending = { value };
      frame ||= requestAnimationFrame(next);
    },
    flush,
    drop() {
      cancelAnimationFrame(frame);
      frame = 0;
      pending = null;
    },
  };
}

export function panGesture({ camera }: Workspace, start: PointerInfo): Gesture {
  let last = start;
  return {
    move(pointer) {
      camera.pan(pointer.px - last.px, pointer.py - last.py);
      last = pointer;
    },
    end() {},
    cancel() {},
  };
}

export function moveGesture(
  workspace: Workspace,
  start: PointerInfo,
  onClick: () => void,
): Gesture {
  const { board, camera, items, selection } = workspace;
  let dragging: Move | null = null;
  const apply = perFrame(
    ({ dx, dy }: { dx: number; dy: number }) => dragging?.to(dx, dy),
    () => (dragging?.size ?? 0) * MS_PER_MOVED_ITEM,
  );
  const home = areaOfFirst(workspace);
  return {
    move(pointer) {
      const dx = pointer.px - start.px;
      const dy = pointer.py - start.py;
      if (!dragging) {
        if (Math.hypot(dx, dy) < DRAG_THRESHOLD_PX) return;
        dragging = new Move(board, items, selection);
      }
      apply.push({ dx: dx / camera.zoom, dy: dy / camera.zoom });
      const at = camera.toBoard(pointer.px, pointer.py);
      workspace.dropTarget = pointer.alt ? null : joinable(workspace, at);
      const area = areaOfFirst(workspace);
      workspace.landing = area === home ? null : area;
    },
    end() {
      apply.flush();
      const target = workspace.dropTarget;
      workspace.dropTarget = null;
      workspace.landing = null;
      if (!dragging) {
        onClick();
        return;
      }
      const gallery = target && board.collect(target, [...selection]);
      if (gallery) workspace.select([gallery]);
    },
    cancel() {
      apply.flush();
      workspace.dropTarget = null;
      workspace.landing = null;
    },
  };
}

/** The area that the first of the selected items lies in. */
function areaOfFirst({ areas, items, selection }: Workspace): string | null {
  const first = [...selection].map((id) => items.get(id)).find((item) => item && !isLine(item));
  return (first && areaAround(first, areas)?.id) ?? null;
}

/**
 * The file or gallery that the dragged items would join: one of the same kind
 * that the pointer is over, or that is largely covered.
 */
function joinable({ items, selection, stacked }: Workspace, at: Point): string | null {
  const dragged = [...selection].map((id) => items.get(id)).filter((item) => item !== undefined);
  const [first] = dragged;
  const kind = first && galleryKind(first);
  if (!kind || !dragged.every((item) => galleryKind(item) === kind)) return null;
  const target = stacked.findLast(
    (item) =>
      !selection.has(item.id) &&
      galleryKind(item) === kind &&
      (contains(item, at) || dragged.some((moving) => coverage(moving, item) >= TOGETHER)),
  );
  return target?.id ?? null;
}

/** The topmost item at a point that a line can hold on to. */
export function holderAt({ stacked }: Workspace, at: Point, except?: string): Item | null {
  const under = (item: Item) => {
    // The inside of an area is as good as empty.
    const holder = item.id !== except && !isArea(item) && holderOf(item);
    return holder !== false && holder !== null && contains(holder, at);
  };
  // Small items win, so that shapes inside a larger frame can be reached.
  const found = stacked.filter(under);
  const outlined = (item: Item) => isBox(item) && item.fill === 'clear';
  return found.findLast((item) => !outlined(item)) ?? smallest(found);
}

function smallest(items: Item[]): Item | null {
  return items.reduce<Item | null>(
    (least, item) => (!least || item.w * item.h <= least.w * least.h ? item : least),
    null,
  );
}

export function resizeGesture(
  { board, camera, items }: Workspace,
  id: string,
  corner: Corner,
  start: PointerInfo,
): Gesture | null {
  const item = items.get(id);
  if (!item) return null;
  const origin: Rect = { x: item.x, y: item.y, w: item.w, h: item.h };
  const fixedAspect = ['image', 'stroke', 'video', 'screen'].includes(item.type);
  const apply = perFrame((patch: Patch) => board.update([[id, patch]]));
  return {
    move(pointer) {
      const dx = (pointer.px - start.px) / camera.zoom;
      const dy = (pointer.py - start.py) / camera.zoom;
      apply.push(resize(origin, corner, dx, dy, fixedAspect !== pointer.shift));
    },
    end: apply.flush,
    cancel: apply.flush,
  };
}

export function marqueeGesture(
  workspace: Workspace,
  start: PointerInfo,
  setDraft: (draft: Draft | null) => void,
): Gesture {
  const { camera, items } = workspace;
  const from = camera.toBoard(start.px, start.py);
  const kept = start.shift ? [...workspace.selection] : [];
  workspace.select(kept);
  return {
    move(pointer) {
      const rect = rectBetween(from, camera.toBoard(pointer.px, pointer.py));
      setDraft({ kind: 'marquee', rect });
      // An area only when all of it is, or nothing inside could be selected like this.
      const inside = [...items.values()].filter((item) =>
        isArea(item) ? encloses(rect, item) : overlaps(item, rect),
      );
      workspace.select(new Set([...kept, ...inside.map((item) => item.id)]));
    },
    end: () => setDraft(null),
    cancel: () => setDraft(null),
  };
}

export function strokeGesture(
  { board, camera, inkColor: color, inkSize, session }: Workspace,
  start: PointerInfo,
  setDraft: (draft: Draft | null) => void,
): Gesture {
  const id = crypto.randomUUID();
  // Ink keeps its apparent thickness at any zoom.
  const size = inkSize / camera.zoom;
  const points: PackedPoints = [];
  let sent = 0;

  const add = ({ px, py, pressure }: PointerInfo) => {
    const { x, y } = camera.toBoard(px, py);
    points.push(...packPoint(x, y, pressure));
    setDraft({ kind: 'stroke', points: points.slice(), color, size });
  };
  // Lets others watch the stroke appear before it is finished.
  const share = () => {
    while (sent < points.length) {
      const chunk = points.slice(sent, sent + MAX_STROKE_CHUNK);
      session.sendControl({ t: 'stroke', id, color, size, points: chunk });
      sent += chunk.length;
    }
  };
  add(start);
  const timer = setInterval(share, STROKE_SEND_MS);
  return {
    move: add,
    end() {
      clearInterval(timer);
      const { points: boxed, ...rect } = boxStroke(points, size);
      board.add(
        { type: 'stroke', ...rect, boxW: rect.w, boxH: rect.h, color, size, points: boxed },
        id,
      );
      setDraft(null);
    },
    cancel() {
      clearInterval(timer);
      session.sendControl({ t: 'stroke-end', id });
      setDraft(null);
    },
  };
}

/** Draws an enclosed shape. */
export function boxGesture(
  workspace: Workspace,
  shape: BoxKind,
  start: PointerInfo,
  setDraft: (draft: Draft | null) => void,
): Gesture {
  const { board, camera, inkColor: color, inkSize, fill } = workspace;
  const size = inkSize / camera.zoom;
  const from = camera.toBoard(start.px, start.py);
  let rect: Rect | null = null;
  const look = { shape, color, size, fill, flipX: false, flipY: false };
  return {
    move(pointer) {
      const to = camera.toBoard(pointer.px, pointer.py);
      if (pointer.shift) constrain(from, to, false);
      rect = rectBetween(from, to);
      setDraft({ kind: 'shape', ...look, rect, route: 'straight', bend: 'across', target: null });
    },
    end() {
      setDraft(null);
      // A click without a drag places a shape of a handy size.
      if (!rect || Math.hypot(rect.w, rect.h) * camera.zoom < DRAG_THRESHOLD_PX) {
        rect = { x: from.x - 80, y: from.y - 45, w: 160, h: 90 };
      }
      const { x, y, w, h } = rect;
      const id = board.add({ type: 'shape', ...look, x, y, w: Math.max(w, 1), h: Math.max(h, 1) });
      workspace.tool = 'select';
      workspace.select([id]);
    },
    cancel: () => setDraft(null),
  };
}

/** Follows the free end of a line whose other end stays put. */
function lineEnd(
  workspace: Workspace,
  look: { shape: LineKind; color: string; size: number; route: Route },
  fixed: { point: Point; item: string | null },
  /** Whether the end being dragged is the one the line starts from. */
  reversed: boolean,
  setDraft: (draft: Draft | null) => void,
) {
  const { camera, items } = workspace;
  const fixedItem = fixed.item ? (items.get(fixed.item) ?? null) : null;
  let ends: ReturnType<typeof attach> | null = null;
  let target: Item | null = null;
  return {
    move(pointer: PointerInfo) {
      const point = camera.toBoard(pointer.px, pointer.py);
      target = pointer.alt ? null : holderAt(workspace, point, fixed.item ?? undefined);
      if (pointer.shift && !target) constrain(fixed.point, point, true);
      const [from, to] = reversed ? [point, fixed.point] : [fixed.point, point];
      const [a, b] = reversed ? [target, fixedItem] : [fixedItem, target];
      ends = attach({ from, to }, a && holderOf(a), b && holderOf(b), look.route);
      const { flipX, flipY, ...rect } = lineBox(ends);
      setDraft({
        kind: 'shape',
        ...look,
        fill: 'clear',
        rect,
        flipX,
        flipY,
        bend: ends.bend,
        target: target?.id ?? null,
      });
    },
    /** Null when the pointer never moved. */
    result() {
      setDraft(null);
      if (!ends) return null;
      const ids = [fixed.item, target?.id ?? null];
      const [from, to] = reversed ? ids.reverse() : ids;
      return { box: lineBox(ends), from: from!, to: to!, target };
    },
  };
}

/** Draws a line, which holds on to whatever items it starts and ends on. */
export function lineGesture(
  workspace: Workspace,
  shape: LineKind,
  start: PointerInfo,
  setDraft: (draft: Draft | null) => void,
): Gesture {
  const { board, camera, inkColor: color, inkSize, route } = workspace;
  const look = { shape, color, size: inkSize / camera.zoom, route };
  const point = camera.toBoard(start.px, start.py);
  const item = start.alt ? null : (holderAt(workspace, point)?.id ?? null);
  const end = lineEnd(workspace, look, { point, item }, false, setDraft);
  return {
    move: end.move,
    end() {
      const line = end.result();
      if (!line || Math.hypot(line.box.w, line.box.h) * camera.zoom < DRAG_THRESHOLD_PX) return;
      const { box, from, to } = line;
      const id = board.add({ type: 'shape', ...look, ...box, from, to });
      workspace.tool = 'select';
      workspace.select([id]);
    },
    cancel: () => setDraft(null),
  };
}

/** Moves one end of an existing line, onto another item or off it. */
export function lineEndGesture(
  workspace: Workspace,
  line: ShapeItem,
  which: 'from' | 'to',
  setDraft: (draft: Draft | null) => void,
): Gesture {
  const other = which === 'from' ? 'to' : 'from';
  const { color, size, route } = line;
  const look = { shape: line.shape as LineKind, color, size, route };
  const fixed = { point: endsOf(line)[other], item: line[other] };
  const end = lineEnd(workspace, look, fixed, which === 'from', setDraft);
  return {
    move: end.move,
    end() {
      const moved = end.result();
      if (!moved) return;
      workspace.board.reconnect(line.id, moved.box, moved.from, moved.to);
    },
    cancel: () => setDraft(null),
  };
}

/**
 * Pulls an arrow out of an item. Letting go over empty space adds a shape like
 * the first one there, so a diagram can be built without changing tools.
 */
export function branchGesture(
  workspace: Workspace,
  source: Item,
  start: PointerInfo,
  setDraft: (draft: Draft | null) => void,
): Gesture {
  const { board, camera, inkColor, inkSize, route } = workspace;
  const likeSource = isBox(source) ? source : null;
  const look = {
    shape: 'arrow' as const,
    color: likeSource?.color ?? inkColor,
    size: likeSource?.size ?? inkSize / camera.zoom,
    route,
  };
  const point = camera.toBoard(start.px, start.py);
  const end = lineEnd(workspace, look, { point, item: source.id }, false, setDraft);
  let last = start;
  return {
    move(pointer) {
      last = pointer;
      end.move(pointer);
    },
    end() {
      const line = end.result();
      const far = Math.hypot(last.px - start.px, last.py - start.py) >= DRAG_THRESHOLD_PX * 4;
      if (!line || !far) return;
      let { to } = line;
      if (!to && !last.alt) {
        const at = camera.toBoard(last.px, last.py);
        const { shape, color, size, fill, w, h } = likeSource ?? {
          ...look,
          shape: BOXES[0],
          fill: workspace.fill,
          w: 160,
          h: 90,
        };
        const box: NewItem = {
          type: 'shape',
          ...{ shape, color, size, fill, w, h, flipX: false, flipY: false },
          x: at.x - w / 2,
          y: at.y - h / 2,
        };
        to = board.add(box);
      }
      board.add({ type: 'shape', ...look, ...line.box, from: source.id, to });
      if (to && !line.to) {
        workspace.select([to]);
        workspace.activate(to);
      }
    },
    cancel: () => setDraft(null),
  };
}

/** Squares and circles, or lines at 45 degree steps. */
function constrain(from: Point, to: Point, isLine: boolean): void {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  if (isLine) {
    const step = Math.PI / 4;
    const angle = Math.round(Math.atan2(dy, dx) / step) * step;
    const length = Math.hypot(dx, dy);
    to.x = from.x + Math.cos(angle) * length;
    to.y = from.y + Math.sin(angle) * length;
  } else {
    const side = Math.max(Math.abs(dx), Math.abs(dy));
    to.x = from.x + side * (Math.sign(dx) || 1);
    to.y = from.y + side * (Math.sign(dy) || 1);
  }
}

/** Removes the drawings it touches; other items need an explicit delete. */
export function eraseGesture(
  { board, items }: Workspace,
  start: PointerInfo,
  itemAt: (px: number, py: number) => string | null,
): Gesture {
  const erase = ({ px, py }: PointerInfo) => {
    const id = itemAt(px, py);
    const type = id && items.get(id)?.type;
    if (id && (type === 'stroke' || type === 'shape')) board.remove([id]);
  };
  erase(start);
  return { move: erase, end() {}, cancel() {} };
}

export function noteGesture(
  workspace: Workspace,
  view: 'text' | 'sheet',
  start: PointerInfo,
): Gesture {
  return {
    move() {},
    end() {
      addNote(workspace, workspace.camera.toBoard(start.px, start.py), view);
      workspace.tool = 'select';
    },
    cancel() {},
  };
}

/** Puts an empty note or spreadsheet at `center` and starts editing it. */
export function addNote(
  workspace: Workspace,
  center: Point,
  view: 'text' | 'sheet' = 'text',
): void {
  const { w, h } = view === 'sheet' ? SHEET_SIZE : NOTE_SIZE;
  workspace.board.checkpoint();
  const id = workspace.board.add({
    type: 'note',
    tone: 'paper',
    text: '',
    view,
    ...NEW_SHEET,
    x: center.x - w / 2,
    y: center.y - h / 2,
    w,
    h,
  });
  workspace.select([id]);
  workspace.activate(id);
}
