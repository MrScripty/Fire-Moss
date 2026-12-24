/** Making areas, by drawing them or around what is selected. */
import type { Item } from '../board/items';
import type { Workspace } from '../workspace.svelte';
import { boundsOf, rectBetween, type Rect } from './geometry';
import type { Draft, Gesture, PointerInfo } from './gestures';

/** Smaller than this was a click, which places an area of a handy size. */
const CLICK_PX = 16;
const HANDY = { w: 720, h: 480 };
/** Between the edge of an area and what it was made around. */
const PADDING = 40;

/** Adds an area and lets its title be typed right away. */
function addArea(workspace: Workspace, rect: Rect): void {
  const { board, areaTone: tone } = workspace;
  board.checkpoint();
  const id = board.add({ type: 'area', title: '', tone, ...rect });
  workspace.select([id]);
  workspace.activate(id);
}

export function areaGesture(
  workspace: Workspace,
  start: PointerInfo,
  setDraft: (draft: Draft | null) => void,
): Gesture {
  const { camera } = workspace;
  const from = camera.toBoard(start.px, start.py);
  let rect: Rect | null = null;
  return {
    move(pointer) {
      rect = rectBetween(from, camera.toBoard(pointer.px, pointer.py));
      setDraft({ kind: 'marquee', rect });
    },
    end() {
      setDraft(null);
      const drawn = rect && Math.max(rect.w, rect.h) * camera.zoom >= CLICK_PX;
      const { w, h } = HANDY;
      workspace.tool = 'select';
      addArea(workspace, drawn ? rect! : { x: from.x - w / 2, y: from.y - h / 2, w, h });
    },
    cancel: () => setDraft(null),
  };
}

export function areaAroundSelection(workspace: Workspace): void {
  const { items, selection } = workspace;
  const chosen = [...selection].map((id) => items.get(id)).filter((item): item is Item => !!item);
  const bounds = boundsOf(chosen);
  if (!bounds) return;
  addArea(workspace, {
    x: bounds.x - PADDING,
    y: bounds.y - PADDING,
    w: bounds.w + PADDING * 2,
    h: bounds.h + PADDING * 2,
  });
}
