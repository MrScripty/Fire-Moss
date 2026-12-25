/** Which part of the time is on screen, and how large. */
import { tick } from 'svelte';
import { RATE } from './arrangement';
import { rulerParts, rulerStep } from './snap';

/** Browsers cannot show elements much wider than this, in pixels. */
const MAX_WIDTH = 15e6;
/** So close that single samples can be told apart. */
const CLOSEST = 0.25;
/** Room behind the last clip, for more. */
const ROOM = 0.5;

export class View {
  /** Samples per pixel. */
  scale = $state(RATE / 50);
  /** Of the lanes that can be seen, in pixels. */
  width = $state(0);
  /** How far the lanes are scrolled, in pixels. */
  left = $state(0);
  /** Where the last clip ends, in samples. */
  end = $state(0);
  #element: HTMLElement | null = null;

  /** Of everything, in pixels. */
  readonly total = $derived(
    Math.min(MAX_WIDTH, Math.ceil(Math.max(this.width, this.end / this.scale + this.width * ROOM))),
  );
  /** Between two numbers on the ruler, in seconds. */
  readonly step = $derived(rulerStep(this.scale / RATE));
  readonly part = $derived(this.step / rulerParts(this.step));

  attach(element: HTMLElement): () => void {
    this.#element = element;
    return () => (this.#element = null);
  }

  /** In whole pixels, so that clips that meet leave no gap. */
  x(at: number): number {
    return Math.round(at / this.scale);
  }

  #limit(scale: number): number {
    const all = (this.end || RATE) / Math.max(100, this.width);
    return Math.max(CLOSEST, this.end / (MAX_WIDTH * 0.9), Math.min(scale, all * 4));
  }

  /** Keeps what is under `anchor`, a distance from the left edge, where it is. */
  async zoomTo(scale: number, anchor = this.width / 2): Promise<void> {
    const at = (this.left + anchor) * this.scale;
    this.scale = this.#limit(scale);
    const left = Math.max(0, at / this.scale - anchor);
    // Otherwise there may not be anything to scroll to yet.
    await tick();
    if (this.#element) this.#element.scrollLeft = left;
  }

  async fit(): Promise<void> {
    this.left = 0;
    await this.zoomTo(this.end / Math.max(100, this.width * 0.94), 0);
  }

  /** Scrolls only when the moment cannot be seen. */
  reveal(at: number): void {
    const x = at / this.scale;
    const element = this.#element;
    if (!element || (x >= this.left && x <= this.left + this.width - 8)) return;
    element.scrollLeft = Math.max(0, x - this.width * 0.1);
  }
}
