import { panGesture, type Gesture, type PointerInfo } from '../canvas/gestures';
import type { Workspace } from '../workspace.svelte';

const CLICK_PX = 6;
const SWIPE_PX = 40;

/**
 * The pointer while presenting. A click or tap goes on, and so does a swipe,
 * in its direction. Dragging with a mouse moves the board to look closer.
 */
export function presentGesture(
  workspace: Workspace,
  start: PointerInfo,
  isTouch: boolean,
): Gesture {
  const pan = panGesture(workspace, start);
  let last = start;
  let moved = false;
  return {
    move(pointer) {
      last = pointer;
      moved ||= Math.hypot(pointer.px - start.px, pointer.py - start.py) > CLICK_PX;
      if (moved && !isTouch) pan.move(pointer);
    },
    end() {
      const [dx, dy] = [last.px - start.px, last.py - start.py];
      if (!moved) workspace.presenting.go(1);
      else if (isTouch && Math.abs(dx) > SWIPE_PX && Math.abs(dx) > Math.abs(dy)) {
        workspace.presenting.go(dx < 0 ? 1 : -1);
      }
    },
    cancel() {},
  };
}
