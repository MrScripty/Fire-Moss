/** Formatting commands for Markdown in a text editor. */
import { EditorSelection, type ChangeSpec } from '@codemirror/state';
import type { EditorView } from '@codemirror/view';

export type Format = 'bold' | 'italic' | 'code' | 'link' | 'heading' | 'list' | 'tasks';

const MARKS = { bold: '**', italic: '_', code: '`' } as const;
const PREFIXES = { heading: '## ', list: '- ', tasks: '- [ ] ' } as const;
const ANY_PREFIX = /^(?:#{1,6} |[-*+] \[[ xX]\] |[-*+] )/;

export function applyFormat(view: EditorView, format: Format): void {
  if (format === 'link') link(view);
  else if (format in MARKS) wrap(view, MARKS[format as keyof typeof MARKS]);
  else prefix(view, PREFIXES[format as keyof typeof PREFIXES]);
  view.focus();
}

/** Adds marks around the selection, or removes them when they are there. */
function wrap({ state, dispatch }: EditorView, mark: string): void {
  const { length } = mark;
  const change = state.changeByRange(({ from, to }) => {
    const marked =
      state.sliceDoc(from - length, from) === mark && state.sliceDoc(to, to + length) === mark;
    return marked
      ? {
          changes: [
            { from: from - length, to: from },
            { from: to, to: to + length },
          ],
          range: EditorSelection.range(from - length, to - length),
        }
      : {
          changes: [
            { from, insert: mark },
            { from: to, insert: mark },
          ],
          range: EditorSelection.range(from + length, to + length),
        };
  });
  dispatch(state.update(change, { userEvent: 'input' }));
}

function link({ state, dispatch }: EditorView): void {
  const { from, to } = state.selection.main;
  const label = state.sliceDoc(from, to) || 'link';
  const address = 'https://';
  const start = from + label.length + 3;
  dispatch({
    changes: { from, to, insert: `[${label}](${address})` },
    selection: { anchor: start, head: start + address.length },
    userEvent: 'input',
  });
}

/** Starts every selected line with a mark, or takes it away when all have it. */
function prefix({ state, dispatch }: EditorView, mark: string): void {
  const { from, to } = state.selection.main;
  const first = state.doc.lineAt(from).number;
  const last = state.doc.lineAt(to).number;
  const lines = Array.from({ length: last - first + 1 }, (_, i) => state.doc.line(first + i));
  const filled = lines.filter(({ text }) => text.trim() || lines.length === 1);
  const remove = filled.length > 0 && filled.every(({ text }) => text.startsWith(mark));
  const changes: ChangeSpec[] = filled.map((line) => {
    const old = ANY_PREFIX.exec(line.text)?.[0].length ?? 0;
    return { from: line.from, to: line.from + old, insert: remove ? '' : mark };
  });
  const set = state.changes(changes);
  dispatch({ changes: set, selection: state.selection.map(set, 1), userEvent: 'input' });
}
