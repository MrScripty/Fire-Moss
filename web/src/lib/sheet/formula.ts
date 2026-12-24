/**
 * Spreadsheet formulas: arithmetic, comparison, text joining, ranges and a
 * small set of functions. Names and results follow the common spreadsheets.
 */
import { columnName, MAX_CELL_TEXT, parseRef, refOf, type Cell, type Cells } from './grid';

export class CellError {
  constructor(readonly code: '#DIV/0!' | '#VALUE!' | '#REF!' | '#NAME?' | '#LOOP!' | '#ERROR!') {}
}

/** `null` is an empty cell. */
export type Value = number | string | boolean | null | CellError;

type Node =
  | { kind: 'value'; value: Value }
  | { kind: 'cell'; ref: string }
  | { kind: 'range'; from: Cell; to: Cell }
  | { kind: 'unary'; operator: '-' | '+' | '%'; operand: Node }
  | { kind: 'binary'; operator: string; left: Node; right: Node }
  | { kind: 'call'; name: string; args: Node[] };

const TOKEN =
  /\s*(?:(\d+\.?\d*(?:e[+-]?\d+)?|\.\d+(?:e[+-]?\d+)?)|"((?:[^"]|"")*)"|(\$?[a-z]\$?\d+(?![\w(]))|([a-z_][\w.]*)|(<>|<=|>=|[-+*/^&=<>(),:%;]))/iy;

/** Deep nesting must not exhaust the stack of everyone who opens the board. */
const MAX_DEPTH = 100;

interface Token {
  kind: 'number' | 'string' | 'ref' | 'name' | 'symbol' | 'end';
  text: string;
}

function tokenize(source: string): Token[] {
  const tokens: Token[] = [];
  TOKEN.lastIndex = 0;
  let at = 0;
  while (source.slice(at).trim()) {
    TOKEN.lastIndex = at;
    const match = TOKEN.exec(source);
    if (!match) throw new CellError('#ERROR!');
    at = TOKEN.lastIndex;
    const [, number, string, ref, name, symbol] = match;
    if (number !== undefined) tokens.push({ kind: 'number', text: number });
    else if (string !== undefined)
      tokens.push({ kind: 'string', text: string.replaceAll('""', '"') });
    else if (ref !== undefined)
      tokens.push({ kind: 'ref', text: ref.replaceAll('$', '').toUpperCase() });
    else if (name !== undefined) tokens.push({ kind: 'name', text: name.toUpperCase() });
    else tokens.push({ kind: 'symbol', text: symbol === ';' ? ',' : symbol! });
  }
  tokens.push({ kind: 'end', text: '' });
  return tokens;
}

/** Loosest first. All group from the left. */
const LEVELS = [['=', '<>', '<', '>', '<=', '>='], ['&'], ['+', '-'], ['*', '/'], ['^']];

class Parser {
  #tokens: Token[];
  #at = 0;
  #depth = 0;

  constructor(source: string) {
    this.#tokens = tokenize(source);
  }

  parse(): Node {
    const node = this.#binary(0);
    if (this.#peek().kind !== 'end') throw new CellError('#ERROR!');
    return node;
  }

  #peek(): Token {
    return this.#tokens[this.#at]!;
  }

