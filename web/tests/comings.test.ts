import { describe, expect, it } from 'vitest';
import type { GalleryItem, ImageItem, Item } from '../src/lib/board/items';
import { comingsOf, type Change } from '../src/lib/effects/comings';

const picture = (id: string, x = 0) => ({ id, type: 'image', x, y: 0, w: 100, h: 80 }) as ImageItem;
const gallery = (id: string, members: string[], x = 0) =>
  ({
    id,
    type: 'gallery',
    kind: 'image',
    x,
    y: 0,
    w: 240,
    h: 200,
    members: members.map((member) => picture(member)),
  }) as unknown as GalleryItem;

const change = (before: Item | undefined, after: Item | null): Change => ({ before, after });
const names = (changes: Change[]) => {
  const { added, deleted, joining, leaving } = comingsOf(changes);
  return {
    added: added.map(({ id }) => id),
    deleted: deleted.map(({ id }) => id),
    joining: joining.map(({ item }) => item.id),
    leaving: leaving.map(({ item }) => item.id),
  };
};
const NOTHING = { added: [], deleted: [], joining: [], leaving: [] };

describe('what comes and goes', () => {
  it('tells new and deleted items from those that change', () => {
    const changes = [
      change(undefined, picture('new')),
      change(picture('old'), null),
      change(picture('moved'), picture('moved', 50)),
    ];
    expect(names(changes)).toEqual({ ...NOTHING, added: ['new'], deleted: ['old'] });
  });

  it('lets a dropped picture go to the gallery that takes the place of another', () => {
    const changes = [
      change(picture('target'), null),
      change(picture('dropped', 400), null),
      change(undefined, gallery('g', ['target', 'dropped'])),
    ];
    expect(names(changes)).toEqual({ ...NOTHING, joining: ['dropped'] });
    // And back, when that is undone.
    const undone = changes.map(({ before, after }) => change(after ?? undefined, before ?? null));
    expect(names(undone)).toEqual({ ...NOTHING, leaving: ['dropped'] });
  });

  it('lets pictures join, leave and move between galleries that stay', () => {
    const [two, three] = [gallery('g', ['a', 'b'], 300), gallery('g', ['a', 'b', 'c'], 300)];
    expect(names([change(picture('c'), null), change(two, three)])).toMatchObject({
      ...NOTHING,
      joining: ['c'],
    });
    expect(names([change(undefined, picture('c')), change(three, two)])).toEqual({
      ...NOTHING,
      leaving: ['c'],
    });
    // One gallery dropped on another goes into it as a whole.
    const both = [
      change(gallery('h', ['c', 'd']), null),
      change(two, gallery('g', ['a', 'b', 'c', 'd'])),
    ];
    expect(names(both)).toEqual(NOTHING);
  });

  it('deletes a gallery with what is in it, and brings it back', () => {
    const whole = gallery('g', ['a', 'b']);
    expect(names([change(whole, null), change(undefined, null)])).toEqual({
      ...NOTHING,
      deleted: ['g'],
    });
    expect(names([change(undefined, whole)])).toEqual({ ...NOTHING, added: ['g'] });
  });
});
