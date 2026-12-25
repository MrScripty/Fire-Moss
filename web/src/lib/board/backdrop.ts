/** What a board looks like behind its items. Stored with the board, for everyone. */
import { oneOf } from '../decode';
import { OCCASIONS } from '../effects/occasion';

export const STILL = ['mist', 'contours', 'dots', 'grid', 'plain'] as const;
export const MOVING = ['aurora', 'embers', 'tides', 'ripples'] as const;
export const WEATHER = ['clear', 'rain', 'storm', 'snow', 'fog'] as const;
export const HOLIDAYS = OCCASIONS;
/** Painted, with a sky of their own. They move as well. */
export const SCENES = [...WEATHER, ...HOLIDAYS] as const;
export const BACKDROPS = [...STILL, ...MOVING, ...SCENES] as const;
export type Scene = (typeof SCENES)[number];
export type Backdrop = (typeof BACKDROPS)[number];

export const isMoving = (kind: Backdrop): boolean => oneOf(kind, STILL) === null;
export const isScene = (kind: Backdrop): kind is Scene => oneOf(kind, SCENES) !== null;
