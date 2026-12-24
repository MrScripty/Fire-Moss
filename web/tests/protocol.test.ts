import { describe, expect, it } from 'vitest';
import {
  MAX_STROKE_CHUNK,
  decodeMessage,
  decodeVoice,
  encodeMessage,
  encodeVoice,
  type Message,
} from '../src/lib/net/protocol';

const bytes = (...values: number[]) => new Uint8Array(values);

function control(value: unknown): Uint8Array {
  return bytes(3, ...new TextEncoder().encode(JSON.stringify(value)));
}

describe('messages', () => {
  const messages: Message[] = [
    { kind: 'sync-state', data: bytes(1, 2, 3) },
    { kind: 'sync-update', data: bytes() },
    { kind: 'presence', data: bytes(9) },
    {
      kind: 'control',
      control: { t: 'stroke', id: 'a', color: '#112233', size: 4, points: [1, 2, 50] },
    },
    { kind: 'control', control: { t: 'stroke-end', id: 'a' } },
    { kind: 'control', control: { t: 'asset-wanted', hash: 'ab'.repeat(32) } },
    {
      kind: 'control',
      control: { t: 'rtc', signal: { kind: 'description', type: 'offer', sdp: 'v=0' } },
    },
  ];
  it.each(messages)('round trips $kind', (message) => {
    expect(decodeMessage(encodeMessage(message))).toEqual(message);
  });

  it('ignores kinds it does not know', () => {
    expect(decodeMessage(bytes(200, 1))).toBeNull();
    expect(decodeMessage(bytes())).toBeNull();
    expect(decodeMessage(control({ t: 'later' }))).toBeNull();
  });

  it('rejects damaged or hostile control messages', () => {
    const stroke = { t: 'stroke', id: 'a', color: '#112233', size: 4, points: [1, 2, 50] };
    expect(decodeMessage(control(stroke))).not.toBeNull();
    for (const bad of [
      { color: 'red;background:url(x)' },
      { points: [1, 2] },
      { points: [1, 2, null] },
      { points: ['1', 2, 3] },
      { points: Array(MAX_STROKE_CHUNK + 3).fill(1) },
      { size: -1 },
      { id: 7 },
    ]) {
      expect(decodeMessage(control({ ...stroke, ...bad }))).toBeNull();
    }
    expect(decodeMessage(bytes(3, 0xff, 0xfe))).toBeNull();
    expect(decodeMessage(control({ t: 'asset-wanted', hash: '../x' }))).toBeNull();
    expect(
      decodeMessage(control({ t: 'rtc', signal: { kind: 'description', type: 'rollback' } })),
    ).toBeNull();
  });
});

describe('voice packets', () => {
  it('round trip, including the largest sequence number', () => {
    const packet = bytes(5, 6);
    expect(decodeVoice(encodeVoice(0xffffffff, packet))).toEqual({ sequence: 0xffffffff, packet });
  });
  it('need a payload', () => {
    expect(decodeVoice(bytes(1, 0, 0, 0))).toBeNull();
  });
});
