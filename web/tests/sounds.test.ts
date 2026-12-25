import { beforeEach, describe, expect, it, vi } from 'vitest';
import { OCCASIONS } from '../src/lib/effects/occasion';

const FILES = import.meta.glob<string>('../src/lib/effects/sounds/*.mp3', {
  query: '?inline',
  import: 'default',
  eager: true,
});
const wanted = vi.hoisted(() => ({ sounds: true }));
vi.mock('../src/lib/effects/effects.svelte', () => ({ effects: wanted }));

/** Names of the sounds that were started. */
let heard: string[] = [];
let failure: Error | null = null;
let stored: Record<string, string> = {};

/** Everything here remembers what it did, so each test gets its own. */
async function fresh() {
  vi.resetModules();
  return import('../src/lib/effects/sounds');
}

beforeEach(() => {
  vi.useFakeTimers({ now: new Date('2026-12-25T10:00:00') });
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  [heard, failure, stored, wanted.sounds] = [[], null, {}, true];
  vi.stubGlobal(
    'Audio',
    class {
      currentTime = 0;
      constructor(readonly src: string) {}
      play() {
        if (failure) return Promise.reject(failure);
        heard.push(/([\w-]+)\.mp3/.exec(this.src)![1]!);
        return Promise.resolve();
      }
    },
  );
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => stored[key] ?? null,
    setItem: (key: string, value: string) => (stored[key] = value),
  });
});

describe('the files', () => {
  it('are there for every cue and occasion, and small', () => {
    const names = Object.keys(FILES).map((path) => path.split('/').at(-1));
    const dressed = OCCASIONS.flatMap((occasion) =>
      ['add', 'remove', 'greeting'].map((what) => `${occasion}-${what}.mp3`),
    );
    expect(names.sort()).toEqual(['add.mp3', 'remove.mp3', ...dressed].sort());
    // They are written in base64 here, which takes a third more.
    const sizes = Object.values(FILES).map((file) => (file.length * 3) / 4);
    expect(Math.max(...sizes)).toBeLessThan(20 * 1024);
    expect(sizes.reduce((sum, size) => sum + size, 0)).toBeLessThan(100 * 1024);
  });
});

describe('cues', () => {
  it('sound like the occasion, and once for many things together', async () => {
    const { playCue } = await fresh();
    for (let file = 0; file < 20; file += 1) {
      playCue('add', null);
      vi.advanceTimersByTime(300);
    }
    vi.advanceTimersByTime(1000);
    playCue('remove', 'halloween');
    expect(heard).toEqual(['add', 'halloween-remove']);
  });

  it('are silent for who does not want them, and when they cannot be played', async () => {
    const { playCue } = await fresh();
    wanted.sounds = false;
    playCue('add', null);
    wanted.sounds = true;
    failure = new Error('No such file');
    expect(() => playCue('add', null)).not.toThrow();
    expect(heard).toEqual([]);
  });
});

describe('greetings', () => {
  it('are heard once a day in each browser', async () => {
    await (await fresh()).greet('christmas');
    const later = await fresh();
    await later.greet('christmas');
    expect(heard).toEqual(['christmas-greeting']);
    vi.setSystemTime(new Date('2026-12-26T10:00:00'));
    await later.greet('christmas');
    expect(heard).toHaveLength(2);
  });

  it('wait for a click that lets the page be heard', async () => {
    const { greet } = await fresh();
    failure = new DOMException('Not yet', 'NotAllowedError');
    await greet('halloween');
    failure = null;
    await greet('halloween');
    await greet('halloween');
    expect(heard).toEqual(['halloween-greeting']);
  });
});
