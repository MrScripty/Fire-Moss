/** How much of the festive edge around cards is drawn. */

/** Below this zoom it would only be specks. */
const LEAST_ZOOM = 0.25;
/** Movement costs a layer on the graphics card for each item. */
const LIVELY_ZOOM = 0.5;
const LIVELY_ITEMS = 40;

export function trimDetail(zoom: number, items: number): 'none' | 'still' | 'lively' {
  if (zoom < LEAST_ZOOM) return 'none';
  return zoom >= LIVELY_ZOOM && items <= LIVELY_ITEMS ? 'lively' : 'still';
}
