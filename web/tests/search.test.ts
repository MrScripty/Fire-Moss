import { describe, expect, it, vi } from 'vitest';
import { between } from '../src/lib/canvas/flight';
import { excerpt, fold, prepare, score, wordsOf } from '../src/lib/search/match';
import { Search, type Entry } from '../src/lib/search/search';

const entry = (text: string, rest: Partial<Entry> = {}): Entry => ({
  key: text,
  kind: 'Note',
  icon: 'note',
  text,
  at: () => null,
  open: () => {},
  ...rest,
});

function searching(...entries: Entry[]) {
  const search = new Search();
  search.register({ entries: () => entries });
  return (query: string) => search.find(query).shown.map((result) => result.entry.text);
}

describe('matching', () => {
  it('ignores case and accents, but not what makes a different letter', () => {
    expect(fold('Crème BRÛLÉE')).toBe('creme brulee');
    expect(fold('Ёлка Άλφα')).toBe('елка αλφα');
    // Syllables and voiced letters are not accents, and nothing may change length.
    for (const text of ['한국', 'がぎ', 'İstanbul ẞ', '👩‍🚀 moss']) {
      expect(fold(text)).toHaveLength(text.length);
    }
    expect(fold('한')).not.toBe(fold('하'));
    expect(fold('が')).not.toBe(fold('か'));
  });

  it('needs every word, in any order', () => {
    const text = prepare('Moss grows on the north side');
    expect(score(text, wordsOf('north moss'))).toBeGreaterThan(0);
    expect(score(text, wordsOf('north fire'))).toBe(0);
    expect(score(text, wordsOf('  '))).toBe(0);
  });

  it('shows the text around the first find, as it was written', () => {
    const long = `${'word '.repeat(60)}then Crème appears\nand more`;
    const pieces = excerpt(prepare(long), wordsOf('creme'));
    const text = pieces.map((piece) => piece.text).join('');
    expect(pieces.filter(({ found }) => found)).toEqual([{ text: 'Crème', found: true }]);
    expect(text.startsWith('…')).toBe(true);
    expect(text).toContain('then Crème appears');
    expect(text.length).toBeLessThan(120);
    const plain = excerpt(prepare('a b'), wordsOf('b'));
    expect(plain).toEqual([
      { text: 'a ', found: false },
      { text: 'b', found: true },
    ]);
  });
});

describe('search', () => {
  it('puts the best matches first', () => {
    const find = searching(
      entry('Aroundtheclock care'),
      entry('The clock on the wall is late, and so on for a while longer than others'),
      entry('Clockwork drawings'),
      entry('# Clock\nParts for it'),
      entry('Clock'),
    );
    expect(find('clock')).toEqual([
      'Clock',
      '# Clock\nParts for it',
      'Clockwork drawings',
      'The clock on the wall is late, and so on for a while longer than others',
      'Aroundtheclock care',
    ]);
  });

  it('prefers names over content that matches equally well', () => {
    const find = searching(
      entry('Wiring plan', { key: 'note' }),
      entry('Wiring diagram', { key: 'area', weight: 1.6 }),
    );
    expect(find('wiring')).toEqual(['Wiring diagram', 'Wiring plan']);
  });

  it('lists what wants to be listed before anything is typed', () => {
    const find = searching(
      entry('Second', { listed: true }),
      entry('note'),
      entry('First', { listed: true }),
    );
    expect(find('')).toEqual(['Second', 'First']);
  });

  it('says how many there are when it does not show them all', () => {
    const search = new Search();
    const entries = Array.from({ length: 100 }, (_, i) => entry(`moss ${i}`));
    search.register({ entries: () => entries });
    const { shown, total } = search.find('moss');
    expect(total).toBe(100);
    expect(shown.length).toBeLessThan(100);
  });

  it('asks each source until it is taken away', () => {
    const search = new Search();
    const entries = vi.fn(() => [entry('comment about moss')]);
    const remove = search.register({ entries });
    search.register({ entries: () => [entry('moss note')] });
    expect(search.find('moss').total).toBe(2);
    remove();
    expect(search.find('moss').total).toBe(1);
    expect(entries).toHaveBeenCalledTimes(1);
  });

  it('answers a key press within a frame or two on a board of 2000 long notes', () => {
    const words = 'lichen stone relay panel sketch moss timber wire light crème'.split(' ');
    const entries = Array.from({ length: 2000 }, (_, i) =>
      entry(Array.from({ length: 90 }, (_, j) => words[(i * 7 + j * j) % words.length]).join(' '), {
        key: String(i),
      }),
    );
    const search = new Search();
    search.register({ entries: () => entries });
    search.find('warm up');
    const times = ['m', 'mo', 'mos', 'moss', 'moss li'].map((query) => {
      const start = performance.now();
      expect(search.find(query).total).toBeGreaterThan(500);
      return performance.now() - start;
    });
    // About 5 ms here. The room is for slow machines that run other tests too.
    expect(times.sort((a, b) => a - b)[2]).toBeLessThan(50);
  });
});

describe('flying to a result', () => {
  it('begins and ends where it should, and keeps the shared point in place', () => {
    const from = { x: 0, y: 0, zoom: 1 };
    // Zooming in on the board point (100, 50), seen at the same pixel all the way.
    const to = { x: 75, y: 37.5, zoom: 4 };
    expect(between(from, to, 0)).toEqual(from);
    const end = between(from, to, 1);
    expect(end.x).toBeCloseTo(to.x);
    expect(end.zoom).toBeCloseTo(to.zoom);
    const half = between(from, to, 0.5);
    expect((100 - half.x) * half.zoom).toBeCloseTo(100);
    expect((50 - half.y) * half.zoom).toBeCloseTo(50);
    expect(between(from, { x: 10, y: 0, zoom: 1 }, 0.5)).toEqual({ x: 5, y: 0, zoom: 1 });
  });
});
