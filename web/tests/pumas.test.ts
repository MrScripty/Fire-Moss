import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  checkAddress,
  decodeModels,
  listModels,
  makeImage,
  speak,
  writeText,
} from '../src/lib/pumas/api';

const AT = 'http://127.0.0.1:8317';
const { signal } = new AbortController();
const answer = (body: BodyInit, type = 'application/json', status = 200) =>
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => new Response(body, { status, headers: { 'Content-Type': type } })),
  );
afterEach(() => vi.unstubAllGlobals());

describe('pumas', () => {
  it('only talks to this computer', () => {
    expect(checkAddress('')).toBe(AT);
    expect(checkAddress(' http://localhost:5000/v1/ ')).toBe('http://localhost:5000');
    for (const address of [
      'https://127.0.0.1:1',
      'http://example.org',
      'http://127.0.0.1.example.org',
      'file:///etc',
      'nonsense',
    ]) {
      expect(() => checkAddress(address)).toThrow();
    }
  });

  it('understands the labels of old and new versions', () => {
    const models = decodeModels({
      data: [
        { id: 'a' },
        { id: 'b', capabilities: [] },
        { id: 'c', capabilities: ['image_generation', 'images'] },
        { id: 'd', capabilities: ['chat', 'vision', 'toString'] },
        { id: 7 },
        null,
      ],
    });
    expect(models).toEqual([
      { id: 'a', does: null },
      { id: 'b', does: null },
      { id: 'c', does: ['image'] },
      { id: 'd', does: ['text'] },
    ]);
    expect(() => decodeModels({ hello: 1 })).toThrow(/not like Pumas/);
  });

  it('reads text as it is written, wherever the pieces are cut', async () => {
    const lines = ['Mo', 'ss', ' grows é'].map(
      (content) => `data: ${JSON.stringify({ choices: [{ delta: { content } }] })}\n\n`,
    );
    const bytes = new TextEncoder().encode(`${lines.join('')}data: [DONE]\n\n`);
    const stream = new ReadableStream<Uint8Array<ArrayBuffer>>({
      start(controller) {
        for (let i = 0; i < bytes.length; i += 7) controller.enqueue(bytes.slice(i, i + 7));
        controller.close();
      },
    });
    answer(stream, 'text/event-stream; charset=utf-8');
    const pieces: string[] = [];
    await writeText(AT, { model: 'm', prompt: 'p', context: '' }, (p) => pieces.push(p), signal);
    expect(pieces).toEqual(['Mo', 'ss', ' grows é']);
  });

  it('reports a failure in the middle of the text', async () => {
    answer('data: {"error":{"message":"out of memory"}}\n\n', 'text/event-stream');
    const request = { model: 'm', prompt: 'p', context: '' };
    await expect(writeText(AT, request, () => {}, signal)).rejects.toThrow('out of memory');
  });

  it('turns answers into files', async () => {
    answer(JSON.stringify({ result: { kind: 'image', png_base64: btoa('png!'), seed: 1 } }));
    const request = { model: 'm', prompt: 'p', width: 8, height: 8 };
    const image = await makeImage(AT, request, signal);
    expect([image.type, await image.text()]).toEqual(['image/png', 'png!']);
    answer(JSON.stringify({ result: { png_base64: '***' } }));
    await expect(makeImage(AT, request, signal)).rejects.toThrow('could not be read');
    answer('RIFF', 'audio/wav');
    expect((await speak(AT, { model: 'm', input: 'hi' }, signal)).size).toBe(4);
  });

  it('explains refusals', async () => {
    answer('{"error":{"code":"route_not_found","message":"x"}}', 'application/json', 404);
    await expect(speak(AT, { model: 'm', input: 'hi' }, signal)).rejects.toThrow('Update it');
    answer('Forbidden', 'text/plain', 403);
    await expect(listModels(AT, signal)).rejects.toThrow('refused this website');
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('Failed to fetch')));
    await expect(listModels(AT, signal)).rejects.toThrow('Nothing answered');

    // What happens while the browser's permission question stays unanswered.
    const waiting = (_: string, { signal }: RequestInit) =>
      new Promise((_, reject) =>
        signal!.addEventListener('abort', () => reject(signal!.reason as Error)),
      );
    vi.stubGlobal('fetch', vi.fn(waiting));
    await expect(listModels(AT, AbortSignal.timeout(5))).rejects.toThrow('Nothing answered');
    const stopped = new AbortController();
    const stopping = listModels(AT, stopped.signal);
    stopped.abort();
    await expect(stopping).rejects.toThrow('aborted');
  });
});
