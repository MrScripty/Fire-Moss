/**
 * Talks to Pumas Library on this computer. Everything it answers is checked
 * here before the app uses it.
 *
 * Pumas refuses requests from websites, so the published app reaches it
 * through the helper in `public/pumas-bridge.py`. An app that is itself served
 * from this computer can use Pumas's own address.
 */
import { isRecord } from '../decode';

export const BRIDGE_ADDRESS = 'http://127.0.0.1:8317';

export type Work = 'text' | 'image' | 'speech';

export interface PumasModel {
  id: string;
  /** Null when this version of Pumas does not say. */
  does: Work[] | null;
}

/** What went wrong, for those who should not see the text of the error. */
export type PumasProblem = 'unreachable' | 'outdated' | 'empty' | 'too-long' | 'failed';

export class PumasError extends Error {
  constructor(
    message: string,
    readonly problem: PumasProblem = 'failed',
  ) {
    super(message);
  }
}

const MAX_MODELS = 500;
const MAX_TEXT = 200_000;

/** Only this computer: a remote address would receive the prompts. */
export function checkAddress(value: string): string {
  let url: URL;
  try {
    url = new URL(value.trim() || BRIDGE_ADDRESS);
  } catch {
    throw new PumasError('Enter an address like http://127.0.0.1:8317');
  }
  const local = ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname);
  if (url.protocol !== 'http:' || !local) {
    throw new PumasError(
      'Pumas runs on this computer, so its address starts with http://127.0.0.1',
    );
  }
  return url.origin;
}

/** Labels from current and earlier versions of Pumas. */
const WORK_BY_LABEL = new Map<unknown, Work>([
  ['chat', 'text'],
  ['images', 'image'],
  ['image_generation', 'image'],
  ['speech', 'speech'],
  ['speech_generation', 'speech'],
]);

export function decodeModels(body: unknown): PumasModel[] {
  if (!isRecord(body) || !Array.isArray(body.data)) {
    throw new PumasError('That address answered, but not like Pumas Library does');
  }
  return body.data.slice(0, MAX_MODELS).flatMap((entry: unknown): PumasModel[] => {
    if (!isRecord(entry) || typeof entry.id !== 'string' || !entry.id) return [];
    if (!Array.isArray(entry.capabilities)) return [{ id: entry.id, does: null }];
    const does = entry.capabilities.flatMap((label) => WORK_BY_LABEL.get(label) ?? []);
    // Older versions only label some models, and leave the list empty for the rest.
    const known = entry.capabilities.length > 0;
    return [{ id: entry.id, does: known ? [...new Set(does)] : null }];
  });
}

async function call(address: string, path: string, init: RequestInit): Promise<Response> {
  let response: Response;
  try {
    // Tells the browser that plain http to this computer is intended.
    const options = { ...init, targetAddressSpace: 'loopback' } as RequestInit;
    response = await fetch(`${address}${path}`, options);
  } catch (error) {
    // Only a person stopping the work is not worth explaining.
    const { reason } = init.signal ?? {};
    const timedOut = reason instanceof DOMException && reason.name === 'TimeoutError';
    if (init.signal?.aborted && !timedOut) throw error;
    throw new PumasError(
      'Nothing answered. Check that the helper is running and that the browser may reach apps on this computer.',
      'unreachable',
    );
  }
  if (response.ok) return response;
  throw await failureOf(response);
}

async function failureOf(response: Response): Promise<PumasError> {
  let body: unknown = null;
  try {
    body = JSON.parse(await response.text());
  } catch {
    // Not every refusal comes with a body.
  }
  const error = isRecord(body) && isRecord(body.error) ? body.error : null;
  if (error?.code === 'route_not_found') {
    return new PumasError(
      'This version of Pumas Library cannot do that yet. Update it and try again.',
      'outdated',
    );
  }
  if (typeof error?.message === 'string') {
    return new PumasError(`Pumas: ${error.message.slice(0, 500)}`);
  }
  return new PumasError(
    response.status === 403
      ? 'Pumas refused this website. Use the helper’s address instead of the one Pumas uses itself.'
      : `Pumas answered with error ${response.status}`,
  );
}

