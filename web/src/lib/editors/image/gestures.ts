/** What pointers do on a picture. Places come in screen pixels, from the corner of the surface. */
import { packPoint, type Point } from '../../canvas/geometry';
import type { Editing } from './editing.svelte';
import { fromTurned, moveCrop } from './frame';
import {
  isAt,
  isBoxMark,
  markAt,
  moved,
  strokeMark,
  type LineMark,
  type Mark,
  type ShapeMark,
  type CoverMark,
  type StrokeMark,
} from './marks';

export interface Pointer extends Point {
  /** From 0 to 1; half when the device cannot tell. */
  pressure: number;
  shift: boolean;
}

export interface Gesture {
  move(to: Pointer): void;
  end(): void;
  /** Another gesture took over, such as a second finger. */
  cancel(): void;
}

/** Closer than this to a thin line counts as on it. */
export const NEAR = 9;
/** Shorter movements are clicks. */
const CLICK = 4;

export function panGesture({ view }: Editing, start: Point): Gesture {
  let last = start;
  return {
    move(to) {
      view.panBy(to.x - last.x, to.y - last.y);
      last = to;
    },
    end() {},
    cancel() {},
  };
}

export function moveCropGesture(editing: Editing, start: Point): Gesture {
  const { size, view, crop } = editing;
  return {
    move({ x, y }) {
      const [dx, dy] = [(x - start.x) / view.scale, (y - start.y) / view.scale];
      editing.changeFrame({ crop: moveCrop(size, editing.frame, crop, dx, dy) }, 'crop');
    },
    end: () => editing.settle(),
    cancel: () => editing.settle(),
  };
}

export function moveMarkGesture(editing: Editing, mark: Mark, start: Point): Gesture {
  const { view } = editing;
  const from = view.toPicture(start);
  let far = false;
  return {
    move(to) {
      far ||= Math.hypot(to.x - start.x, to.y - start.y) > CLICK;
      if (!far) return;
      const { x, y } = view.toPicture(to);
      editing.changeMark(moved(mark, x - from.x, y - from.y), `move ${mark.id}`);
    },
    end: () => editing.settle(),
    cancel: () => editing.settle(),
  };
}

/** Draws with the tool in hand, or takes hold of what is there. */
export function drawGesture(editing: Editing, start: Pointer): Gesture | null {
  const { view, tool, mode, chosen } = editing;
  const at = view.toPicture(start);
  const near = NEAR / view.scale;
  const choosing = tool === 'select' || mode === 'layers';

  if (chosen && isHeld(chosen, at, near)) return moveMarkGesture(editing, chosen, start);
  if (choosing) {
    const mark = markAt(editing.edit.marks, at, near);
    editing.selected = mark?.id ?? null;
    return mark && moveMarkGesture(editing, mark, start);
  }
  editing.selected = null;
  if (tool === 'pen' || tool === 'highlighter') return strokeGesture(editing, tool, start);
  if (tool === 'text') return writeGesture(editing, start);
  return shapeGesture(editing, tool as LineMark['kind'] | ShapeMark['kind'] | 'cover', start);
}

/** What is chosen can be taken hold of anywhere in it, also in the middle of an empty box. */
function isHeld(mark: Mark, at: Point, near: number): boolean {
  const solid: Mark = isBoxMark(mark) ? { ...mark, kind: 'cover', color: '' } : mark;
  return mark.kind !== 'pen' && mark.kind !== 'highlighter' && isAt(solid, at, near);
}

function strokeGesture(editing: Editing, kind: StrokeMark['kind'], start: Pointer): Gesture {
  const { view, color } = editing;
  const id = crypto.randomUUID();
  const size = editing.lineSize * (kind === 'highlighter' ? 5 : 1);
  const points: number[] = [];
  const add = (pointer: Pointer) => {
    const { x, y } = view.toPicture(pointer);
    points.push(...packPoint(x, y, pointer.pressure));
    editing.draft = strokeMark(id, kind, color, size, points);
  };
  add(start);
  return {
    move: add,
    end() {
      if (editing.draft) editing.add(editing.draft);
      editing.draft = null;
    },
    cancel: () => (editing.draft = null),
  };
}

