/** Playing an arrangement: where it is, whether it repeats, and how loud it gets. */
import { endOf, type Arrangement } from './arrangement';
import { channelsOf, peakOf, type Peak, type Samples } from './mix';
import { planOf, type Piece } from './plan';
import { Player, type Loop } from './player';
import type { Sounds } from './sounds.svelte';

/** Changes follow each other quickly while something is dragged. */
const RELOAD_MS = 90;
const MEASURE_MS = 350;
/** Meters fall this much of their height in a second. */
const FALL = 1.2;

export class Deck {
  playing = $state(false);
  /** The playhead, in samples. */
  position = $state(0);
  loop = $state.raw<Loop | null>(null);
  levels = $state.raw<[number, number]>([0, 0]);
  /** The loudest moment of the whole mix, once measured. */
  peak = $state.raw<Peak | null>(null);
  problem = $state('');

  #sounds: Sounds;
  #player: Player | null = null;
  #starting = false;
  #pieces: Piece[] = [];
  #buffers = new Map<string, AudioBuffer>();
  #samples = new Map<string, Samples>();
  length = $state(0);
  #reload: ReturnType<typeof setTimeout> | undefined;
  #measure: ReturnType<typeof setTimeout> | undefined;
  /** Counts what was asked to be measured, so that only the newest result is shown. */
  #asked = 0;
  #frame = 0;
  #last = 0;

  constructor(sounds: Sounds) {
    this.#sounds = sounds;
  }

  get pieces(): readonly Piece[] {
    return this.#pieces;
  }

  get samples(): ReadonlyMap<string, Samples> {
    return this.#samples;
  }

  get channels(): number {
    return channelsOf(this.#pieces, this.#samples);
  }

  /** Files that are heard in the mix and are not ready. Reads their state. */
  missingFrom(arrangement: Arrangement): string[] {
    return [...new Set(planOf(arrangement).map(({ asset }) => asset))].filter(
      (asset) => this.#sounds.stateOf(asset).status !== 'ready',
    );
  }

  /** Follows a change. Reads the state of the sounds, so an effect can call it. */
  load(arrangement: Arrangement): void {
    this.#pieces = planOf(arrangement);
    this.length = endOf(this.#pieces);
    this.#buffers = new Map();
    this.#samples = new Map();
    for (const { asset } of this.#pieces) {
      const state = this.#sounds.stateOf(asset);
      if (state.status !== 'ready') continue;
      this.#buffers.set(asset, state.buffer);
      this.#samples.set(asset, state.samples);
    }
    if (this.#player) {
      this.#reload ??= setTimeout(() => {
        this.#reload = undefined;
        this.#player?.load(this.#pieces, this.#buffers, this.length);
      }, RELOAD_MS);
    }
    clearTimeout(this.#measure);
    this.#measure = setTimeout(() => void this.#findPeak(), MEASURE_MS);
  }

  async #findPeak(): Promise<void> {
    this.#asked += 1;
    const mine = this.#asked;
    const ready = this.#pieces.filter(({ asset }) => this.#samples.has(asset));
    const peak = await peakOf(ready, this.#samples, this.length, () => mine === this.#asked);
    if (peak && mine === this.#asked) this.peak = peak;
  }

  async toggle(): Promise<void> {
    if (this.playing) {
      this.pause();
      return;
    }
    if (this.#starting) return;
    this.#starting = true;
    this.problem = '';
    try {
      if (!this.#player) {
        this.#player = new Player();
        this.#player.load(this.#pieces, this.#buffers, this.length);
        this.#player.loop = this.loop;
        this.#player.seek(this.position);
      }
      const player = this.#player;
      await player.play();
      // The editor was closed meanwhile.
      if (this.#player !== player) return;
      this.playing = player.playing;
      this.#last = performance.now();
      this.#frame = requestAnimationFrame(() => this.#follow());
    } catch (error) {
      console.warn('Could not play the arrangement', error);
      this.problem = 'No sound comes out of this browser right now. Play it again to retry.';
      // The next try gets a new connection to the sound card.
      this.#player?.close();
      this.#player = null;
    } finally {
      this.#starting = false;
    }
  }

  pause(): void {
    this.#player?.pause();
    this.#follow();
  }

  seek(to: number): void {
    this.position = Math.max(0, Math.round(to));
    this.#player?.seek(this.position);
  }

  setLoop(loop: Loop | null): void {
    this.loop = loop;
    if (this.#player) this.#player.loop = loop;
    if (loop && !this.playing) this.seek(loop.from);
  }

  #follow(): void {
    cancelAnimationFrame(this.#frame);
    const player = this.#player;
    if (!player) return;
    this.playing = player.playing;
    this.position = player.position;
    const now = performance.now();
    const fallen = ((now - this.#last) / 1000) * FALL;
    this.#last = now;
    const peaks = this.playing ? player.peaks() : ([0, 0] as const);
    const [left, right] = this.levels;
    this.levels = [Math.max(peaks[0], left - fallen, 0), Math.max(peaks[1], right - fallen, 0)];
    if (this.playing || this.levels.some((level) => level > 0)) {
      this.#frame = requestAnimationFrame(() => this.#follow());
    }
  }

  close(): void {
    this.#asked += 1;
    clearTimeout(this.#reload);
    clearTimeout(this.#measure);
    cancelAnimationFrame(this.#frame);
    this.#player?.close();
    this.#player = null;
  }
}