function post(address: string, path: string, body: unknown, signal: AbortSignal) {
  return call(address, path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal,
  });
}

async function json(response: Response): Promise<unknown> {
  try {
    return await response.json();
  } catch {
    throw new PumasError('Pumas sent an answer that could not be read');
  }
}

export async function listModels(address: string, signal: AbortSignal): Promise<PumasModel[]> {
  return decodeModels(await json(await call(address, '/v1/models', { signal })));
}

/** Calls `onText` with each piece as it is written. */
export async function writeText(
  address: string,
  request: { model: string; prompt: string; context: string },
  onText: (piece: string) => void,
  signal: AbortSignal,
): Promise<void> {
  const messages = [
    ...(request.context
      ? [{ role: 'system', content: `Use this text from a shared board:\n\n${request.context}` }]
      : []),
    { role: 'user', content: request.prompt },
  ];
  const body = { model: request.model, messages, stream: true };
  const response = await post(address, '/v1/chat/completions', body, signal);
  let length = 0;
  const add = (piece: string) => {
    length += piece.length;
    if (length > MAX_TEXT) {
      throw new PumasError('The answer became too long, so it was cut off', 'too-long');
    }
    if (piece) onText(piece);
  };
  if (!response.headers.get('Content-Type')?.includes('text/event-stream')) {
    add(textOf(await json(response), 'message'));
  } else {
    for await (const event of serverEvents(response)) add(textOf(event, 'delta'));
  }
  if (length === 0) throw new PumasError('The model wrote nothing', 'empty');
}

export function textOf(event: unknown, part: 'message' | 'delta'): string {
  if (!isRecord(event)) return '';
  if (isRecord(event.error)) {
    throw new PumasError(`Pumas: ${String(event.error.message ?? 'the model failed')}`);
  }
  const choice: unknown = Array.isArray(event.choices) ? event.choices[0] : null;
  const content = isRecord(choice) && isRecord(choice[part]) ? choice[part].content : null;
  return typeof content === 'string' ? content : '';
}

async function* serverEvents(response: Response): AsyncGenerator<unknown> {
  if (!response.body) return;
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
  let pending = '';
  try {
    for (;;) {
      const { done, value } = await reader.read();
      const lines = (pending + (value ?? '')).split(/\r?\n/);
      pending = done ? '' : lines.pop()!;
      for (const line of lines) {
        if (!line.startsWith('data:')) continue;
        const data = line.slice(5).trim();
        if (data === '[DONE]') return;
        try {
          yield JSON.parse(data);
        } catch (error) {
          if (!(error instanceof SyntaxError)) throw error;
          throw new PumasError('Pumas sent an answer that could not be read');
        }
      }
      if (done) return;
    }
  } finally {
    await reader.cancel().catch(() => {});
  }
}

export async function makeImage(
  address: string,
  request: { model: string; prompt: string; width: number; height: number },
  signal: AbortSignal,
): Promise<Blob> {
  // Pumas's own route, because its OpenAI one leaves out some of the programs
  // that can run image models.
  const { model, prompt, width, height } = request;
  const operation = {
    contract_version: 1,
    request_id: crypto.randomUUID(),
    model,
    capability: 'image_generation',
    input: { kind: 'text', text: prompt },
    output: 'png_base64',
    options: { kind: 'image_generation', width, height },
  };
  const answer = await json(await post(address, '/v1/model-operations', operation, signal));
  const result = isRecord(answer) && isRecord(answer.result) ? answer.result : null;
  if (typeof result?.png_base64 !== 'string') throw new PumasError('Pumas sent no picture');
  let binary: string;
  try {
    binary = atob(result.png_base64);
  } catch {
    throw new PumasError('Pumas sent a picture that could not be read');
  }
  return new Blob([Uint8Array.from(binary, (char) => char.charCodeAt(0))], { type: 'image/png' });
}

export async function speak(
  address: string,
  request: { model: string; input: string },
  signal: AbortSignal,
): Promise<Blob> {
  const response = await post(address, '/v1/audio/speech', request, signal);
  const data = await response.blob();
  if (!data.type.startsWith('audio/')) throw new PumasError('Pumas sent no sound');
  return data;
}
