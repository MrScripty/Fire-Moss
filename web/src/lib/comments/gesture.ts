import type { Gesture, PointerInfo } from '../canvas/gestures';
import type { Comments } from './comments.svelte';

/** A click comments on a place, a drag on an area. */
export function commentGesture(comments: Comments, start: PointerInfo): Gesture {
  const from = { x: start.px, y: start.py };
  let to = from;
  return {
    move({ px, py }) {
      to = { x: px, y: py };
      comments.marking = { from, to, keys: false };
    },
    end: () => comments.startAt(from, to),
    cancel: () => (comments.marking = null),
  };
}
