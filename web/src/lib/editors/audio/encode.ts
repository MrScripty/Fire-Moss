/**
 * Writes a mix into a file.
 *
 * Opus in a WebM file is small and plays in every browser. It needs an encoder
 * that the browser brings along; a WAV file can always be written, and is large.
 */
import {
  AudioSample,
  AudioSampleSource,
  BufferTarget,
  canEncodeAudio,
  Output,
  Quality,
  WebMOutputFormat,
} from 'mediabunny';
import { MAX_ASSET_BYTES } from '../../board/items';
import { formatBytes } from '../../format';
import { RATE } from './arrangement';
import { channelsOf, mixdown, type Sounds } from './mix';
import type { Piece } from './plan';

export type Format = 'opus' | 'wav';

const EXTENSIONS: Record<Format, string> = { opus: 'weba', wav: 'wav' };
const TYPES: Record<Format, string> = { opus: 'audio/webm', wav: 'audio/wav' };
/** Bits per second and channel. At this rate hardly anyone hears a difference. */
const OPUS_BITS = 80_000;
const WAV_HEADER = 44;

/** Whether this browser can write small files. */
export function canCompress(): Promise<boolean> {
  return canEncodeAudio('opus', {
    numberOfChannels: 2,
    sampleRate: RATE,
    quality: new Quality({ bitrate: OPUS_BITS * 2 }),
  }).catch((error: unknown) => {
    console.warn('Could not ask for an encoder', error);
    return false;
  });
}

/** About how large a file will be, in bytes. */
export function sizeOf(format: Format, length: number, channels: number): number {
  if (format === 'wav') return WAV_HEADER + length * channels * 2;
  return (length / RATE) * ((OPUS_BITS * channels) / 8);
}

/** Refuses what would be too large for a board, before any work is done. */
export function checkSize(format: Format, length: number, channels: number): void {
  const bytes = sizeOf(format, length, channels);
  if (bytes <= MAX_ASSET_BYTES) return;
  const hint = format === 'wav' ? ' Save it as a small file, or shorten it.' : ' Shorten it.';
  throw new Error(
    `This would be about ${formatBytes(bytes)} large. Files can be up to 100 MB.${hint}`,
  );
}

export interface Job {
  pieces: readonly Piece[];
  sounds: Sounds;
  /** In samples. */
  length: number;
  /** Without an extension. */
  name: string;
  format: Format;
  /** From 0 to 1. */
  onProgress: (done: number) => void;
  /** Rejects with its reason when it is not wanted any more. */
  signal: AbortSignal;
}

export async function render(job: Job): Promise<File> {
  const { pieces, sounds, length, name, format } = job;
  const channels = channelsOf(pieces, sounds);
  checkSize(format, length, channels);
  const data = await (format === 'wav' ? writeWav : writeOpus)(job, channels);
  return new File(data, `${name}.${EXTENSIONS[format]}`, { type: TYPES[format] });
}

async function* steps({ pieces, sounds, length, onProgress, signal }: Job, channels: number) {
  for await (const step of mixdown(pieces, sounds, length, channels)) {
    signal.throwIfAborted();
    yield step;
    onProgress(Math.min(1, (step.at + step.data[0]!.length) / length));
  }
}

async function writeOpus(job: Job, channels: number): Promise<ArrayBuffer[]> {
  const target = new BufferTarget();
  const output = new Output({ format: new WebMOutputFormat(), target });
  const source = new AudioSampleSource({
    codec: 'opus',
    quality: new Quality({ bitrate: OPUS_BITS * channels }),
  });
  output.addAudioTrack(source);
  try {
    await output.start();
    for await (const { at, data } of steps(job, channels)) {
      const size = data[0]!.length;
      const planes = new Float32Array(size * channels);
      data.forEach((channel, index) => planes.set(channel, index * size));
      // What is louder than a file can hold is cut off here as in a WAV file.
      for (let i = 0; i < planes.length; i += 1) planes[i] = limit(planes[i]!);
      const sample = new AudioSample({
        ...{ data: planes, format: 'f32-planar', numberOfChannels: channels },
        ...{ sampleRate: RATE, timestamp: at / RATE },
      });
      await source.add(sample);
      sample.close();
    }
    await output.finalize();
  } catch (error) {
    await output.cancel();
    throw error;
  }
  if (!target.buffer) throw new Error('The browser did not write the file');
  return [target.buffer];
}

function limit(value: number): number {
  return Math.min(1, Math.max(-1, value));
}

async function writeWav(job: Job, channels: number): Promise<ArrayBuffer[]> {
  const parts = [wavHeader(job.length, channels)];
  for await (const { data } of steps(job, channels)) {
    const size = data[0]!.length;
    const view = new DataView(new ArrayBuffer(size * channels * 2));
    for (let i = 0; i < size; i += 1) {
      for (let channel = 0; channel < channels; channel += 1) {
        const value = Math.round(limit(data[channel]![i]!) * 32_767);
        view.setInt16((i * channels + channel) * 2, value, true);
      }
    }
    parts.push(view.buffer);
  }
  return parts;
}

function wavHeader(length: number, channels: number): ArrayBuffer {
  const bytes = length * channels * 2;
  const view = new DataView(new ArrayBuffer(WAV_HEADER));
  const words = (at: number, text: string) => {
    for (let i = 0; i < text.length; i += 1) view.setUint8(at + i, text.charCodeAt(i));
  };
  words(0, 'RIFF');
  view.setUint32(4, 36 + bytes, true);
  words(8, 'WAVEfmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, channels, true);
  view.setUint32(24, RATE, true);
  view.setUint32(28, RATE * channels * 2, true);
  view.setUint16(32, channels * 2, true);
  view.setUint16(34, 16, true);
  words(36, 'data');
  view.setUint32(40, bytes, true);
  return view.buffer;
}
