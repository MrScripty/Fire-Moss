/** Short sounds that go with what someone does. scripts/sounds.ts makes the files. */
import { effects } from './effects.svelte';
import type { Occasion } from './occasion';

/** What just happened on the board. */
export type SoundCue = 'add' | 'remove';

/** Addresses only: each file is fetched when it is first heard. */
const FILES = import.meta.glob<string>('./sounds/*.mp3', {
  query: '?url&no-inline',
  import: 'default',
  eager: true,
});
/** What happens this soon after something else belongs to it, such as many files at once. */
const TOGETHER_MS = 600;
const GREETED = 'fire-moss:greeted';

const players = new Map<string, HTMLAudioElement>();
let lastHeard = -Infinity;
/** The last day on which a greeting was heard or tried, to look it up only once. */
let greeted = '';

/** Returns whether the browser refused, which it does before the first click or key. */
async function play(name: string): Promise<{ refused: boolean }> {
  lastHeard = performance.now();
  let player = players.get(name);
  if (!player) {
    player = new Audio(FILES[`./sounds/${name}.mp3`]);
    players.set(name, player);
  }
  player.currentTime = 0;
  try {
    await player.play();
    return { refused: false };
  } catch (error) {
    console.warn('A sound could not be played', error);
    return { refused: error instanceof DOMException && error.name === 'NotAllowedError' };
  }
}

/**
 * Plays the sound for something this person did, in the manner of the occasion.
 * Silent when they do not want sounds, and never fails.
 */
export function playCue(cue: SoundCue, occasion: Occasion | null): void {
  if (!effects.sounds) return;
  if (performance.now() - lastHeard < TOGETHER_MS) {
    lastHeard = performance.now();
    return;
  }
  void play(occasion ? `${occasion}-${cue}` : cue);
}

/** Plays a greeting, once on each day of a holiday. */
export async function greet(occasion: Occasion): Promise<void> {
  const today = new Date().toDateString();
  if (!effects.sounds || greeted === today) return;
  greeted = today;
  try {
    if (localStorage.getItem(GREETED) === today) return;
    if ((await play(`${occasion}-greeting`)).refused) greeted = '';
    else localStorage.setItem(GREETED, today);
  } catch (error) {
    console.warn('Whether the greeting was heard cannot be remembered', error);
  }
}
