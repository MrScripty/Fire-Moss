/** Short sounds that go with what someone does. */
import type { Occasion } from './occasion';

/** What just happened on the board. */
export type SoundCue = 'add' | 'remove';

/**
 * Plays the sound for something this person did, in the manner of the occasion.
 * Silent when they do not want sounds, and never fails.
 */
export function playCue(_cue: SoundCue, _occasion: Occasion | null): void {
  // Filled in together with the recordings.
}
