/** Which lines differ between two texts. */

export interface DiffLine {
  kind: 'same' | 'removed' | 'added';
  text: string;
}

/** How large the table of the comparison may get: about 2000 changed lines on each side. */
const MAX_CELLS = 4_000_000;

/** Null when too much changed for a comparison by line to be quick, or useful. */
export function diffLines(before: string, after: string): DiffLine[] | null {
  const a = lines(before);
  const b = lines(after);
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start += 1;
  let end = 0;
  while (
    end < a.length - start &&
    end < b.length - start &&
    a[a.length - 1 - end] === b[b.length - 1 - end]
  ) {
    end += 1;
  }
  const middle = changed(a.slice(start, a.length - end), b.slice(start, b.length - end));
  if (!middle) return null;
  const same = (text: string): DiffLine => ({ kind: 'same', text });
  return [...a.slice(0, start).map(same), ...middle, ...a.slice(a.length - end).map(same)];
}

function lines(text: string): string[] {
  const all = text.replaceAll('\r\n', '\n').split('\n');
  if (all.at(-1) === '') all.pop();
  return all;
}

/** The longest common subsequence, by the usual table. */
function changed(a: string[], b: string[]): DiffLine[] | null {
  const width = b.length + 1;
  if ((a.length + 1) * width > MAX_CELLS) return null;
  /** How many lines are shared from line i of a and line j of b onwards. */
  const shared = new Uint32Array((a.length + 1) * width);
  for (let i = a.length - 1; i >= 0; i -= 1) {
    for (let j = b.length - 1; j >= 0; j -= 1) {
      shared[i * width + j] =
        a[i] === b[j]
          ? shared[(i + 1) * width + j + 1]! + 1
          : Math.max(shared[(i + 1) * width + j]!, shared[i * width + j + 1]!);
    }
  }
  const out: DiffLine[] = [];
  let [i, j] = [0, 0];
  while (i < a.length || j < b.length) {
    if (i < a.length && j < b.length && a[i] === b[j]) {
      out.push({ kind: 'same', text: a[i]! });
      i += 1;
      j += 1;
    } else if (
      j >= b.length ||
      (i < a.length && shared[(i + 1) * width + j]! >= shared[i * width + j + 1]!)
    ) {
      out.push({ kind: 'removed', text: a[i]! });
      i += 1;
    } else {
      out.push({ kind: 'added', text: b[j]! });
      j += 1;
    }
  }
  return out;
}

/** The text of a small file, or null when it is not one. */
export async function plainText(file: Blob): Promise<string | null> {
  if (file.size > MAX_TEXT) return null;
  try {
    const text = new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer());
    return text.includes('\0') ? null : text;
  } catch {
    return null;
  }
}

export const MAX_TEXT = 200_000;
