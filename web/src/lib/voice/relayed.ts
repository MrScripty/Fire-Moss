/**
 * Voice over iroh, for pairs of people whose browsers cannot connect directly.
 * Opus packets travel as datagrams; late or lost ones are simply not played.
 */
import captureUrl from './capture.worklet.js?worker&url';
import { decodeVoice, encodeVoice } from '../net/protocol';

/** Opus always decodes to this rate. */
const DECODED_RATE = 48_000;
const FRAME_US = 20_000;
/** Playback delay that hides network jitter. */
const JITTER_S = 0.08;
/** Beyond this the listener has fallen behind; skip ahead. */
const MAX_LAG_S = 0.4;

function encoding(sampleRate: number): AudioEncoderConfig {
  return { codec: 'opus', sampleRate, numberOfChannels: 1, bitrate: 32_000 };
}

export async function relayedVoiceSupported(sampleRate: number): Promise<boolean> {
  if (typeof AudioEncoder === 'undefined' || typeof AudioDecoder === 'undefined') return false;
  return (await AudioEncoder.isConfigSupported(encoding(sampleRate))).supported ?? false;
}

/** Encodes a microphone track once, however many people receive it. */
export class VoiceSender {
  #encoder: AudioEncoder;
  #source: MediaStreamAudioSourceNode;
  #worklet: AudioWorkletNode;
  #sequence = 0;
  #timestamp = 0;

  private constructor(
    context: AudioContext,
    stream: MediaStream,
    onPacket: (data: Uint8Array) => void,
  ) {
    this.#encoder = new AudioEncoder({
      output: (chunk) => {
        const packet = new Uint8Array(chunk.byteLength);
        chunk.copyTo(packet);
        onPacket(encodeVoice(this.#sequence, packet));
        this.#sequence = (this.#sequence + 1) >>> 0;
      },
      error: (error) => console.error('Voice encoding stopped', error),
    });
    // The microphone's own rate: Firefox cannot mix rates in one context.
    const { sampleRate } = context;
    this.#encoder.configure(encoding(sampleRate));
    this.#source = context.createMediaStreamSource(stream);
    this.#worklet = new AudioWorkletNode(context, 'fire-moss-capture', { numberOfOutputs: 0 });
    this.#worklet.port.onmessage = ({ data }: MessageEvent<Float32Array<ArrayBuffer>>) => {
      if (this.#encoder.state !== 'configured') return;
      const audio = new AudioData({
        format: 'f32-planar',
        sampleRate,
        numberOfFrames: data.length,
        numberOfChannels: 1,
        timestamp: this.#timestamp,
        data,
      });
      this.#timestamp += FRAME_US;
      this.#encoder.encode(audio);
      audio.close();
    };
    this.#source.connect(this.#worklet);
  }

  static async start(
    context: AudioContext,
    stream: MediaStream,
    onPacket: (data: Uint8Array) => void,
  ): Promise<VoiceSender> {
    await context.audioWorklet.addModule(captureUrl);
    return new VoiceSender(context, stream, onPacket);
  }

  stop(): void {
    this.#worklet.port.onmessage = null;
    this.#source.disconnect();
    this.#worklet.disconnect();
    if (this.#encoder.state !== 'closed') this.#encoder.close();
  }
}

/** Plays the packets of one person into `output`. */
export class VoiceReceiver {
  #context: AudioContext;
  #output: AudioNode;
  #decoder: AudioDecoder;
  #playAt = 0;
  #last: number | null = null;

  constructor(context: AudioContext, output: AudioNode) {
    this.#context = context;
    this.#output = output;
    this.#decoder = this.#createDecoder();
  }

  #createDecoder(): AudioDecoder {
    const decoder = new AudioDecoder({
      output: (audio) => this.#play(audio),
      error: (error) => console.warn('Voice decoding failed', error),
    });
    decoder.configure({ codec: 'opus', sampleRate: DECODED_RATE, numberOfChannels: 1 });
    return decoder;
  }

  receive(datagram: Uint8Array): void {
    const voice = decodeVoice(datagram);
    if (!voice) return;
    // Wrapping comparison: negative means late or duplicated. A large jump
    // back means the sender restarted.
    if (this.#last !== null) {
      const ahead = (voice.sequence - this.#last) | 0;
      if (ahead <= 0 && ahead > -500) return;
    }
    this.#last = voice.sequence;
    // A damaged packet closes the decoder for good.
    if (this.#decoder.state === 'closed') this.#decoder = this.#createDecoder();
    this.#decoder.decode(
      new EncodedAudioChunk({
        type: 'key',
        timestamp: voice.sequence * FRAME_US,
        data: voice.packet,
      }),
    );
  }

  #play(audio: AudioData): void {
    const buffer = this.#context.createBuffer(1, audio.numberOfFrames, audio.sampleRate);
    audio.copyTo(buffer.getChannelData(0), { planeIndex: 0, format: 'f32-planar' });
    audio.close();
    const now = this.#context.currentTime;
    if (this.#playAt < now || this.#playAt > now + MAX_LAG_S) this.#playAt = now + JITTER_S;
    const source = this.#context.createBufferSource();
    source.buffer = buffer;
    source.connect(this.#output);
    source.start(this.#playAt);
    this.#playAt += buffer.duration;
  }

  stop(): void {
    if (this.#decoder.state !== 'closed') this.#decoder.close();
  }
}
