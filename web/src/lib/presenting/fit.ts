/** Fitting what is presented into windows of any size. */
import type { Camera, Margins } from '../canvas/camera.svelte';

/** Small areas are enlarged, but not without end. */
export const PRESENTED_ZOOM = 4;
/** An area's title sits on top of it. */
const TITLE = 30;
const GAP = 14;

/** For the presenter, who has the whole window. */
export const WHOLE_WINDOW: Margins = { left: 20, right: 20, top: TITLE + GAP, bottom: 20 };

/**
 * For those who follow and keep their toolbars, which must not cover anything.
 * `besides` is what a list on the right takes up.
 */
export function betweenPanels({ width, height }: Camera, besides: number): Margins {
  let [top, bottom] = [0, 0];
  for (const panel of document.querySelectorAll<HTMLElement>('[data-panel]')) {
    const box = panel.getBoundingClientRect();
    if (panel.dataset.panel === 'top') top = Math.max(top, box.bottom);
    else bottom = Math.max(bottom, height - box.top);
  }
  const side = Math.min(20, width * 0.04);
  // Leaves something for the board when the window is hardly larger than the toolbars.
  const most = height * 0.36;
  return {
    left: side,
    right: side + besides,
    top: Math.min(most, top + TITLE + GAP),
    bottom: Math.min(most, bottom + GAP),
  };
}
