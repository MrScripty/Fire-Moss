/** What Pumas can be asked to make, for oneself or for someone else on the board. */
import { makeImage, speak, writeText, type Work } from './api';

export const WORKS = ['text', 'image', 'speech'] as const satisfies readonly Work[];

/** The sizes that image models are made for. */
export const SIZES = {
  square: { name: 'Square', width: 1024, height: 1024 },
  landscape: { name: 'Landscape', width: 1216, height: 832 },
  portrait: { name: 'Portrait', width: 832, height: 1216 },
  small: { name: 'Small square', width: 512, height: 512 },
} as const;
export type SizeName = keyof typeof SIZES;
export const SIZE_NAMES = Object.keys(SIZES) as SizeName[];

export const MAX_PROMPT = 4_000;
/** How much text from the board can go along. */
export const MAX_CONTEXT = 20_000;

export type Order =
  | { work: 'text'; prompt: string; context: string }
  | { work: 'image'; prompt: string; size: SizeName }
  | { work: 'speech'; prompt: string };

/** Has Pumas do it. Text arrives through `onText`, anything else is the result. */
export async function carryOut(
  address: string,
  model: string,
  order: Order,
  onText: (piece: string) => void,
  signal: AbortSignal,
): Promise<Blob | null> {
  const { prompt } = order;
  switch (order.work) {
    case 'text':
      await writeText(address, { model, prompt, context: order.context }, onText, signal);
      return null;
    case 'image': {
      const { width, height } = SIZES[order.size];
      return makeImage(address, { model, prompt, width, height }, signal);
    }
    case 'speech':
      return speak(address, { model, input: prompt }, signal);
  }
}
