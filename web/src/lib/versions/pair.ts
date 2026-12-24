/**
 * Plays one or two versions of a recording as if they were one, so that
 * switching between them stays at the same moment.
 */
import { LOUDNESS_RATE, LoudnessMeter } from './loudness';

export interface Pair {
  /** Seconds; that of the longer one. */
  readonly duration: number;
  readonly position: number;
  readonly playing: boolean;
  play(): Promise<void>;
  pause(): void;
  seek(to: number): void;
  /** Chooses which one is heard. */
  hear(index: number): void;
  close(): void;
}

/** Long enough not to click, too short to notice. */
const SWITCH_S = 0.012;
/** Time for both sources to be ready before the first sound. */
const LEAD_IN_S = 0.02;

/**
 * Both recordings, decoded into memory and started by the same clock. They
 * never drift apart, not even by one sample.
 */
export class DecodedPair implements Pair {
  #context: AudioContext;
  #buffers: AudioBuffer[];
  #gains: GainNode[];
  #levels: number[];
  #sources: AudioBufferSourceNode[] = [];
  /** The context's time at which the recording was, or would have been, at 0. */
  #zero = 0;
  #rest = 0;
  #heard = 0;
  #playing = false;

  private constructor(context: AudioContext, buffers: AudioBuffer[]) {
    this.#context = context;
    this.#buffers = buffers;
    this.#levels = buffers.map(() => 1);
    this.#gains = buffers.map((_, index) => {
      const gain = context.createGain();
      gain.gain.value = index === 0 ? 1 : 0;
      gain.connect(context.destination);
      return gain;
    });
  }

  static async open(files: Blob[]): Promise<DecodedPair> {
    const context = new AudioContext({ sampleRate: LOUDNESS_RATE });
    try {
      const buffers = await Promise.all(
        files.map(async (file) => context.decodeAudioData(await file.arrayBuffer())),
      );
      return new DecodedPair(context, buffers);
    } catch (error) {
      void context.close();
      throw error;
    }
  }

  get duration(): number {
    return Math.max(...this.#buffers.map(({ duration }) => duration));
  }

  get position(): number {
    if (!this.#playing) return this.#rest;
    return Math.min(this.duration, Math.max(this.#rest, this.#context.currentTime - this.#zero));
  }

  get playing(): boolean {
    // At the end it stops by itself.
    if (this.#playing && this.position >= this.duration) this.pause();
    return this.#playing;
  }

  async play(): Promise<void> {
    await this.#context.resume();
    if (this.#playing || this.#context.state === 'closed') return;
    if (this.#rest >= this.duration) this.#rest = 0;
    this.#playing = true;
    this.#start();
  }

  #start(): void {
    const when = this.#context.currentTime + LEAD_IN_S;
    this.#zero = when - this.#rest;
    this.#sources = this.#buffers.map((buffer, index) => {
      const source = this.#context.createBufferSource();
      source.buffer = buffer;
      source.connect(this.#gains[index]!);
      if (this.#rest < buffer.duration) source.start(when, this.#rest);
      return source;
    });
  }

  #stop(): void {
    // Those that never started have nothing to stop.
    for (const source of this.#sources.splice(0)) source.disconnect();
  }

  pause(): void {
    this.#rest = this.position;
    this.#playing = false;
    this.#stop();
  }

  seek(to: number): void {
    this.#rest = Math.min(this.duration, Math.max(0, to));
    if (!this.#playing) return;
    this.#stop();
    this.#start();
  }

  hear(index: number): void {
    this.#heard = index;
    const now = this.#context.currentTime;
    this.#gains.forEach(({ gain }, each) => {
      gain.cancelScheduledValues(now);
      gain.setValueAtTime(gain.value, now);
      gain.linearRampToValueAtTime(each === index ? this.#levels[each]! : 0, now + SWITCH_S);
    });
  }

  /** How strongly each one is played, from 0 to 1. */
  setLevels(levels: number[]): void {
    this.#levels = levels;
    this.hear(this.#heard);
  }

  /** In LUFS. Works in short pieces, so that the page stays usable meanwhile. */
  async loudness(): Promise<(number | null)[]> {
    const levels: (number | null)[] = [];
    for (const buffer of this.#buffers) {
      const channels = Array.from({ length: buffer.numberOfChannels }, (_, channel) =>
        buffer.getChannelData(channel),
      );
      const meter = new LoudnessMeter(channels.length);
      const piece = LOUDNESS_RATE * 2;
      for (let from = 0; from < buffer.length; from += piece) {
        meter.add(channels.map((data) => data.subarray(from, from + piece)));
        await new Promise((resolve) => setTimeout(resolve));
        if (this.#context.state === 'closed') return [];
      }
      levels.push(meter.result());
    }
    return levels;
  }

  close(): void {
    this.#playing = false;
    this.#stop();
    void this.#context.close();
  }
}

const ALIGN_MS = 200;
/** Closer than two pictures of a video. */
const IN_STEP_S = 0.04;
/** More than this is made up by jumping instead of by running faster. */
const JUMP_S = 0.4;

/** Media elements kept in step: for video, and for sound too long to decode. */
export class StreamedPair implements Pair {
  #media: HTMLMediaElement[];
  #timer: ReturnType<typeof setInterval>;
  #playing = false;

  /** The elements must know their duration already. */
  constructor(media: HTMLMediaElement[]) {
    this.#media = media;
    this.hear(0);
    this.#timer = setInterval(() => this.#align(), ALIGN_MS);
  }

  /** The longest one, which the others follow. */
  get #leader(): HTMLMediaElement {
    return this.#media.reduce((a, b) => (length(b) > length(a) ? b : a));
  }

  get duration(): number {
    return length(this.#leader);
  }

  get position(): number {
    return this.#leader.currentTime;
  }

  get playing(): boolean {
    if (this.#playing && this.#leader.ended) this.pause();
    return this.#playing;
  }

  async play(): Promise<void> {
    if (this.#leader.ended) this.seek(0);
    this.#playing = true;
    try {
      await this.#resume();
    } catch (error) {
      // An AbortError only means that it was paused again before it began.
      if (error instanceof DOMException && error.name === 'AbortError') return;
      this.pause();
      throw error;
    }
  }

  async #resume(): Promise<void> {
    const at = this.position;
    await Promise.all(this.#media.filter((each) => at < length(each)).map((each) => each.play()));
  }

  pause(): void {
    this.#playing = false;
    for (const each of this.#media) {
      each.pause();
      each.playbackRate = 1;
    }
    this.seek(this.position);
  }

  seek(to: number): void {
    for (const each of this.#media) each.currentTime = Math.min(to, length(each));
    // One that had come to its end has to be started again.
    if (this.#playing) this.#resume().catch(() => this.pause());
  }

  #align(): void {
    if (!this.playing) return;
    const leader = this.#leader;
    for (const each of this.#media) {
      if (each === leader || each.ended || each.seeking || leader.seeking) continue;
      const behind = leader.currentTime - each.currentTime;
      if (Math.abs(behind) > JUMP_S) each.currentTime = Math.min(leader.currentTime, length(each));
      each.playbackRate = Math.abs(behind) > IN_STEP_S ? 1 + Math.sign(behind) * 0.08 : 1;
    }
  }

  hear(index: number): void {
    this.#media.forEach((each, i) => (each.muted = i !== index));
  }

  close(): void {
    clearInterval(this.#timer);
    this.#playing = false;
    for (const each of this.#media) each.pause();
  }
}

function length(media: HTMLMediaElement): number {
  return Number.isFinite(media.duration) ? media.duration : 0;
}

/** Waits until an element knows how long its recording is. */
export function metadata(media: HTMLMediaElement): Promise<void> {
  if (media.readyState >= HTMLMediaElement.HAVE_METADATA) return Promise.resolve();
  return new Promise((resolve, reject) => {
    media.addEventListener('loadedmetadata', () => resolve(), { once: true });
    media.addEventListener('error', () => reject(new Error('This browser cannot play it')), {
      once: true,
    });
  });
}

/** Two stereo recordings of this length take about 700 MB once decoded. */
const MAX_DECODED_S = 15 * 60;

export function fitsInMemory(media: HTMLMediaElement[]): boolean {
  return media.every((each) => Number.isFinite(each.duration) && each.duration <= MAX_DECODED_S);
}
