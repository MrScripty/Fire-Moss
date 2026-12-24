import { describe, expect, test } from 'vitest';
import { repeatsThisPage } from '../src/lib/screen/screens.svelte';

const track = (settings: object) => ({ getSettings: () => settings });
const shared = (displaySurface: string, sound?: object) =>
  ({
    getVideoTracks: () => [track({ displaySurface })],
    getAudioTracks: () => (sound ? [track(sound)] : []),
  }) as unknown as MediaStream;

describe('whether shared sound repeats the voices on this page', () => {
  test('the whole computer does, unless the browser leaves this page out', () => {
    expect(repeatsThisPage(shared('monitor', {}))).toBe(true);
    expect(repeatsThisPage(shared('window', { restrictOwnAudio: false }))).toBe(true);
    expect(repeatsThisPage(shared('monitor', { restrictOwnAudio: true }))).toBe(false);
  });

  test('another tab does not, and neither does a screen without sound', () => {
    expect(repeatsThisPage(shared('browser', {}))).toBe(false);
    expect(repeatsThisPage(shared('monitor'))).toBe(false);
  });
});
