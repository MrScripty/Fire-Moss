/**
 * Voice chat. Everyone who joined sends their microphone to everyone else who
 * joined, directly over WebRTC where possible and over iroh otherwise.
 */
import { SvelteMap } from 'svelte/reactivity';
import type { People } from '../board/presence.svelte';
import type { Links } from '../net/links';
import type { Session } from '../net/session';
import { VoiceReceiver, VoiceSender, relayedVoiceSupported } from './relayed';

const START_TIMEOUT_MS = 5000;
const LEVEL_INTERVAL_MS = 120;
/** Covers 170 ms, so nothing said between two measurements is missed. */
const LEVEL_SAMPLES = 8192;
const SPEAKING_LEVEL = 0.01;

/** Firefox waits forever, without an error, when there is no sound output. */
async function started(context: AudioContext): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(
      () => reject(new Error('the browser found no working sound output')),
      START_TIMEOUT_MS,
    );
  });
  try {
    await Promise.race([context.resume(), timeout]);
  } finally {
    clearTimeout(timer);
  }
}

/** Plays one person, whichever way their audio arrives. */
class Speaker {
  #context: AudioContext;
  #analyser: AnalyserNode;
  #samples: Float32Array<ArrayBuffer>;
  #element: HTMLAudioElement | null = null;
  #trackSource: MediaStreamAudioSourceNode | null = null;
  #relayed: VoiceReceiver | null = null;

  constructor(context: AudioContext) {
    this.#context = context;
    this.#analyser = context.createAnalyser();
    this.#analyser.fftSize = LEVEL_SAMPLES;
    this.#samples = new Float32Array(this.#analyser.fftSize);
  }

  playTrack(track: MediaStreamTrack): void {
    this.#dropTrack();
    const stream = new MediaStream([track]);
    // The element does the playing: Chrome's echo cancellation needs it, and
    // remote tracks stay silent in Web Audio without one.
    this.#element = new Audio();
    this.#element.srcObject = stream;
    void this.#element.play().catch((error) => console.warn('Voice playback blocked', error));
    this.#trackSource = this.#context.createMediaStreamSource(stream);
    this.#trackSource.connect(this.#analyser);
  }

  playRelayed(datagram: Uint8Array): void {
    if (!this.#relayed) {
      const output = this.#context.createGain();
      output.connect(this.#analyser);
      output.connect(this.#context.destination);
      this.#relayed = new VoiceReceiver(this.#context, output);
    }
    this.#relayed.receive(datagram);
  }

  level(): number {
    this.#analyser.getFloatTimeDomainData(this.#samples);
    const sum = this.#samples.reduce((total, sample) => total + sample * sample, 0);
    return Math.sqrt(sum / this.#samples.length);
  }

  #dropTrack(): void {
    this.#trackSource?.disconnect();
    this.#trackSource = null;
    if (this.#element) {
      this.#element.pause();
      this.#element.srcObject = null;
      this.#element = null;
    }
  }

  stop(): void {
    this.#dropTrack();
    this.#relayed?.stop();
    this.#analyser.disconnect();
  }
}

export class Voice {
  joined = $state(false);
  joining = $state(false);
  muted = $state(false);
  /** Peers that are speaking right now. */
  readonly speaking = new SvelteMap<string, true>();

  #session: Session;
  #links: Links;
  #people: People;
  #context: AudioContext | null = null;
  #microphone: MediaStream | null = null;
  #relay: VoiceSender | null = null;
  #speakers = new Map<string, Speaker>();
  /** Tracks can arrive before we have joined or know the peer has. */
  #tracks = new Map<string, MediaStreamTrack>();
  #levelTimer: ReturnType<typeof setInterval> | undefined;
  #stop: (() => void)[];

  constructor(session: Session, links: Links, people: People) {
    this.#session = session;
    this.#links = links;
    this.#people = people;
    this.#stop = [
      links.on('change', () => this.reconcile()),
      links.on('track', (peer, lane, track) => {
        if (lane !== 'voice') return;
        this.#tracks.set(peer, track);
        this.#speakers.get(peer)?.playTrack(track);
      }),
      session.on('datagram', (peer, data) => {
        // Prefer the direct track; during a switchover both may arrive.
        if (!links.isDirect(peer)) this.#speakers.get(peer)?.playRelayed(data);
      }),
      session.on('peer-down', (peer) => this.#tracks.delete(peer)),
    ];
  }

  /** Must be called from a user gesture. Rejects if the microphone is refused. */
  async join(): Promise<void> {
    if (this.joined || this.joining) return;
    this.joining = true;
    try {
      this.#microphone = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
      });
      this.#context = new AudioContext();
      await started(this.#context);
      if (await relayedVoiceSupported(this.#context.sampleRate)) {
        this.#relay = await VoiceSender.start(this.#context, this.#microphone, (packet) =>
          this.#sendRelayed(packet),
        );
      }
      this.joined = true;
      this.setMuted(false);
      this.#levelTimer = setInterval(() => this.#measure(), LEVEL_INTERVAL_MS);
      this.reconcile();
    } catch (error) {
      await this.leave();
      throw error;
    } finally {
      this.joining = false;
    }
  }

  async leave(): Promise<void> {
    clearInterval(this.#levelTimer);
    this.joined = false;
    this.#people.set('voice', null);
    this.reconcile();
    this.#relay?.stop();
    this.#relay = null;
    for (const track of this.#microphone?.getTracks() ?? []) track.stop();
    this.#microphone = null;
    this.speaking.clear();
    await this.#context?.close();
    this.#context = null;
  }

  setMuted(muted: boolean): void {
    this.muted = muted;
    for (const track of this.#microphone?.getTracks() ?? []) track.enabled = !muted;
    if (this.joined) this.#people.set('voice', { muted });
  }

  /** Matches who we send to and play with who is in the voice chat. */
  reconcile(): void {
    const present = new Set<string>();
    if (this.joined) {
      for (const [peer, person] of this.#people.others) if (person.voice) present.add(peer);
    }
    for (const [peer, speaker] of [...this.#speakers]) {
      if (present.has(peer)) continue;
      speaker.stop();
      this.#links.setTrack(peer, 'voice', null);
      this.#speakers.delete(peer);
      this.speaking.delete(peer);
    }
    const track = this.#microphone?.getAudioTracks()[0];
    if (!this.#context || !track) return;
    for (const peer of present) {
      if (!this.#speakers.has(peer)) {
        const speaker = new Speaker(this.#context);
        this.#speakers.set(peer, speaker);
        const incoming = this.#tracks.get(peer);
        if (incoming) speaker.playTrack(incoming);
      }
      this.#links.setTrack(peer, 'voice', track);
    }
  }

  #sendRelayed(packet: Uint8Array): void {
    if (this.muted) return;
    for (const peer of this.#speakers.keys()) {
      if (!this.#links.isDirect(peer)) this.#session.sendDatagram(packet, peer);
    }
  }

  #measure(): void {
    for (const [peer, speaker] of this.#speakers) {
      if (speaker.level() > SPEAKING_LEVEL) this.speaking.set(peer, true);
      else this.speaking.delete(peer);
    }
  }

  async close(): Promise<void> {
    for (const stop of this.#stop) stop();
    await this.leave();
  }
}
