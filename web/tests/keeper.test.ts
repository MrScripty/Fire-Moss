import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { KeeperError, answerTo, keepOnline } from '../src/lib/keeper/api';
import { contactName, decodeKeeper, keptBy, keptState } from '../src/lib/keeper/presence';

describe('presence of a keeper', () => {
  it('is read from what it says about itself', () => {
    const keeper = { name: 'attic', missing: 2, nowhere: 1, full: false };
    expect(decodeKeeper({ keeper })).toEqual(keeper);
    expect(decodeKeeper({ keeper: { ...keeper, nowhere: 'x' } })?.nowhere).toBe(0);
    for (const state of [
      null,
      { user: { name: 'Ana' } },
      { keeper: 'attic' },
      { keeper: { name: '', missing: 0 } },
      { keeper: { name: 'x'.repeat(41), missing: 0 } },
      { keeper: { name: 'attic', missing: -1 } },
      { keeper: { name: 'attic' } },
    ]) {
      expect(decodeKeeper(state)).toBeNull();
    }
  });

  it('is described in words', () => {
    const [attic, office] = [
      { name: 'attic', missing: 0, nowhere: 0, full: false },
      { name: 'office', missing: 3, nowhere: 0, full: false },
    ];
    expect(contactName(attic)).toBe('attic (keeper)');
    // Longer names would not be read back from storage.
    expect(contactName({ ...attic, name: 'x'.repeat(40) })).toHaveLength(40);
    expect(keptBy([office, attic, attic])).toBe('attic and office');
    expect(keptState([office, attic])).toContain('at any time');
    expect(keptState([attic])).not.toContain('missing');
    expect(keptState([{ ...attic, nowhere: 2 }])).toContain('2 files are missing');
    expect(keptState([office])).toContain('still copying 3 files');
    expect(keptState([{ ...office, missing: 1, full: true }])).toContain('no room for one file');
  });
});

describe('handing over a board', () => {
  const board = { link: 'https://example.org/#board=x', title: 'Moss', relay: null };
  const saved = new Map<string, string>();
  const answers: [status: number, body: unknown][] = [];
  const sent: { url: string; body: unknown }[] = [];

  beforeEach(() => {
    saved.clear();
    answers.length = 0;
    sent.length = 0;
    vi.stubGlobal('location', { origin: 'https://example.org' });
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => saved.get(key) ?? null,
      setItem: (key: string, value: string) => saved.set(key, value),
      removeItem: (key: string) => saved.delete(key),
    });
    vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
      sent.push({ url, body: init.body ? JSON.parse(String(init.body)) : null });
      const answer = answers.shift();
      if (!answer) throw new TypeError('Failed to fetch');
      return new Response(JSON.stringify(answer[1]), { status: answer[0] });
    });
  });
  afterEach(() => vi.unstubAllGlobals());

  const at = 'http://127.0.0.1:8317';
  const hello: [number, unknown] = [200, { app: 'fire-moss-keeper' }];

  it('waits until the person agrees, and remembers that they did', async () => {
    answers.push(hello, [202, { state: 'asked', request: 'ticket' }]);
    expect(await keepOnline(at, board)).toEqual({ state: 'asked', request: 'ticket' });
    answers.push([200, { state: 'asked' }], [200, { state: 'kept', token: 'secret' }]);
    expect(await answerTo(at, 'ticket')).toBe('asked');
    expect(await answerTo(at, 'ticket')).toBe('kept');
    answers.push(hello, [200, { state: 'kept' }]);
    expect(await keepOnline(at, board)).toEqual({ state: 'kept' });
    expect(sent.at(-1)!.body).toEqual({ ...board, token: 'secret' });
  });

  it('never sends the link to something that is not a keeper', async () => {
    await expect(keepOnline(at, board)).rejects.toMatchObject({ missing: true });
    answers.push([200, { app: 'other' }]);
    await expect(keepOnline(at, board)).rejects.toMatchObject({ missing: true });
    answers.push([404, { error: { code: 'not_offered', message: 'No' } }]);
    await expect(keepOnline(at, board)).rejects.toThrow('Pumas helper is running there');
    expect(sent.every(({ body }) => body === null)).toBe(true);
  });

  it('explains refusals and answers that make no sense', async () => {
    answers.push([403, { error: { code: 'origin_not_allowed' } }]);
    await expect(keepOnline(at, board)).rejects.toThrow('--allow-origin https://example.org');
    answers.push(hello, [409, { error: { code: 'too_many', message: 'Too many boards' } }]);
    await expect(keepOnline(at, board)).rejects.toThrow('Too many boards');
    answers.push(hello, [200, { state: 7 }]);
    await expect(keepOnline(at, board)).rejects.toBeInstanceOf(KeeperError);
  });
});
