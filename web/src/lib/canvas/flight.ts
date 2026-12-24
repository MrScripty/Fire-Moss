/** Short camera moves that show where on the board one is going. */
import type { Camera, View } from './camera.svelte';

const MIN_MS = 180;
const MAX_MS = 420;

let current = 0;
let destination: View | null = null;
/** Where the latest move put the camera, on its way or at the end. */
let last: View | null = null;

const same = (a: View, b: View) => a.x === b.x && a.y === b.y && a.zoom === b.zoom;

/** Whether nothing else has moved the camera since it was sent somewhere. */
export function onCourse(camera: Camera): boolean {
  return last !== null && same(camera, last);
}

/**
 * Moves the camera to a view. Stops as soon as anything else moves it. People
 * whose system asks for less motion are there at once.
 */
export function fly(camera: Camera, to: View): void {
  if (destination && same(destination, to) && onCourse(camera)) return;
  cancelAnimationFrame(current);
  destination = null;
  const from: View = { x: camera.x, y: camera.y, zoom: camera.zoom };
  const steps = distance(camera, from, to);
  if (steps < 0.01 || matchMedia('(prefers-reduced-motion: reduce)').matches) {
    last = to;
    Object.assign(camera, to);
    return;
  }
  const duration = Math.min(MAX_MS, MIN_MS + steps * 120);
  const start = performance.now();
  last = from;
  destination = to;
  const frame = (now: number) => {
    if (!onCourse(camera)) {
      destination = null;
      return;
    }
    const t = Math.min(1, Math.max(0, (now - start) / duration));
    last = t === 1 ? to : between(from, to, 1 - (1 - t) ** 3);
    if (t === 1) destination = null;
    Object.assign(camera, last);
    if (t < 1) current = requestAnimationFrame(frame);
  };
  current = requestAnimationFrame(frame);
}

/** Roughly how many screens away, zooming included. */
function distance({ width, height }: Camera, from: View, to: View): number {
  const zoom = Math.min(from.zoom, to.zoom);
  const across = Math.hypot(((to.x - from.x) * zoom) / width, ((to.y - from.y) * zoom) / height);
  return across + Math.abs(Math.log2(to.zoom / from.zoom));
}

/** Zooms evenly, and keeps the point both views have in common in place while it does. */
export function between(from: View, to: View, share: number): View {
  const zoom = from.zoom * (to.zoom / from.zoom) ** share;
  const change = 1 / to.zoom - 1 / from.zoom;
  const along = Math.abs(change) < 1e-9 ? share : (1 / zoom - 1 / from.zoom) / change;
  return { x: from.x + (to.x - from.x) * along, y: from.y + (to.y - from.y) * along, zoom };
}
