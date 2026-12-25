/** Plays a mix through the speakers, exactly on time. */
import { RATE } from './arrangement';
import { levelAt, type Piece } from './plan';

/** Time for everything to be ready before the first sound. */
const LEAD_IN_S = 0.03;
/** Long enough not to click when playing starts, stops or changes. */
const FADE_S = 0.005;
/** How long before a loop starts again that is prepared. */
const AHEAD_S = 0.6;
const CHECK_MS = 100;
/** A sound card that is busy or was unplugged can keep a page waiting for ever. */
const START_MS = 6000;

export type Buffers = ReadonlyMap<string, AudioBuffer>;

export interface Loop {
  from: number;
  to: number;
}

/** Everything that was started together, so that it can be faded out together. */
interface Run {
  bus: GainNode;
  sources: AudioBufferSourceNode[];
  /** The context's time at which the mix was, or would have been, at 0. */
  zero: number;
  /** In samples. */
  from: number;
  to: number;
}

export class Player {
  #context: AudioContext;
  #meters: AnalyserNode[];
  #out: GainNode;
  #pieces: readonly Piece[] = [];
  #buffers: Buffers = new Map();
  #loop: Loop | null = null;
  #length = 0;
  /** The last ones are those that will be heard last. */
  #runs: Run[] = [];
  #rest = 0;
  #playing = false;
  #timer: ReturnType<typeof setInterval> | undefined;

