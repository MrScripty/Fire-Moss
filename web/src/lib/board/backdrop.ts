/** What a board looks like behind its items. Stored with the board, for everyone. */
export const STILL = ['mist', 'contours', 'dots', 'grid', 'plain'] as const;
export const MOVING = ['aurora', 'embers', 'tides', 'ripples'] as const;
export const BACKDROPS = [...STILL, ...MOVING] as const;
export type Backdrop = (typeof BACKDROPS)[number];

export const isMoving = (kind: Backdrop): boolean => MOVING.some((moving) => moving === kind);