  #take(symbol: string): boolean {
    const token = this.#peek();
    if (token.kind !== 'symbol' || token.text !== symbol) return false;
    this.#at += 1;
    return true;
  }

  #expect(symbol: string): void {
    if (!this.#take(symbol)) throw new CellError('#ERROR!');
  }

  #binary(level: number): Node {
    const operators = LEVELS[level];
    if (!operators) return this.#unary();
    let left = this.#binary(level + 1);
    for (;;) {
      const { kind, text } = this.#peek();
      if (kind !== 'symbol' || !operators.includes(text)) return left;
      this.#at += 1;
      left = { kind: 'binary', operator: text, left, right: this.#binary(level + 1) };
    }
  }

  #unary(): Node {
    this.#depth += 1;
    if (this.#depth > MAX_DEPTH) throw new CellError('#ERROR!');
    try {
      for (const operator of ['-', '+'] as const) {
        if (this.#take(operator)) return { kind: 'unary', operator, operand: this.#unary() };
      }
      let node = this.#primary();
      while (this.#take('%')) node = { kind: 'unary', operator: '%', operand: node };
      return node;
    } finally {
      this.#depth -= 1;
    }
  }

  #primary(): Node {
    const token = this.#peek();
    this.#at += 1;
    switch (token.kind) {
      case 'number':
        return { kind: 'value', value: Number(token.text) };
      case 'string':
        return { kind: 'value', value: token.text };
      case 'ref':
        return this.#reference(token.text);
      case 'name':
        if (token.text === 'TRUE' || token.text === 'FALSE') {
          if (this.#take('(')) this.#expect(')');
          return { kind: 'value', value: token.text === 'TRUE' };
        }
        if (!this.#take('(')) throw new CellError('#NAME?');
        return { kind: 'call', name: token.text, args: this.#arguments() };
      default:
        if (token.text !== '(') throw new CellError('#ERROR!');
        const inner = this.#binary(0);
        this.#expect(')');
        return inner;
    }
  }

  #reference(ref: string): Node {
    const from = parseRef(ref);
    if (!from) throw new CellError('#REF!');
    if (!this.#take(':')) return { kind: 'cell', ref };
    const token = this.#peek();
    this.#at += 1;
    const to = token.kind === 'ref' ? parseRef(token.text) : null;
    if (!to) throw new CellError('#REF!');
    return {
      kind: 'range',
      from: { row: Math.min(from.row, to.row), column: Math.min(from.column, to.column) },
      to: { row: Math.max(from.row, to.row), column: Math.max(from.column, to.column) },
    };
  }

  #arguments(): Node[] {
    const args: Node[] = [];
    if (this.#take(')')) return args;
    do args.push(this.#binary(0));
    while (this.#take(','));
    this.#expect(')');
    return args;
  }
}

/** Errors travel as exceptions inside a formula and as values between cells. */
function checked(value: Value): Exclude<Value, CellError> {
  if (value instanceof CellError) throw value;
  return value;
}

function toNumber(value: Value): number {
  const plain = checked(value);
  if (plain === null) return 0;
  if (typeof plain !== 'string') return Number(plain);
  const parsed = readNumber(plain);
  if (parsed === null) throw new CellError('#VALUE!');
  return parsed;
}

function toText(value: Value): string {
  return show(checked(value));
}

function toBoolean(value: Value): boolean {
  const plain = checked(value);
  if (typeof plain === 'string') {
    if (/^true$/i.test(plain)) return true;
    if (/^false$/i.test(plain)) return false;
    throw new CellError('#VALUE!');
  }
  return Boolean(plain);
}

function finite(value: number): number {
  if (!Number.isFinite(value)) throw new CellError('#VALUE!');
  return value;
}

function divide(a: number, b: number): number {
  if (b === 0) throw new CellError('#DIV/0!');
  return a / b;
}

function roundTo(value: number, digits: number, round: (n: number) => number): number {
  const scale = 10 ** Math.trunc(digits);
  // The nudge undoes binary fractions such as 1.005 being stored as 1.00499….
  const scaled = Math.abs(value) * scale;
  return finite((Math.sign(value) * round(Number(scaled.toPrecision(15)))) / scale);
}

/** Numbers sort before text, and text before true and false, as elsewhere. */
function compare(a: Value, b: Value): number {
  const [left, right] = [checked(a), checked(b)];
  const blankAs = (other: Value) =>
    typeof other === 'string' ? '' : typeof other === 'boolean' ? false : 0;
  const x = left ?? blankAs(right);
  const y = right ?? blankAs(left);
  const rank = (value: Value) =>
    typeof value === 'number' ? 0 : typeof value === 'string' ? 1 : 2;
  if (rank(x) !== rank(y)) return rank(x) - rank(y);
  if (typeof x === 'string') {
    const [p, q] = [x.toLowerCase(), String(y).toLowerCase()];
    return p < q ? -1 : p > q ? 1 : 0;
  }
  return Number(x) - Number(y);
}

type Aggregate = (numbers: number[]) => number;

const AGGREGATES: Record<string, Aggregate> = {
  SUM: (numbers) => numbers.reduce((total, n) => total + n, 0),
  PRODUCT: (numbers) => (numbers.length > 0 ? numbers.reduce((total, n) => total * n, 1) : 0),
  AVERAGE: (numbers) => divide(AGGREGATES.SUM!(numbers), numbers.length),
  MIN: (numbers) => numbers.reduce((low, n) => Math.min(low, n), numbers[0] ?? 0),
  MAX: (numbers) => numbers.reduce((high, n) => Math.max(high, n), numbers[0] ?? 0),
  COUNT: (numbers) => numbers.length,
  MEDIAN: (numbers) => {
    const sorted = [...numbers].sort((a, b) => a - b);
    const middle = sorted.length / 2;
    if (sorted.length === 0) throw new CellError('#VALUE!');
    return sorted.length % 2 === 1
      ? sorted[Math.floor(middle)]!
      : (sorted[middle - 1]! + sorted[middle]!) / 2;
  },
  STDEV: (numbers) => {
    const mean = AGGREGATES.AVERAGE!(numbers);
    const squares = numbers.reduce((total, n) => total + (n - mean) ** 2, 0);
    return Math.sqrt(divide(squares, numbers.length - 1));
  },
};

/** Functions of single values: how many they take, at least and at most. */
const SCALARS: Record<string, [number, number, (...args: Value[]) => Value]> = {
  ABS: [1, 1, (a) => Math.abs(toNumber(a!))],
  SQRT: [1, 1, (a) => finite(Math.sqrt(toNumber(a!)))],
  INT: [1, 1, (a) => Math.floor(toNumber(a!))],
  MOD: [
    2,
    2,
    (a, b) => {
      const [value, by] = [toNumber(a!), toNumber(b!)];
      return value - by * Math.floor(divide(value, by));
    },
  ],
  POWER: [2, 2, (a, b) => finite(toNumber(a!) ** toNumber(b!))],
  ROUND: [1, 2, (a, b = 0) => roundTo(toNumber(a!), toNumber(b), Math.round)],
  ROUNDUP: [1, 2, (a, b = 0) => roundTo(toNumber(a!), toNumber(b), Math.ceil)],
  ROUNDDOWN: [1, 2, (a, b = 0) => roundTo(toNumber(a!), toNumber(b), Math.floor)],
  PI: [0, 0, () => Math.PI],
  NOT: [1, 1, (a) => !toBoolean(a!)],
  LEN: [1, 1, (a) => toText(a!).length],
  UPPER: [1, 1, (a) => toText(a!).toUpperCase()],
  LOWER: [1, 1, (a) => toText(a!).toLowerCase()],
  TRIM: [1, 1, (a) => toText(a!).trim().replace(/\s+/g, ' ')],
};

export const FUNCTIONS: readonly string[] = [
  ...Object.keys(AGGREGATES),
  ...Object.keys(SCALARS),
  'AND',
  'OR',
  'CONCAT',
  'COUNTA',
  'COUNTIF',
  'IF',
  'IFERROR',
  'SUMIF',
].sort();

/** Results for every filled cell. */
export class Sheet {
  #cells: Cells;
  #results = new Map<string, Value>();
  #busy = new Set<string>();

  constructor(cells: Cells) {
    this.#cells = cells;
  }

  value(ref: string): Value {
    const known = this.#results.get(ref);
    if (known !== undefined) return known;
    const raw = this.#cells[ref];
    if (raw === undefined) return null;
    if (this.#busy.has(ref)) return new CellError('#LOOP!');
    this.#busy.add(ref);
    try {
      const result = this.#compute(raw);
      this.#results.set(ref, result);
      return result;
    } finally {
      this.#busy.delete(ref);
    }
  }

  /** What the cell shows. */
  text(ref: string): string {
    return show(this.value(ref));
  }

  #compute(raw: string): Value {
    if (!raw.startsWith('=') || raw.length === 1) return readLiteral(raw);
    try {
      const value = this.#evaluate(new Parser(raw.slice(1)).parse());
      return typeof value === 'string' ? value.slice(0, MAX_CELL_TEXT) : (value ?? 0);
    } catch (error) {
      if (error instanceof CellError) return error;
      // A very long chain of cells, each depending on the next.
      if (error instanceof RangeError) return new CellError('#ERROR!');
      throw error;
    }
  }

  #evaluate(node: Node): Value {
    switch (node.kind) {
      case 'value':
        return node.value;
      case 'cell':
        return checked(this.value(node.ref));
      case 'range':
        // Only functions can take a whole range.
        throw new CellError('#VALUE!');
      case 'unary': {
        const operand = toNumber(this.#evaluate(node.operand));
        if (node.operator === '%') return operand / 100;
        return node.operator === '-' ? -operand : operand;
      }
      case 'binary':
        return this.#binary(node.operator, node.left, node.right);
      case 'call':
        return this.#call(node.name, node.args);
    }
  }

  #binary(operator: string, leftNode: Node, rightNode: Node): Value {
    const [left, right] = [this.#evaluate(leftNode), this.#evaluate(rightNode)];
    switch (operator) {
      case '+':
        return finite(toNumber(left) + toNumber(right));
      case '-':
        return finite(toNumber(left) - toNumber(right));
      case '*':
        return finite(toNumber(left) * toNumber(right));
      case '/':
        return finite(divide(toNumber(left), toNumber(right)));
      case '^':
        return finite(toNumber(left) ** toNumber(right));
      case '&':
        return toText(left) + toText(right);
      case '=':
        return compare(left, right) === 0;
      case '<>':
        return compare(left, right) !== 0;
      case '<':
        return compare(left, right) < 0;
      case '>':
        return compare(left, right) > 0;
      case '<=':
        return compare(left, right) <= 0;
      default:
        return compare(left, right) >= 0;
    }
  }

  #call(name: string, args: Node[]): Value {
    const aggregate = AGGREGATES[name];
    if (aggregate) return finite(aggregate(this.#numbers(args)));
    const scalar = SCALARS[name];
    if (scalar) {
      const [least, most, apply] = scalar;
      if (args.length < least || args.length > most) throw new CellError('#ERROR!');
      return apply(...args.map((arg) => this.#evaluate(arg)));
    }
    switch (name) {
      case 'IF': {
        const [condition, yes, no] = args;
        if (!condition || !yes || args.length > 3) throw new CellError('#ERROR!');
        // Only the chosen branch runs, so the other may contain an error.
        if (toBoolean(this.#evaluate(condition))) return this.#evaluate(yes);
        return no ? this.#evaluate(no) : false;
      }
      case 'IFERROR': {
        const [attempt, otherwise] = args;
        if (!attempt || !otherwise || args.length > 2) throw new CellError('#ERROR!');
        try {
          return checked(this.#evaluate(attempt));
        } catch (error) {
          if (error instanceof CellError) return this.#evaluate(otherwise);
          throw error;
        }
      }
      case 'AND':
      case 'OR': {
        const values = this.#values(args).filter((value) => value !== null);
        if (values.length === 0) throw new CellError('#VALUE!');
        const truths = values.map(toBoolean);
        return name === 'AND' ? truths.every(Boolean) : truths.some(Boolean);
      }
      case 'CONCAT':
      case 'CONCATENATE':
        return this.#values(args).map(toText).join('');
      case 'COUNTA':
        return this.#values(args).filter((value) => value !== null).length;
      case 'COUNTIF': {
        const [range, test] = args;
        if (!range || !test || args.length > 2) throw new CellError('#ERROR!');
        const matches = criterion(this.#evaluate(test));
        return this.#values([range]).filter(matches).length;
      }
      case 'SUMIF': {
        const [range, test, sums = range] = args;
        if (!range || !test || !sums || args.length > 3) throw new CellError('#ERROR!');
        const matches = criterion(this.#evaluate(test));
        const amounts = this.#values([sums]);
        return this.#values([range]).reduce<number>((total, value, index) => {
          const amount = amounts[index];
          return matches(value) && typeof amount === 'number' ? total + amount : total;
        }, 0);
      }
      default:
        throw new CellError('#NAME?');
    }
  }

  /** Cells that hold text do not count; text written in the formula must be a number. */
  #numbers(args: Node[]): number[] {
    return args.flatMap((arg) => {
      if (arg.kind !== 'range' && arg.kind !== 'cell') return [toNumber(this.#evaluate(arg))];
      return this.#values([arg])
        .map(checked)
        .filter((value) => typeof value === 'number');
    });
  }

  #values(args: Node[]): Value[] {
    return args.flatMap((arg) => {
      if (arg.kind === 'cell') return [this.value(arg.ref)];
      if (arg.kind !== 'range') return [this.#evaluate(arg)];
      const values: Value[] = [];
      for (let { row } = arg.from; row <= arg.to.row; row += 1) {
        for (let { column } = arg.from; column <= arg.to.column; column += 1) {
          values.push(this.value(refOf({ row, column })));
        }
      }
      return values;
    });
  }
}

/** `">5"`, `"<>done"`, or a value to equal. */
function criterion(test: Value): (value: Value) => boolean {
  const match = /^(<>|<=|>=|=|<|>)(.*)$/s.exec(toText(test));
  const operator = match?.[1] ?? '=';
  const wanted = match ? readLiteral(match[2]!) : test;
  return (value) => {
    if (value instanceof CellError) return false;
    // An empty cell is not a zero here.
    if (value === null || typeof value !== typeof wanted) return operator === '<>';
    const order = compare(value, wanted);
    switch (operator) {
      case '<>':
        return order !== 0;
      case '<':
        return order < 0;
      case '>':
        return order > 0;
      case '<=':
        return order <= 0;
      case '>=':
        return order >= 0;
      default:
        return order === 0;
    }
  };
}

/**
 * A formula as it reads after being copied elsewhere: references move along,
 * except for the parts that are fixed with a `$`.
 */
export function moveFormula(raw: string, rows: number, columns: number): string {
  if (!raw.startsWith('=')) return raw;
  return raw.replace(
    /"(?:[^"]|"")*"|(?<![\w$.])(\$?)([a-z])(\$?)(\d+)(?![\w(])/gi,
    (match, fixedColumn: string, column: string | undefined, fixedRow: string, row: string) => {
      const from = column && parseRef(`${column.toUpperCase()}${row}`);
      if (!from) return match;
      const to = {
        row: from.row + (fixedRow ? 0 : rows),
        column: from.column + (fixedColumn ? 0 : columns),
      };
      if (to.row < 0 || to.column < 0 || !parseRef(refOf(to))) return '#REF!';
      return `${fixedColumn}${columnName(to.column)}${fixedRow}${to.row + 1}`;
    },
  );
}

function readNumber(text: string): number | null {
  const match =
    /^\s*([-+]?)\$?((?:\d{1,3}(?:,\d{3})+|\d+)?(?:\.\d+)?(?:e[-+]?\d+)?)\s*(%?)\s*$/i.exec(text);
  if (!match || !/\d/.test(match[2]!) || /^e/i.test(match[2]!)) return null;
  const value = Number(match[2]!.replaceAll(',', '')) * (match[1] === '-' ? -1 : 1);
  if (!Number.isFinite(value)) return null;
  return match[3] ? value / 100 : value;
}

function readLiteral(raw: string): Value {
  // A leading apostrophe keeps things like `'007` as they were typed.
  if (raw.startsWith("'")) return raw.slice(1);
  if (/^(true|false)$/i.test(raw)) return raw.toLowerCase() === 'true';
  return readNumber(raw) ?? raw;
}

export function show(value: Value): string {
  if (value === null) return '';
  if (value instanceof CellError) return value.code;
  if (typeof value === 'boolean') return value ? 'TRUE' : 'FALSE';
  if (typeof value === 'string') return value;
  // Hides binary rounding, so 0.1 + 0.2 shows as 0.3.
  return String(Number(value.toPrecision(12)));
}
