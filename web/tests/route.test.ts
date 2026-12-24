import { beforeEach, describe, expect, it, vi } from 'vitest';
import { areaFromText, boardUrl, inviteFromText, inviteFromUrl } from '../src/lib/route';

const INVITE = 'AXm-z_0b';

beforeEach(() => {
  vi.stubGlobal('location', { origin: 'https://moss.example', pathname: '/app/', search: '' });
  return () => vi.unstubAllGlobals();
});

describe('links', () => {
  it('without an area are what they always were', () => {
    expect(boardUrl(INVITE)).toBe(`https://moss.example/app/#board=${INVITE}`);
    expect(inviteFromUrl(`#board=${INVITE}`)).toBe(INVITE);
    expect(areaFromText(`#board=${INVITE}`)).toBeNull();
    expect(inviteFromUrl('')).toBeNull();
    expect(inviteFromUrl('#other=1')).toBeNull();
  });

  it('can lead to an area', () => {
    const link = boardUrl(INVITE, 'a-1&b=c');
    for (const text of [link, ` ${link}\n`, link.slice(link.indexOf('#'))]) {
      expect(inviteFromText(text)).toBe(INVITE);
      expect(areaFromText(text)).toBe('a-1&b=c');
    }
  });

  it('leave alone what a later version may add', () => {
    const link = `#board=${INVITE}&mood=calm&area=x&more`;
    expect(inviteFromUrl(link)).toBe(INVITE);
    expect(areaFromText(link)).toBe('x');
    expect(areaFromText(`#board=${INVITE}&area=${'x'.repeat(65)}`)).toBeNull();
  });

  it('accept just the invite', () => {
    expect(inviteFromText(` ${INVITE} `)).toBe(INVITE);
    expect(areaFromText(INVITE)).toBeNull();
  });
});
