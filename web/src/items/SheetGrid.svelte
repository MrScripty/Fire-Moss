<script lang="ts">
  import { untrack } from 'svelte';
  import type { NoteItem } from '../lib/board/items';
  import { getSurroundings } from '../lib/context';
  import { ownScroll } from '../lib/scroll';
  import { CellError, moveFormula, Sheet, show } from '../lib/sheet/formula';
  import {
    columnName,
    MAX_CELL_TEXT,
    MAX_COLUMNS,
    MAX_ROWS,
    parseRef,
    refOf,
    type Cell,
    type Cells,
  } from '../lib/sheet/grid';

  /**
   * One text field follows the chosen cell and keeps the focus, so typing,
   * input methods, copying and pasting all work as in any other field.
   */
  const { item, active }: { item: NoteItem; active: boolean } = $props();
  const workspace = getSurroundings();
  const { board, comments, people } = workspace;

  const HEAD = 34;
  const ROW = 24;
  const MIN_COLUMN = 72;
  const EDIT_LINE = 32;
  /** Carries formulas between cells; other programs get the results. */
  const CELLS_TYPE = 'application/x-fire-moss-cells';

  let body: HTMLElement;
  let field: HTMLInputElement | undefined = $state();
  let cursor = $state.raw<Cell>({ row: 0, column: 0 });
  /** The other corner of the selected range. */
  let anchor = $state.raw<Cell>({ row: 0, column: 0 });
  /** What is being typed; null when only looking around. */
  let draft = $state<string | null>(null);
  /** The reference being pointed out for a formula, as a part of `draft`. */
  let pointing: { start: number; end: number; from: Cell } | null = null;
  let selecting = false;

  const sheet = $derived(new Sheet(item.cells));
  const rows = $derived([...Array(item.rows).keys()]);
  const columns = $derived([...Array(item.columns).keys()]);
  const columnWidth = $derived(Math.max(MIN_COLUMN, (item.w - HEAD) / item.columns));
  const ref = $derived(refOf(cursor));
  const raw = $derived(item.cells[ref] ?? '');
  const range = $derived({
    top: Math.min(cursor.row, anchor.row),
    bottom: Math.max(cursor.row, anchor.row),
    left: Math.min(cursor.column, anchor.column),
    right: Math.max(cursor.column, anchor.column),
  });
  const guests = $derived(
    new Map(
      [...people.others.values()]
        .filter(({ editing, cell }) => editing === item.id && cell !== null)
        .map(({ cell, user }) => [cell!, user]),
    ),
  );

  $effect(() => {
    if (!active) return;
    people.set('cell', ref);
  });
  $effect(() => {
    if (!active || !field) return;
    field.focus({ preventScroll: true });
    // Finishes the cell when the sheet is left by clicking elsewhere.
    return () => commit();
  });
  // Others can make the sheet smaller while we are in it.
  $effect(() => {
    const last = { row: item.rows - 1, column: item.columns - 1 };
    if (cursor.row > last.row || cursor.column > last.column) moveTo(cursor);
  });

  // Comments on cells follow the cells.
  let scrolled = $state.raw({ x: 0, y: 0 });
  $effect(() =>
    comments.describe(item.id, {
      scroll: scrolled,
      cells: { head: HEAD, row: ROW, column: columnWidth, top: active ? EDIT_LINE : 0 },
    }),
  );
  $effect(() => {
    const commented = parseRef(comments.cellFor(item.id) ?? '');
    if (commented) untrack(() => reveal(commented));
  });

  /** Where a search led. The cursor waits there for someone to start typing. */
  const found = $derived(
    workspace.foundCell?.item === item.id ? parseRef(workspace.foundCell.ref) : null,
  );
  $effect(() => {
    if (!found) return;
    untrack(() => {
      commit();
      moveTo(found);
    });
  });

  function moveTo({ row, column }: Cell, extend = false) {
    cursor = {
      row: Math.min(item.rows - 1, Math.max(0, row)),
      column: Math.min(item.columns - 1, Math.max(0, column)),
    };
    if (!extend) anchor = cursor;
    reveal(cursor);
  }

  function reveal({ row, column }: Cell) {
    const [top, left] = [ROW + row * ROW, HEAD + column * columnWidth];
    body.scrollTop = Math.min(top - ROW, Math.max(body.scrollTop, top + ROW - body.clientHeight));
    body.scrollLeft = Math.min(
      left - HEAD,
      Math.max(body.scrollLeft, left + columnWidth - body.clientWidth),
    );
  }

  function write(cells: Cells) {
    board.checkpoint();
    board.setCells(item.id, cells);
    board.checkpoint();
  }

  function commit() {
    if (draft !== null && draft !== raw) write({ [ref]: draft });
    draft = null;
    pointing = null;
  }

  function* selected(): Generator<Cell> {
    for (let row = range.top; row <= range.bottom; row += 1) {
      for (let column = range.left; column <= range.right; column += 1) yield { row, column };
    }
  }

  function clear() {
    write(Object.fromEntries([...selected()].map((cell) => [refOf(cell), ''])));
  }

  function onkeydown(event: KeyboardEvent) {
    if (event.isComposing) return;
    const { key, shiftKey } = event;
    const command = event.ctrlKey || event.metaKey;
    const steps: Record<string, [number, number]> = {
      ArrowUp: [-1, 0],
      ArrowDown: [1, 0],
      ArrowLeft: [0, -1],
      ArrowRight: [0, 1],
    };
    const step = steps[key];
    if (key === 'Enter' || key === 'Tab') {
      if (key === 'Enter' && draft === null && !shiftKey) draft = raw;
      else {
        commit();
        const by = shiftKey ? -1 : 1;
        const [row, column] = key === 'Enter' ? [by, 0] : [0, by];
        moveTo({ row: cursor.row + row, column: cursor.column + column });
      }
    } else if (draft !== null) {
      if (key !== 'Escape') return;
      // Leaves the cell as it was, but stays in the sheet.
      draft = null;
      pointing = null;
      event.stopPropagation();
    } else if (step && !command) {
      moveTo({ row: cursor.row + step[0], column: cursor.column + step[1] }, shiftKey);
    } else if (key === 'Home' || key === 'End') {
      const column = key === 'Home' ? 0 : item.columns - 1;
      const row = command ? (key === 'Home' ? 0 : item.rows - 1) : cursor.row;
      moveTo({ row, column }, shiftKey);
    } else if (key === 'F2') {
      draft = raw;
    } else if (key === 'Delete' || key === 'Backspace') {
      clear();
    } else if (command && key.toLowerCase() === 'z') {
      if (shiftKey) board.undo.redo();
      else board.undo.undo();
    } else if (command && key.toLowerCase() === 'y') {
      board.undo.redo();
    } else if (command && key.toLowerCase() === 'a') {
      anchor = { row: 0, column: 0 };
      cursor = { row: item.rows - 1, column: item.columns - 1 };
    } else {
      return;
    }
    event.preventDefault();
  }

  // Pointing at cells

  function cellAt(event: PointerEvent): Cell | null {
    const under = document.elementFromPoint(event.clientX, event.clientY);
    const found = under?.closest<HTMLElement>('[data-ref]');
    return found && body.contains(found) ? parseRef(found.dataset.ref!) : null;
  }

  function onpointerdown(event: PointerEvent) {
    if (!active || event.button !== 0 || event.target === field) return;
    const cell = cellAt(event);
    if (!cell) return;
    // Keeps the focus in the field.
    event.preventDefault();
    const caret = field?.selectionStart ?? draft?.length ?? 0;
    if (
      draft?.startsWith('=') &&
      (pointing || /[=(,;+\-*/^&<>:]\s*$/.test(draft.slice(0, caret)))
    ) {
      pointing = { start: pointing?.start ?? caret, end: pointing?.end ?? caret, from: cell };
      point(cell);
    } else {
      commit();
      moveTo(cell, event.shiftKey);
    }
    selecting = true;
    body.setPointerCapture(event.pointerId);
    field?.focus({ preventScroll: true });
  }

  function onpointermove(event: PointerEvent) {
    if (!selecting) return;
    const cell = cellAt(event);
    if (!cell) return;
    if (pointing) point(cell);
    else moveTo(cell, true);
  }

  /** Puts the cell or range that was pointed at into the formula. */
  function point(cell: Cell) {
    if (!pointing || draft === null) return;
    const { start, end, from } = pointing;
    const first = refOf({
      row: Math.min(from.row, cell.row),
      column: Math.min(from.column, cell.column),
    });
    const last = refOf({
      row: Math.max(from.row, cell.row),
      column: Math.max(from.column, cell.column),
    });
    const inserted = first === last ? first : `${first}:${last}`;
    draft = draft.slice(0, start) + inserted + draft.slice(end);
    pointing = { start, end: start + inserted.length, from };
    const caret = pointing.end;
    requestAnimationFrame(() => field?.setSelectionRange(caret, caret));
  }

  // Copying and pasting

  function oncopy(event: ClipboardEvent) {
    if (draft !== null || !event.clipboardData) return;
    event.preventDefault();
    const lines: string[][] = [];
    const source: string[][] = [];
    for (let { top: row } = range; row <= range.bottom; row += 1) {
      const cells = columns.slice(range.left, range.right + 1).map((column) => ({ row, column }));
      lines.push(cells.map((cell) => sheet.text(refOf(cell))));
      source.push(cells.map((cell) => item.cells[refOf(cell)] ?? ''));
    }
    event.clipboardData.setData('text/plain', lines.map((line) => line.join('\t')).join('\n'));
    const from = { row: range.top, column: range.left };
    event.clipboardData.setData(CELLS_TYPE, JSON.stringify({ from, source }));
    if (event.type === 'cut') clear();
  }

  function readCells(json: string): { from: Cell; source: string[][] } | null {
    if (!json) return null;
    try {
      // Any page can put this on the clipboard.
      const { from, source } = JSON.parse(json) as { from: Cell; source: unknown };
      if (!Number.isInteger(from.row) || !Number.isInteger(from.column)) return null;
      if (!Array.isArray(source)) return null;
      return { from, source: source.map((line: unknown[]) => line.map(String)) };
    } catch {
      return null;
    }
  }

  function onpaste(event: ClipboardEvent) {
    if (draft !== null || !event.clipboardData) return;
    event.preventDefault();
    const copied = readCells(event.clipboardData.getData(CELLS_TYPE));
    const text = event.clipboardData.getData('text/plain').replace(/\r?\n$/, '');
    const table = copied?.source ?? text.split(/\r?\n/).map((line) => line.split('\t'));
    const [height, width] = [table.length, Math.max(1, ...table.map((line) => line.length))];
    // A single copied cell fills the whole selection.
    const single = height === 1 && width === 1;
    const down = single ? range.bottom - range.top + 1 : height;
    const across = single ? range.right - range.left + 1 : width;
    const cells: Cells = {};
    for (let r = 0; r < down; r += 1) {
      for (let c = 0; c < across; c += 1) {
        const to = { row: range.top + r, column: range.left + c };
        if (to.row >= MAX_ROWS || to.column >= MAX_COLUMNS) continue;
        const value = table[r % height]?.[c % width] ?? '';
        const from = copied && {
          row: copied.from.row + (r % height),
          column: copied.from.column + (c % width),
        };
        const moved = from
          ? moveFormula(value, to.row - from.row, to.column - from.column)
          : value.trim();
        cells[refOf(to)] = moved.slice(0, MAX_CELL_TEXT);
      }
    }
    board.checkpoint();
    board.setGridSize(item.id, {
      rows: Math.min(MAX_ROWS, Math.max(item.rows, range.top + down)),
      columns: Math.min(MAX_COLUMNS, Math.max(item.columns, range.left + across)),
    });
    board.setCells(item.id, cells);
    board.checkpoint();
    anchor = { row: range.top, column: range.left };
    cursor = {
      row: Math.min(MAX_ROWS, range.top + down) - 1,
      column: Math.min(MAX_COLUMNS, range.left + across) - 1,
    };
  }

  function inRange(row: number, column: number): boolean {
    return row >= range.top && row <= range.bottom && column >= range.left && column <= range.right;
  }
</script>

<div class="sheet">
  {#if active}
    <label class="bar">
      <span>{ref}</span>
      <input
        value={draft ?? raw}
        maxlength={MAX_CELL_TEXT}
        aria-label="Contents of {ref}"
        placeholder="Text, a number, or a formula like =SUM(A1:A5)"
        autocomplete="off"
        spellcheck="false"
        oninput={(event) => (draft = event.currentTarget.value)}
        onkeydown={(event) => {
          if (event.key !== 'Enter' && event.key !== 'Escape') return;
          if (event.key === 'Enter') commit();
          draft = null;
          event.preventDefault();
          event.stopPropagation();
          field?.focus({ preventScroll: true });
        }}
      />
    </label>
  {/if}
  <!-- svelte-ignore a11y_no_static_element_interactions -->
  <div
    class="body"
    bind:this={body}
    onscroll={() => (scrolled = { x: body.scrollLeft, y: body.scrollTop })}
    {@attach ownScroll(active || workspace.selection.has(item.id))}
    {onpointerdown}
    {onpointermove}
    onpointerup={() => (selecting = false)}
    onpointercancel={() => (selecting = false)}
  >
    <div class="extent" style:width="{HEAD + columnWidth * item.columns}px">
      <table aria-label="Spreadsheet">
        <colgroup>
          <col style:width="{HEAD}px" />
          {#each columns as column (column)}<col />{/each}
        </colgroup>
        <thead>
          <tr>
            <td class="corner"></td>
            {#each columns as column (column)}<th scope="col">{columnName(column)}</th>{/each}
          </tr>
        </thead>
        <tbody>
          {#each rows as row (row)}
            <tr>
              <th scope="row">{row + 1}</th>
              {#each columns as column (column)}
                {const name = $derived(refOf({ row, column }))}
                {const value = $derived(sheet.value(name))}
                {const guest = $derived(guests.get(name))}
                <td
                  data-ref={name}
                  class={{
                    number: typeof value === 'number',
                    error: value instanceof CellError,
                    chosen: active && inRange(row, column),
                    found: found?.row === row && found.column === column,
                  }}
                  style:--guest={guest?.color}
                  title={guest?.name}
                >
                  {show(value)}
                </td>
              {/each}
            </tr>
          {/each}
        </tbody>
      </table>
      {#if active}
        <input
          class={['field', { typing: draft !== null }]}
          bind:this={field}
          style:left="{HEAD + cursor.column * columnWidth}px"
          style:top="{ROW + cursor.row * ROW}px"
          style:width="{columnWidth + 1}px"
          style:height="{ROW + 1}px"
          value={draft ?? ''}
          maxlength={MAX_CELL_TEXT}
          aria-label="{ref}, {sheet.text(ref) || 'empty'}"
          autocomplete="off"
          autocapitalize="off"
          spellcheck="false"
          oninput={(event) => {
            draft = event.currentTarget.value;
            pointing = null;
          }}
          ondblclick={() => (draft ??= raw)}
          {onkeydown}
          {oncopy}
          oncut={oncopy}
          {onpaste}
        />
      {/if}
    </div>
  </div>
</div>

<style>
  .sheet {
    /* Clear of the edge that the note draws on the inside. */
    padding: 1px;
    --grid: color-mix(in srgb, var(--rim) 70%, transparent);
    display: flex;
    flex-direction: column;
    height: 100%;
    font-size: 14px;
    line-height: 1.2;
  }

  .bar {
    display: flex;
    align-items: center;
    flex: none;
    height: 32px;
    border-bottom: 1px solid var(--rim);
  }

  .bar span {
    width: 34px;
    text-align: center;
    font-size: 12.5px;
    font-weight: 600;
  }

  .bar input {
    flex: 1;
    min-width: 0;
    height: 100%;
    border: 0;
    padding: 0 6px;
    background: none;
  }

  .bar input:focus-visible {
    outline-offset: -2px;
  }

  .body {
    flex: 1;
    min-height: 0;
    overflow: auto;
    scrollbar-width: thin;
  }

  .extent {
    position: relative;
  }

  table {
    width: 100%;
    border-collapse: separate;
    border-spacing: 0;
    table-layout: fixed;
  }

  th,
  td {
    height: 24px;
    padding: 0 5px;
    overflow: hidden;
    border: 0 solid var(--grid);
    border-width: 0 1px 1px 0;
    text-align: left;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  th,
  .corner {
    position: sticky;
    z-index: 1;
    padding: 0;
    background: color-mix(in srgb, var(--rim) 28%, var(--fill, var(--canvas)));
    font-size: 12px;
    font-weight: 500;
    text-align: center;
    color: var(--text-soft);
  }

  thead :is(th, .corner) {
    top: 0;
  }

  tbody th,
  .corner {
    left: 0;
  }

  .corner {
    z-index: 2;
  }

  .number {
    text-align: right;
    font-variant-numeric: tabular-nums;
  }

  .error {
    color: var(--ember);
  }

  .chosen {
    background: color-mix(in srgb, var(--accent) 13%, transparent);
  }

  .found {
    box-shadow: inset 0 0 0 2px var(--accent);
    background: color-mix(in srgb, var(--accent) 22%, transparent);
  }

  td[style*='--guest'] {
    box-shadow: inset 0 0 0 2px var(--guest);
  }

  .field {
    position: absolute;
    border: 0;
    padding: 0 4px;
    background: transparent;
    outline: 2px solid var(--accent);
    outline-offset: -2px;
    caret-color: transparent;
    cursor: default;
  }

  .field.typing {
    z-index: 1;
    background: var(--surface);
    caret-color: var(--accent);
    cursor: text;
  }
</style>
