/** The files that an arrangement is made of, decoded and ready to be played. */
import { SvelteMap } from 'svelte/reactivity';
import type { AssetLibrary } from '../../assets/library.svelte';
import { RATE, type Sound } from './arrangement';
import type { Samples } from './mix';
import { peaksOf, type Peaks } from './peaks';

/** What is known about a file before it is decoded. */
export type Source = Omit<Sound, 'length'>;

export type SoundState =
  | { status: 'loading'; received: number }
  /** Nobody who is here has the file. It is asked for again when someone joins. */
  | { status: 'missing' }
  | { status: 'reading' }
  | { status: 'ready'; buffer: AudioBuffer; samples: Samples; peaks: Peaks }
  | { status: 'failed'; why: string };

type Decoded = Extract<SoundState, { status: 'reading' | 'ready' | 'failed' }>;

/**
 * Browsers keep decoded sound as 32-bit numbers: an hour in stereo takes 1.4 GB,
 * and a page that asks for too much is simply closed.
 */
const MAX_MINUTES = 30;
const MAX_BYTES = MAX_MINUTES * 60 * RATE * 2 * 4;

export class Sounds {
  readonly #assets: AssetLibrary;
  readonly #decoded = new SvelteMap<string, Decoded>();
  /** What each decoded sound takes, in bytes. The oldest is first. */
  readonly #sizes = new Map<string, number>();
  /** One after the other, as each needs a lot of memory at once. */
  #queue: Promise<unknown> = Promise.resolve();
  #closed = false;
  /** Which files are needed right now. */
  #needed: () => ReadonlySet<string>;

  constructor(assets: AssetLibrary, needed: () => ReadonlySet<string>) {
    this.#assets = assets;
    this.#needed = needed;
  }

  stateOf(asset: string): SoundState {
    const decoded = this.#decoded.get(asset);
    if (decoded) return decoded;
    const file = this.#assets.states.get(asset);
    if (file?.status === 'missing') return { status: 'missing' };
    if (file?.status === 'ready') return { status: 'reading' };
    return { status: 'loading', received: file?.received ?? 0 };
  }

  /** Reads its state, so that an effect that calls this runs again when the file arrives. */
  want(source: Source): void {
    this.#assets.want(source.asset);
    const file = this.#assets.states.get(source.asset);
    if (file?.status !== 'ready' || this.#decoded.has(source.asset)) return;
    this.#decoded.set(source.asset, { status: 'reading' });
    this.#queue = this.#queue.then(async () => {
      if (this.#closed) return;
      const state = await this.#decode(source, file.blob).catch((error: unknown): Decoded => {
        console.warn(`Could not decode ${source.asset.slice(0, 8)}`, error);
        return { status: 'failed', why: `This browser cannot read ${source.name}` };
      });
      if (!this.#closed) this.#decoded.set(source.asset, state);
    });
  }

  /** There can be enough room for a file by now that was refused before. */
  retry(asset: string): void {
    if (this.#decoded.get(asset)?.status === 'failed') this.#decoded.delete(asset);
  }

  async #decode({ asset, name, mime }: Source, blob: Blob): Promise<Decoded> {
    // Asked first, because decoding cannot be stopped once it takes too much.
    const seconds = await durationOf(blob, mime);
    const bytes = seconds * RATE * 2 * 4;
    if (!this.#makeRoom(bytes)) {
      const long = bytes > MAX_BYTES ? `${name} is ${Math.round(seconds / 60)} minutes long. ` : '';
      return {
        status: 'failed',
        why: `${long}The editor can hold ${MAX_MINUTES} minutes of sound at once`,
      };
    }
    // Decodes at the rate that everything here is counted in.
    const context = new OfflineAudioContext(1, 1, RATE);
    const buffer = inStereo(await context.decodeAudioData(await blob.arrayBuffer()));
    const samples: Samples = {
      length: buffer.length,
      channels: buffer.numberOfChannels === 2 ? 2 : 1,
      read: (channel, from, out) => buffer.copyFromChannel(out, channel, from),
    };
    this.#sizes.set(asset, buffer.length * buffer.numberOfChannels * 4);
    return { status: 'ready', buffer, samples, peaks: await peaksOf(samples) };
  }

  /** Lets go of sounds that are not used any more. Returns whether there is enough room then. */
  #makeRoom(bytes: number): boolean {
    let used = [...this.#sizes.values()].reduce((sum, size) => sum + size, 0);
    const needed = this.#needed();
    for (const [asset, size] of [...this.#sizes]) {
      if (used + bytes <= MAX_BYTES) break;
      if (needed.has(asset)) continue;
      this.#sizes.delete(asset);
      this.#decoded.delete(asset);
      used -= size;
    }
    return used + bytes <= MAX_BYTES;
  }

  close(): void {
    this.#closed = true;
    this.#decoded.clear();
    this.#sizes.clear();
  }
}

/** In seconds, without decoding it. */
async function durationOf(blob: Blob, mime: string): Promise<number> {
  const media = document.createElement('audio');
  const url = URL.createObjectURL(blob.slice(0, blob.size, mime));
  try {
    await new Promise<void>((resolve, reject) => {
      media.addEventListener('error', () => reject(media.error ?? new Error('Unreadable')));
      media.addEventListener('durationchange', () => {
        if (Number.isFinite(media.duration)) resolve();
      });
      // Recordings that a browser made do not say how long they are. Going to
      // the end makes the browser find out.
      media.addEventListener('loadedmetadata', () => {
        if (!Number.isFinite(media.duration)) media.currentTime = Number.MAX_SAFE_INTEGER;
      });
      media.preload = 'metadata';
      media.src = url;
    });
    return media.duration;
  } finally {
    media.removeAttribute('src');
    media.load();
    URL.revokeObjectURL(url);
  }
}

const SIDE = Math.SQRT1_2;

/** Brings surround sound down to two channels, as browsers do when they play it. */
function inStereo(buffer: AudioBuffer): AudioBuffer {
  const { numberOfChannels: count, length } = buffer;
  if (count <= 2) return buffer;
  const [left, right, third, fourth, fifth, sixth] = Array.from({ length: count }, (_, i) =>
    buffer.getChannelData(i),
  );
  const stereo = new AudioBuffer({ length, numberOfChannels: 2, sampleRate: RATE });
  const [a, b] = [stereo.getChannelData(0), stereo.getChannelData(1)];
  for (let i = 0; i < length; i += 1) {
    if (count === 6) {
      const centre = SIDE * third![i]!;
      a[i] = left![i]! + centre + SIDE * fifth![i]!;
      b[i] = right![i]! + centre + SIDE * sixth![i]!;
    } else if (count === 4) {
      a[i] = (left![i]! + third![i]!) / 2;
      b[i] = (right![i]! + fourth![i]!) / 2;
    } else {
      a[i] = left![i]!;
      b[i] = right![i]!;
    }
  }
  return stereo;
}
