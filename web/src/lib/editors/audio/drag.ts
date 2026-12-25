/** What dragging does in the timeline. Positions are in samples and in tracks. */
import { byStart, type Clip } from './arrangement';
import type { Deck } from './deck.svelte';
import type { Desk } from './desk.svelte';
import { move, moveToNewTrack, setFades, trim } from './edit';
import { snap } from './snap';

export type Grip = 'body' | 'start' | 'end' | 'fadeIn' | 'fadeOut';

export interface Pointer {
  at: number;
  /** The number of the track. One more than there are stands for a new one. */
  row: number;
  /** Whether to meet edges, the playhead and the ruler. */
  snapping: boolean;
}

/** How things on screen translate, at the time they are needed. */
export interface Measure {
  /** How close is close, in samples. */
  within: () => number;
  /** The finest lines on the ruler, in samples. */
  grid: () => number;
}

export interface Drag {
  /** Returns the moment where something met something else. */
  move(pointer: Pointer): number | null;
  end(): void;
  /** Puts everything back. */
  cancel(): void;
}

export function startDrag(
  desk: Desk,
  deck: Deck,
  grip: Grip,
  held: Clip,
  start: Pointer,
  measure: Measure,
): Drag {
  const settle = desk.begin();
  const before = desk.arrangement!;
  const clips = desk.selection.has(held.id) ? desk.selected.toSorted(byStart) : [held];
  const ids = new Set(clips.map(({ id }) => id));
  const rows = before.tracks.length;
  let last = start;

  const targets = () => [
    0,
    deck.position,
    ...(deck.loop ? [deck.loop.from, deck.loop.to] : []),
    ...desk.clips.filter(({ id }) => !ids.has(id)).flatMap(({ at, length }) => [at, at + length]),
  ];

  function moveBy(by: number, { row, snapping }: Pointer): number | null {
    const edges = clips.flatMap(({ at, length }) => [at + by, at + length + by]);
    const met = snapping
      ? snap(edges, targets(), measure.grid(), measure.within())
      : { by: 0, to: null };
    // A new track is only made when the pointer is released there.
    const down = Math.min(row, rows - 1) - start.row;
    desk.rearrange(move(before, clips, Math.round(by + met.by), down));
    return met.to;
  }

  /** Every chosen clip changes by as much as the one that is held. */
  function trimBy(edge: 'start' | 'end', by: number, { snapping }: Pointer): number | null {
    const at = edge === 'start' ? held.at : held.at + held.length;
    const met = snapping
      ? snap([at + by], targets(), measure.grid(), measure.within())
      : { by: 0, to: null };
    for (const clip of clips) {
      const own = edge === 'start' ? clip.at : clip.at + clip.length;
      desk.rearrange(trim([clip], edge, own + by + met.by));
    }
    return met.to;
  }

  return {
    move(pointer) {
      last = pointer;
      const by = pointer.at - start.at;
      switch (grip) {
        case 'body':
          return moveBy(by, pointer);
        case 'start':
        case 'end':
          return trimBy(grip, by, pointer);
        case 'fadeIn':
          desk.rearrange(setFades(clips, { fadeIn: held.fadeIn + by }));
          return null;
        case 'fadeOut':
          desk.rearrange(setFades(clips, { fadeOut: held.fadeOut - by }));
          return null;
      }
    },
    end() {
      if (grip === 'body' && last.row >= rows) {
        const first = desk.clips.find(({ id }) => id === clips[0]!.id);
        if (first) desk.rearrange(moveToNewTrack(before, clips, first.at - clips[0]!.at));
      }
      settle();
    },
    cancel() {
      desk.rearrange({ clips: new Map(clips.map((clip) => [clip.id, clip])) });
      settle();
    },
  };
}
