/**
 * Hands a board to Fire Moss Keeper, an app on this computer that keeps boards
 * online. Nothing here runs before someone asks for it: a website that looks
 * around on people's computers by itself would be rude, and browsers warn.
 */
import { isRecord, text } from '../decode';

export const KEEPER_ADDRESS = 'http://127.0.0.1:8317';
export const RELEASES = 'https://github.com/MrScripty/Fire-Moss/releases';

export type Asked =
  | { state: 'kept' }
  /** The person has to agree in the app. */
  | { state: 'asked'; request: string };

export type Answer = 'asked' | 'refused' | 'kept';

/** `missing` means that no keeper answered, so it may not be installed. */
export class KeeperError extends Error {
  constructor(
    message: string,
    readonly missing = false,
  ) {
    super(message);
  }
}

const ADDRESS_KEY = 'fire-moss:keeper-address';
/** Shows the app that the person agreed before. */
const TOKEN_KEY = 'fire-moss:keeper-token';
const PATIENCE_MS = 30_000;

export function savedAddress(): string {
  return localStorage.getItem(ADDRESS_KEY) ?? KEEPER_ADDRESS;
}

/** Remembers the address once a keeper answered there. */
function saveAddress(address: string): void {
  if (address === KEEPER_ADDRESS) localStorage.removeItem(ADDRESS_KEY);
  else localStorage.setItem(ADDRESS_KEY, address);
}

async function call(address: string, path: string, body?: unknown): Promise<unknown> {
  let response: Response;
  try {
    response = await fetch(`${address}${path}`, {
      // Tells the browser that plain http to this computer is intended.
      ...({ targetAddressSpace: 'loopback' } as RequestInit),
      ...(body !== undefined && {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      }),
      signal: AbortSignal.timeout(PATIENCE_MS),
    });
  } catch {
    throw new KeeperError('Fire Moss Keeper did not answer on this computer.', true);
  }
  let answer: unknown = null;
  try {
    answer = await response.json();
  } catch {
    // Handled like any other answer that makes no sense.
  }
  if (response.ok) return answer;
  const error = isRecord(answer) && isRecord(answer.error) ? answer.error : null;
  if (path === '/keeper' && error?.code === 'not_offered') {
    throw new KeeperError(
      'The Pumas helper is running there, which cannot keep boards online. Stop it and start Fire Moss Keeper, which does both.',
      true,
    );
  }
  if (error?.code === 'origin_not_allowed') {
    throw new KeeperError(
      `Fire Moss Keeper does not know this website. Start it with --allow-origin ${location.origin}`,
    );
  }
  throw new KeeperError(text(error?.message, 500) ?? 'The app gave an answer that made no sense.');
}

/** Hands over a board by its link. */
export async function keepOnline(
  address: string,
  board: { link: string; title: string; relay: string | null },
): Promise<Asked> {
  const hello = await call(address, '/keeper');
  if (!isRecord(hello) || hello.app !== 'fire-moss-keeper') {
    throw new KeeperError('Something else than Fire Moss Keeper answered.', true);
  }
  saveAddress(address);
  const token = localStorage.getItem(TOKEN_KEY);
  const answer = await call(address, '/keeper/boards', { ...board, token });
  const state = isRecord(answer) ? answer.state : null;
  if (state === 'kept') return { state };
  const request = isRecord(answer) ? text(answer.request, 100) : null;
  if (state === 'asked' && request) return { state, request };
  throw new KeeperError('The app gave an answer that made no sense.');
}

/** What the person decided in the app. */
export async function answerTo(address: string, request: string): Promise<Answer> {
  const answer = await call(address, `/keeper/requests/${encodeURIComponent(request)}`);
  if (!isRecord(answer)) throw new KeeperError('The app gave an answer that made no sense.');
  const token = text(answer.token, 200);
  if (token) localStorage.setItem(TOKEN_KEY, token);
  const { state } = answer;
  if (state === 'asked' || state === 'refused' || state === 'kept') return state;
  throw new KeeperError('The app gave an answer that made no sense.');
}