  constructor() {
    this.#context = new AudioContext({ sampleRate: RATE });
    this.#out = this.#context.createGain();
    // Everything is stereo from here on, also when nothing but mono is played.
    this.#out.channelCount = 2;
    this.#out.channelCountMode = 'explicit';
    this.#out.connect(this.#context.destination);
    const splitter = this.#context.createChannelSplitter(2);
    this.#out.connect(splitter);
    this.#meters = [0, 1].map((channel) => {
      const meter = this.#context.createAnalyser();
      meter.fftSize = 2048;
      splitter.connect(meter, channel);
      return meter;
    });
  }

  /** What to play. While playing, it goes on with the new mix at the same moment. */
  load(pieces: readonly Piece[], buffers: Buffers, length: number): void {
    this.#pieces = pieces;
    this.#buffers = buffers;
    this.#length = length;
    if (this.#playing) this.#restart(null);
  }

  set loop(loop: Loop | null) {
    this.#loop = loop;
    if (this.#playing) this.#restart(null);
  }

  get playing(): boolean {
    if (this.#playing && !this.#loop && this.position >= this.#length) this.pause();
    return this.#playing;
  }

  /** What is heard right now, in samples. */
  get position(): number {
    if (!this.#playing) return this.#rest;
    const { currentTime, outputLatency } = this.#context;
    const heard = currentTime - (outputLatency || 0);
    const run = this.#runs.findLast(({ zero, from }) => heard >= zero + from / RATE);
    if (!run) return this.#rest;
    return Math.min(run.to, Math.max(run.from, Math.round((heard - run.zero) * RATE)));
  }

  /** Rejects when the browser does not get to play anything. */
  async play(): Promise<void> {
    const started = this.#context.resume().then(() => true);
    const late = new Promise<false>((resolve) => setTimeout(() => resolve(false), START_MS));
    if (!(await Promise.race([started, late]))) throw new Error('The sound output did not start');
    if (this.#playing || this.#context.state === 'closed') return;
    if (!this.#loop && this.#rest >= this.#length) this.#rest = 0;
    this.#playing = true;
    this.#restart(this.#rest);
    this.#timer = setInterval(() => this.#prepare(), CHECK_MS);
  }

  pause(): void {
    if (!this.#playing) return;
    this.#rest = this.position;
    this.#playing = false;
    clearInterval(this.#timer);
    this.#silence(this.#context.currentTime);
  }

  seek(to: number): void {
    this.#rest = Math.max(0, Math.round(to));
    if (this.#playing) this.#restart(this.#rest);
  }

  /** The highest value on each side just now. Above 1 it is too loud. */
  peaks(): [number, number] {
    const values = new Float32Array(this.#meters[0]!.fftSize);
    const [left, right] = this.#meters.map((meter) => {
      meter.getFloatTimeDomainData(values);
      return values.reduce((peak, value) => Math.max(peak, Math.abs(value)), 0);
    });
    return [left!, right!];
  }

  /** From a moment of the mix, or without a gap from where playing is by then. */
  #restart(from: number | null): void {
    // On a whole sample, or every sound would be calculated anew in between.
    const when = Math.ceil((this.#context.currentTime + LEAD_IN_S) * RATE) / RATE;
    const run = this.#runs.findLast(({ zero, from }) => when >= zero + from / RATE);
    const at = from ?? (run ? Math.round((when - run.zero) * RATE) : this.#rest);
    this.#rest = from ?? this.position;
    this.#silence(when);
    const loop = this.#loop;
    const start = loop && (at < loop.from || at >= loop.to) ? loop.from : at;
    this.#start(start, loop ? loop.to : this.#length, when);
  }

  /** Lets the next round of a loop begin on the sample after the last one. */
  #prepare(): void {
    const loop = this.#loop;
    const last = this.#runs.at(-1);
    if (!loop || !last) return;
    const end = last.zero + last.to / RATE;
    if (end - this.#context.currentTime < AHEAD_S) this.#start(loop.from, loop.to, end);
    const over = this.#runs.filter(
      ({ zero, to }) => zero + to / RATE < this.#context.currentTime - 1,
    );
    for (const run of over) this.#drop(run);
  }

  #start(from: number, to: number, when: number): void {
    const context = this.#context;
    const bus = context.createGain();
    bus.connect(this.#out);
    const zero = when - from / RATE;
    bus.gain.setValueAtTime(0, when);
    bus.gain.linearRampToValueAtTime(1, when + FADE_S);
    if (to < this.#length) {
      const end = zero + to / RATE;
      bus.gain.setValueAtTime(1, Math.max(when + FADE_S, end - FADE_S));
      bus.gain.linearRampToValueAtTime(0, Math.max(when + FADE_S, end));
    }
    const sources: AudioBufferSourceNode[] = [];
    for (const piece of this.#pieces) {
      const buffer = this.#buffers.get(piece.asset);
      const [start, end] = [Math.max(from, piece.at), Math.min(to, piece.at + piece.length)];
      if (!buffer || start >= end) continue;
      const skipped = start - piece.at;
      const gain = context.createGain();
      const at = (t: number) => zero + (piece.at + t) / RATE;
      gain.gain.setValueAtTime(levelAt(piece, skipped), at(skipped));
      for (const [t, level] of piece.curve) {
        if (t > skipped) gain.gain.linearRampToValueAtTime(level, at(t));
      }
      const source = context.createBufferSource();
      source.buffer = buffer;
      source.connect(gain).connect(bus);
      source.start(at(skipped), (piece.from + skipped) / RATE, (end - start) / RATE);
      sources.push(source);
    }
    this.#runs.push({ bus, sources, zero, from, to });
  }

  /** Fades out what is playing at a moment that is now or soon. */
  #silence(when: number): void {
    for (const run of this.#runs.splice(0)) {
      const { gain } = run.bus;
      gain.cancelScheduledValues(when);
      gain.setValueAtTime(1, when);
      gain.linearRampToValueAtTime(0, when + FADE_S);
      for (const source of run.sources) source.stop(when + FADE_S);
      setTimeout(() => run.bus.disconnect(), (when - this.#context.currentTime + 1) * 1000);
    }
  }

  #drop(run: Run): void {
    this.#runs = this.#runs.filter((one) => one !== run);
    run.bus.disconnect();
  }

  close(): void {
    clearInterval(this.#timer);
    this.#playing = false;
    this.#runs = [];
    void this.#context.close();
  }
}
