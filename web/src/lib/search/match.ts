/** Finding words in text, and deciding which finds matter most. */

/** Text prepared for searching. Letters keep their place, so a find can be shown in the original. */
export interface Prepared {
  original: string;
  folded: string;
}

/** Scripts in which a letter with a mark on it is still that letter to someone who searches. */
const MARKED = /^[\p{Script=Latin}\p{Script=Greek}\p{Script=Cyrillic}]\p{M}+$/u;
const PLAIN = /^[\x00-\x7f]*$/;

/** Without case and accents, and exactly as long as before. */
export function fold(original: string): string {
  if (PLAIN.test(original)) return original.toLowerCase();
  return Array.from(original, (letter) => {
    const parts = letter.normalize('NFD');
    const lower = (MARKED.test(parts) ? parts[0]! : letter).toLowerCase();
    return lower.length === letter.length ? lower : letter;
  }).join('');
}

export function prepare(original: string): Prepared {
  return { original, folded: fold(original) };
}

/** The words of a query, each of which has to be found. */
export function wordsOf(query: string): string[] {
  return [...new Set(fold(query).split(/\s+/).filter(Boolean))];
}

const LETTER = /[\p{L}\p{N}]/u;
const startsWord = (text: string, at: number) => at === 0 || !LETTER.test(text[at - 1]!);
const endsWord = (text: string, end: number) => end >= text.length || !LETTER.test(text[end]!);

/** How well one word is found: as a whole word, at the start of one, or somewhere inside. */
function scoreOf(text: string, word: string): number {
  let best = 0;
  for (let at = text.indexOf(word); at >= 0 && best < 4; at = text.indexOf(word, at + 1)) {
    const start = startsWord(text, at);
    const whole = start && endsWord(text, at + word.length);
    best = Math.max(best, whole ? 4 : start ? 3 : 1);
  }
  return best;
}

/** From 0 for no match, higher for better ones. */
export function score({ folded }: Prepared, words: readonly string[]): number {
  if (words.length === 0) return 0;
  let total = 0;
  for (const word of words) {
    const found = scoreOf(folded, word);
    if (found === 0) return 0;
    total += found;
  }
  total /= words.length;
  const phrase = words.join(' ');
  // Past the marks for headings and lists.
  const start = folded.search(LETTER);
  if (folded.trim() === phrase) total += 4;
  else if (start >= 0 && folded.startsWith(phrase, start)) total += 1;
  else if (words.length > 1 && folded.includes(phrase)) total += 1;
  // The first line of a note is its title, more or less.
  const firstLine = folded.indexOf('\n');
  const heading = firstLine < 0 ? folded : folded.slice(0, firstLine);
  if (firstLine >= 0 && words.every((word) => heading.includes(word))) total += 1;
  // Among equals, the one with the least besides what was asked for.
  return total + 1 / (1 + folded.length / 40);
}

export interface Piece {
  text: string;
  found: boolean;
}

const BEFORE = 24;
const SHOWN = 110;

/** The part of the text around the first find, split at what was found. */
export function excerpt({ original, folded }: Prepared, words: readonly string[]): Piece[] {
  const finds = words
    .flatMap((word) => {
      const spots: [number, number][] = [];
      let at = folded.indexOf(word);
      while (at >= 0 && spots.length < 20) {
        spots.push([at, at + word.length]);
        at = folded.indexOf(word, at + word.length);
      }
      return spots;
    })
    .sort((a, b) => a[0] - b[0]);
  const first = finds[0]?.[0] ?? 0;
  const lineStart = original.lastIndexOf('\n', Math.max(0, first - 1)) + 1;
  let from = lineStart;
  if (first - lineStart > BEFORE) {
    // Begins with a whole word where there is one.
    const space = original.indexOf(' ', first - BEFORE);
    from = space >= 0 && space < first ? space + 1 : first - BEFORE;
  }
  const to = Math.min(original.length, from + SHOWN);
  const pieces: Piece[] = [];
  const add = (text: string, found: boolean) => {
    const clean = text.replace(/\s+/g, ' ');
    if (clean) pieces.push({ text: clean, found });
  };
  if (from > lineStart) add('…', false);
  let done = from;
  for (const [start, end] of finds) {
    if (start < done || end > to) continue;
    add(original.slice(done, start), false);
    add(original.slice(start, end), true);
    done = end;
  }
  add(original.slice(done, to), false);
  if (to < original.length) add('…', false);
  return pieces;
}
