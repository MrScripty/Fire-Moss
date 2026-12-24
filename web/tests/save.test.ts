import { describe, expect, it } from 'vitest';
import { titleOf, uniqueNames } from '../src/lib/save';

describe('saving', () => {
  it('gives files in a zip different names', () => {
    expect(uniqueNames(['a.png', 'A.png', 'a.png', '../../b', 'c\\d.txt', '', '.env'])).toEqual([
      'a.png',
      'A (2).png',
      'a (3).png',
      'b',
      'd.txt',
      'file',
      '.env',
    ]);
  });

  it('names notes after their first words', () => {
    expect(titleOf('\n---\n## Plan: *June*\nmore')).toBe('Plan June');
    expect(titleOf('!?')).toBe('note');
  });
});
