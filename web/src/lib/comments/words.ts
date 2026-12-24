/** How comments are talked about in the interface. */
import type { Item } from '../board/items';
import { parseRef } from '../sheet/grid';
import type { Anchor, Thread } from './thread';

/** A few words for an item, also kept with a comment for when the item is gone. */
export function nameOf(item: Item): string {
  switch (item.type) {
    case 'note':
      return item.view === 'sheet' ? 'a spreadsheet' : quoted(item.text, 'an empty note');
    case 'shape':
      return quoted(item.text, `${/^[aeo]/.test(item.shape) ? 'an' : 'a'} ${item.shape}`);
    case 'stroke':
      return 'a drawing';
    case 'gallery':
      return 'a gallery';
    case 'screen':
      return 'a shared screen';
    case 'area':
      return quoted(item.title, 'an untitled area');
    default:
      return item.name.slice(-120);
  }
}

function quoted(text: string, otherwise: string): string {
  const line = text
    .split('\n')
    .map((words) => words.replace(/^[#>\s*+-]+/, '').trim())
    .find(Boolean);
  if (!line) return otherwise;
  return `“${line.length > 48 ? `${line.slice(0, 47)}…` : line}”`;
}

/** Where a comment is, to tell it from others in a list. */
export function placeName(anchor: Anchor, item: Item | null, about: string): string {
  const name = item ? nameOf(item) : about;
  switch (anchor.kind) {
    case 'board':
      return 'The board';
    case 'time':
      return `${moment(anchor.time)} in ${name || 'a clip'}`;
    case 'cell':
      return `Cell ${anchor.cell}`;
    default:
      return capital(name || 'something');
  }
}

/** With tenths, since two moments in a clip are often less than a second apart. */
export function moment(seconds: number): string {
  const tenths = Math.round(seconds * 10);
  const rest = (tenths % 600) / 10;
  return `${Math.floor(tenths / 600)}:${rest.toFixed(1).padStart(4, '0')}`;
}

function capital(text: string): string {
  // The names of files stay as they are.
  return /^(a|an) /.test(text) ? text[0]!.toUpperCase() + text.slice(1) : text;
}

/** What someone should know before they read a comment in its place, if anything. */
export function caveat({ anchor, about }: Thread, item: Item | null): string | null {
  if (anchor.kind === 'board') return null;
  if (!item) {
    return `This was about ${about || 'something'}, which is no longer on the board.`;
  }
  if ('asset' in item && anchor.asset && item.asset !== anchor.asset) {
    return 'This is about an earlier version of the file.';
  }
  if (anchor.kind === 'cell' && item.type === 'note') {
    if (item.view !== 'sheet') return 'The spreadsheet has been turned into text since.';
    const cell = parseRef(anchor.cell);
    if (cell && (cell.row >= item.rows || cell.column >= item.columns)) {
      return 'This cell has been removed from the spreadsheet.';
    }
  }
  return null;
}

const MINUTE = 60_000;
const dates = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' });
export const fullDates = new Intl.DateTimeFormat(undefined, {
  dateStyle: 'medium',
  timeStyle: 'short',
});

/** Clocks differ between computers, so the future counts as now. */
export function ago(at: number, now: number): string {
  const minutes = Math.floor((now - at) / MINUTE);
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${minutes} min ago`;
  if (minutes < 24 * 60) return `${Math.floor(minutes / 60)} h ago`;
  return dates.format(at);
}
