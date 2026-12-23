/**
 * What the pointer does on the board. One gesture runs at a time, from the
 * first pointer going down until the last one goes up.
 */
import type { Patch } from '../board/board';
import type { ShapeKind } from '../board/items';
import { MAX_STROKE_CHUNK } from '../net/protocol';
import type { Workspace } from '../workspace.svelte';
import {
  boxStroke,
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
    }
  | { kind: 'marquee'; rect: Rect };

export interface PointerInfo {
  /** Position in the viewport, in CSS pixels. */
  px: number;
  py: number;
  shift: boolean;
  pressure: number;
}

export interface Gesture {
  move(pointer: PointerInfo): void;
  end(): void;
  /** The gesture was interrupted, for example by a second finger. */
  cancel(): void;
}

const DRAG_THRESHOLD_PX = 4;
const STROKE_SEND_MS = 50;
const NOTE_SIZE = { w: 240, h: 180 };

/** Runs `apply` at most once per frame, always with the newest value. */
function perFrame<T>(apply: (value: T) => void) {
  let frame = 0;
  let pending: { value: T } | null = null;
  const flush = () => {
    cancelAnimationFrame(frame);
    frame = 0;
    if (pending) {
      const { value } = pending;
      pending = null;
      apply(value);
    }
  };
  return {
    push(value: T) {
      pending = { value };
      frame ||= requestAnimationFrame(flush);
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
  const origins = new Map<string, Point>();
  for (const id of selection) {
    const item = items.get(id);
    if (item) origins.set(id, { x: item.x, y: item.y });
  }
  let dragging = false;
  const apply = perFrame(({ dx, dy }: { dx: number; dy: number }) =>
    board.update([...origins].map(([id, at]) => [id, { x: at.x + dx, y: at.y + dy }])),
  );
  return {
    move(pointer) {
      const dx = pointer.px - start.px;
      const dy = pointer.py - start.py;
      if (!dragging) {
        if (Math.hypot(dx, dy) < DRAG_THRESHOLD_PX) return;
        dragging = true;
        board.checkpoint();
      }
      apply.push({ dx: dx / camera.zoom, dy: dy / camera.zoom });
    },
    end() {
      apply.flush();
      if (dragging) board.checkpoint();
      else onClick();
    },
    cancel() {
      apply.flush();
    },
  };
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
  const fixedAspect = item.type === 'image' || item.type === 'stroke' || item.type === 'video';
  board.checkpoint();
  const apply = perFrame((patch: Patch) => board.update([[id, patch]]));
  return {
    move(pointer) {
      const dx = (pointer.px - start.px) / camera.zoom;
      const dy = (pointer.py - start.py) / camera.zoom;
      apply.push(resize(origin, corner, dx, dy, fixedAspect !== pointer.shift));
    },
    end() {
      apply.flush();
      board.checkpoint();
    },
    cancel() {
      apply.flush();
    },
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
      const inside = [...items.values()].filter((item) => overlaps(item, rect));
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
      board.checkpoint();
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

export function shapeGesture(
  workspace: Workspace,
  shape: ShapeKind,
  start: PointerInfo,
  setDraft: (draft: Draft | null) => void,
): Gesture {
  const { board, camera, inkColor: color, inkSize } = workspace;
  const size = inkSize / camera.zoom;
  const isLine = shape === 'line' || shape === 'arrow';
  const from = camera.toBoard(start.px, start.py);
  let draft: Extract<Draft, { kind: 'shape' }> | null = null;
  return {
    move(pointer) {
      const to = camera.toBoard(pointer.px, pointer.py);
      if (pointer.shift) constrain(from, to, isLine);
      draft = {
        kind: 'shape',
        shape,
        rect: rectBetween(from, to),
        flipX: to.x < from.x,
        flipY: to.y < from.y,
        color,
        size,
      };
      setDraft(draft);
    },
    end() {
      setDraft(null);
      if (!draft || Math.hypot(draft.rect.w, draft.rect.h) * camera.zoom < DRAG_THRESHOLD_PX)
        return;
      const { rect, flipX, flipY } = draft;
      board.checkpoint();
      const id = board.add({
        type: 'shape',
        shape,
        x: rect.x,
        y: rect.y,
        // A perfectly straight line still needs an area.
        w: Math.max(rect.w, 0.5),
        h: Math.max(rect.h, 0.5),
        color,
        size,
        flipX,
        flipY,
      });
      workspace.tool = 'select';
      workspace.select([id]);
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
  board.checkpoint();
  const erase = ({ px, py }: PointerInfo) => {
    const id = itemAt(px, py);
    const type = id && items.get(id)?.type;
    if (id && (type === 'stroke' || type === 'shape')) board.remove([id]);
  };
  erase(start);
  return { move: erase, end() {}, cancel() {} };
}

export function noteGesture(workspace: Workspace, start: PointerInfo): Gesture {
  return {
    move() {},
    end() {
      addNote(workspace, workspace.camera.toBoard(start.px, start.py));
      workspace.tool = 'select';
    },
    cancel() {},
  };
}

/** Puts an empty note at `center` and starts editing it. */
export function addNote(workspace: Workspace, center: Point): void {
  workspace.board.checkpoint();
  const id = workspace.board.add({
    type: 'note',
    tone: 'sun',
    text: '',
    x: center.x - NOTE_SIZE.w / 2,
    y: center.y - NOTE_SIZE.h / 2,
    ...NOTE_SIZE,
  });
  workspace.select([id]);
  workspace.activate(id);
}
