/** Cell references, and turning plain text into a grid and back. */

export const MAX_COLUMNS = 26;
export const MAX_ROWS = 200;
export const MAX_CELL_TEXT = 2000;

/** Zero-based position of a cell. */
export interface Cell {
  row: number;
  column: number;
}

export type Cells = Record<string, string>;

export function columnName(column: number): string {
  return String.fromCharCode(65 + column);
}

export function refOf({ row, column }: Cell): string {
  return `${columnName(column)}${row + 1}`;
}

/** Null for anything that is not a cell of the largest possible sheet. */
export function parseRef(ref: string): Cell | null {
  const match = /^([A-Z])([1-9]\d{0,2})$/.exec(ref);
  if (!match) return null;
  const row = Number(match[2]) - 1;
  return row < MAX_ROWS ? { row, column: match[1]!.charCodeAt(0) - 65 } : null;
}

export interface Grid {
  cells: Cells;
  rows: number;
  columns: number;
}

/** Lays rows of text out from the top left corner, dropping what does not fit. */
export function gridFrom(table: string[][]): Grid {
  const cells: Cells = {};
  const rows = table.slice(0, MAX_ROWS);
  rows.forEach((fields, row) =>
    fields.slice(0, MAX_COLUMNS).forEach((field, column) => {
      const value = field.trim().slice(0, MAX_CELL_TEXT);
      if (value) cells[refOf({ row, column })] = value;
    }),
  );
  const columns = Math.min(MAX_COLUMNS, Math.max(1, ...rows.map((fields) => fields.length)));
  return { cells, rows: Math.max(1, rows.length), columns };
}

/** Reads a Markdown table, tab-separated or comma-separated text, or plain lines. */
export function tableFromText(text: string): string[][] {
  const lines = text.split(/\r?\n/);
  while (lines.length > 0 && !lines.at(-1)!.trim()) lines.pop();
  const filled = lines.filter((line) => line.trim());
  if (filled.length > 0 && filled.every((line) => /^\s*\|.*\|\s*$/.test(line))) {
    return filled
      .filter((line, index) => index !== 1 || !/^[\s|:-]*-[\s|:-]*$/.test(line))
      .map((line) =>
        line
          .trim()
          .slice(1, -1)
          .split(/(?<!\\)\|/)
          .map((field) => field.trim().replaceAll('\\|', '|')),
      );
  }
  if (lines.some((line) => line.includes('\t'))) return lines.map((line) => line.split('\t'));
  // A comma in ordinary prose does not make it a table.
  const parsed = parseCsv(lines.join('\n'));
  const width = parsed[0]?.length ?? 0;
  if (width > 1 && parsed.length > 1 && parsed.every((row) => row.length === width)) return parsed;
  return lines.map((line) => [line]);
}

export function parseCsv(text: string): string[][] {
  const rows: string[][] = [[]];
  let field = '';
  let quoted = false;
  for (let i = 0; i < text.length; i += 1) {
    const char = text[i]!;
    if (quoted) {
      if (char !== '"') field += char;
      else if (text[i + 1] === '"') {
        field += '"';
        i += 1;
      } else quoted = false;
    } else if (char === '"' && field === '') quoted = true;
    else if (char === ',' || char === '\n') {
      rows.at(-1)!.push(field.replace(/\r$/, ''));
      field = '';
      if (char === '\n') rows.push([]);
    } else field += char;
  }
  rows.at(-1)!.push(field);
  return rows;
}

/** The smallest table that holds every filled cell. */
export function tableOf(cells: Cells, show: (ref: string) => string): string[][] {
  let rows = 0;
  let columns = 0;
  for (const ref of Object.keys(cells)) {
    const cell = parseRef(ref);
    if (!cell) continue;
    rows = Math.max(rows, cell.row + 1);
    columns = Math.max(columns, cell.column + 1);
  }
  return Array.from({ length: rows }, (_, row) =>
    Array.from({ length: columns }, (_, column) => show(refOf({ row, column }))),
  );
}

export function toMarkdownTable(table: string[][]): string {
  const [head, ...body] = table;
  if (!head) return '';
  const line = (fields: string[]) =>
    `| ${fields.map((field) => field.replaceAll('|', '\\|').replace(/\s*\n\s*/g, ' ')).join(' | ')} |`;
  return [line(head), `| ${head.map(() => '---').join(' | ')} |`, ...body.map(line)].join('\n');
}

export function toCsv(table: string[][]): string {
  const field = (value: string) =>
    /[",\n\r]/.test(value) ? `"${value.replaceAll('"', '""')}"` : value;
  return table.map((row) => row.map(field).join(',')).join('\r\n');
}