function writeGesture(editing: Editing, start: Pointer): Gesture {
  let far = false;
  return {
    move(to) {
      far ||= Math.hypot(to.x - start.x, to.y - start.y) > CLICK * 2;
    },
    end() {
      if (far) return;
      const mark = markAt(editing.edit.marks, editing.view.toPicture(start), 0);
      if (mark?.kind === 'text') editing.rewrite(mark);
      else editing.writeAt(editing.view.toPicture(start));
    },
    cancel() {},
  };
}

function shapeGesture(
  editing: Editing,
  kind: LineMark['kind'] | ShapeMark['kind'] | 'cover',
  start: Pointer,
): Gesture {
  const { view } = editing;
  const from = view.toTurned(start);
  const id = crypto.randomUUID();
  return {
    move(to) {
      const far = Math.hypot(to.x - start.x, to.y - start.y) > CLICK;
      editing.draft = far
        ? shapeBetween(editing, id, kind, from, view.toTurned(to), to.shift)
        : null;
    },
    end() {
      const { draft } = editing;
      editing.draft = null;
      if (!draft) return;
      editing.add(draft);
      editing.selected = draft.id;
    },
    cancel: () => (editing.draft = null),
  };
}

/** `from` and `to` are turned, because shapes are level for whoever draws them. */
function shapeBetween(
  editing: Editing,
  id: string,
  kind: LineMark['kind'] | ShapeMark['kind'] | 'cover',
  from: Point,
  to: Point,
  regular: boolean,
): Mark {
  const { size: whole, frame, color, lineSize: size } = editing;
  const onPicture = (point: Point) => fromTurned(whole, frame, point);
  let [dx, dy] = [to.x - from.x, to.y - from.y];
  if (kind === 'line' || kind === 'arrow') {
    if (regular) {
      const length = Math.hypot(dx, dy);
      const angle = Math.round(Math.atan2(dy, dx) / (Math.PI / 4)) * (Math.PI / 4);
      [dx, dy] = [length * Math.cos(angle), length * Math.sin(angle)];
    }
    const end = { x: from.x + dx, y: from.y + dy };
    return { id, kind, color, size, from: onPicture(from), to: onPicture(end) };
  }
  if (regular) {
    const side = Math.max(Math.abs(dx), Math.abs(dy));
    [dx, dy] = [side * (dx < 0 ? -1 : 1), side * (dy < 0 ? -1 : 1)];
  }
  const box = {
    ...onPicture({ x: from.x + dx / 2, y: from.y + dy / 2 }),
    w: Math.max(1, Math.abs(dx)),
    h: Math.max(1, Math.abs(dy)),
    angle: editing.level,
  };
  const cover: CoverMark = { id, kind: 'cover', color, ...box };
  return kind === 'cover' ? cover : { id, kind, color, size, ...box };
}

/** Puts something in the middle with the tool in hand, for those who do not use a pointer. */
export function addInMiddle(editing: Editing): void {
  const { tool, crop, size, frame } = editing;
  if (tool === 'select' || tool === 'pen' || tool === 'highlighter') return;
  const middle = { x: crop.x + crop.w / 2, y: crop.y + crop.h / 2 };
  if (tool === 'text') {
    editing.writeAt(fromTurned(size, frame, middle));
    return;
  }
  const [w, h] = [crop.w / 8, crop.h / 8];
  const mark = shapeBetween(
    editing,
    crypto.randomUUID(),
    tool,
    { x: middle.x - w, y: middle.y + h },
    { x: middle.x + w, y: middle.y - h },
    false,
  );
  editing.add(mark);
  editing.selected = mark.id;
}
