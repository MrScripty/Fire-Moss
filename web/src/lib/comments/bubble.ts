import type { Point } from '../canvas/geometry';

const GAP = 12;
/** What the bars at the top and the bottom take up. */
const TOP = 78;
const BOTTOM = 84;
const EDGE = 12;

export const BUBBLE_WIDTH = 320;

/** Beside a pin, on the side with room, clear of the bars and of what was marked. */
export function besidePin(
  at: Point,
  height: number,
  view: { width: number; height: number },
  /** Where the marked area begins, which has the pin at its right end. */
  from = at.x,
) {
  const right = at.x + 30 + GAP;
  const clear = from - GAP - BUBBLE_WIDTH;
  const left = clear < EDGE ? at.x - GAP - BUBBLE_WIDTH : clear;
  const fitsRight = right + BUBBLE_WIDTH <= view.width - EDGE;
  const x = fitsRight || left < EDGE ? right : left;
  return {
    x: Math.max(EDGE, Math.min(view.width - EDGE - BUBBLE_WIDTH, x)),
    y: Math.max(TOP, Math.min(view.height - BOTTOM - height, at.y - 40)),
  };
}
