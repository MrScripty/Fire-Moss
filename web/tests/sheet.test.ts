import { describe, expect, it } from 'vitest';
import { moveFormula, Sheet } from '../src/lib/sheet/formula';
import {
  gridFrom,
  parseCsv,
  parseRef,
  tableFromText,
  tableOf,
  toCsv,
  toMarkdownTable,
  type Cells,
} from '../src/lib/sheet/grid';

const CELLS: Cells = {
  A1: '10',
  A2: '20',
  A3: '30.5',
  A4: 'apples',
  B1: '$1,200.50',
  B2: '50%',
  B3: 'true',
  B4: "'007",
};
const result = (formula: string, cells: Cells = CELLS) =>
  new Sheet({ ...cells, Z99: formula }).text('Z99');

describe('formulas', () => {
  it.each([
    ['=1+2*3', '7'],
    ['=(1+2)*3', '9'],
    ['=2^3^2', '64'],
    ['=-2^2', '4'],
    ['=10%*50', '5'],
    ['=0.1+0.2', '0.3'],
    ['=10-4-3', '3'],
    ['=A1+a2', '30'],
    ['=$A$1*2', '20'],
    ['=B1', '1200.5'],
    ['=B2*2', '1'],
    ['=B4&"!"', '007!'],
    ['=A1&" "&A4', '10 apples'],
    ['="say ""hi"""', 'say "hi"'],
    ['=A1<A2', 'TRUE'],
    ['=A4="APPLES"', 'TRUE'],
    ['=A1<>10', 'FALSE'],
    ['=C1', '0'],
    ['=C1=""', 'TRUE'],
    ['=SUM(A1:A4)', '60.5'],
    ['=SUM(A3:A1, 5)', '65.5'],
    ['=AVERAGE(A1:A2)', '15'],
    ['=MIN(A1:A3)&"/"&MAX(A1:A3)', '10/30.5'],
    ['=COUNT(A1:A9)', '3'],
    ['=COUNTA(A1:A9)', '4'],
    ['=MEDIAN(1,9,2,4)', '3'],
    ['=ROUND(1.005,2)', '1.01'],
    ['=ROUND(-2.5)', '-3'],
    ['=ROUND(1234,-2)', '1200'],
    ['=ROUNDDOWN(1.99)', '1'],
    ['=MOD(-1,3)', '2'],
    ['=IF(A1>5,"big","small")', 'big'],
    ['=IF(A1>5,"fine",1/0)', 'fine'],
    ['=IFERROR(1/0,"none")', 'none'],
    ['=AND(A1>5,A2>5)', 'TRUE'],
    ['=OR(A1>50,NOT(TRUE))', 'FALSE'],
    ['=COUNTIF(A1:A4,">15")', '2'],
    ['=SUMIF(A1:A3,">15")', '50.5'],
    ['=SUMIF(A4:A4,"apples",A1:A1)', '10'],
    ['=CONCAT(A1:A2,"x")', '1020x'],
    ['=LEN(A4)', '6'],
    ['=sum(1;2)', '3'],
  ])('%s is %s', (formula, expected) => expect(result(formula)).toBe(expected));

  it.each([
    ['=1/0', '#DIV/0!'],
    ['=AVERAGE(C1:C5)', '#DIV/0!'],
    ['=A4+1', '#VALUE!'],
    ['=A1:A2', '#VALUE!'],
    ['=SQRT(-1)', '#VALUE!'],
    ['=NOPE(1)', '#NAME?'],
    ['=nonsense', '#NAME?'],
    ['=A999', '#REF!'],
    ['=1+', '#ERROR!'],
    ['=(1', '#ERROR!'],
    ['=1 2', '#ERROR!'],
    ['=Z99', '#LOOP!'],
    [`=${'('.repeat(5000)}1`, '#ERROR!'],
    [`=${'-'.repeat(5000)}1`, '#ERROR!'],
  ])('%.12s fails with %s', (formula, expected) => expect(result(formula)).toBe(expected));

  it('passes errors on and finds loops through other cells', () => {
    const sheet = new Sheet({ A1: '=B1', B1: '=C1+1', C1: '=A1', D1: '=1/0', E1: '=SUM(D1:D1)' });
    expect(['A1', 'B1', 'C1'].map((ref) => sheet.text(ref))).toEqual(Array(3).fill('#LOOP!'));
    expect(sheet.text('E1')).toBe('#DIV/0!');
  });

  it('survives the longest possible chain of cells', () => {
    const cells: Cells = { Z200: '1' };
    const order = Array.from(
      { length: 26 * 200 },
      (_, i) => `${String.fromCharCode(65 + (i % 26))}${Math.floor(i / 26) + 1}`,
    );
    order.slice(0, -1).forEach((ref, i) => (cells[ref] = `=${order[i + 1]}+1`));
    const text = new Sheet(cells).text('A1');
    expect(['5200', '#ERROR!']).toContain(text);
  });

  it('leaves what is not a formula as it was typed', () => {
    const sheet = new Sheet({ A1: '=', A2: 'e5', A3: '1e3', A4: '-', A5: '1,2', A6: '3.10' });
    expect(['A1', 'A2', 'A3', 'A4', 'A5', 'A6'].map((ref) => sheet.text(ref))).toEqual([
      '=',
      'e5',
      '1000',
      '-',
      '1,2',
      '3.1',
    ]);
  });

  it('moves references when a formula is copied', () => {
    expect(moveFormula('=A1+$B$2*c$3&"A1"', 2, 1)).toBe('=B3+$B$2*D$3&"A1"');
    expect(moveFormula('=SUM(A1:A3)', 0, 1)).toBe('=SUM(B1:B3)');
    expect(moveFormula('=A1', -1, 0)).toBe('=#REF!');
    expect(moveFormula('A1', 1, 1)).toBe('A1');
  });
});

describe('grids', () => {
  it('reads tables from Markdown, tabs, commas and plain lines', () => {
    expect(tableFromText('| a | b \\| c |\n| --- | :-: |\n| 1 | -2 |')).toEqual([
      ['a', 'b | c'],
      ['1', '-2'],
    ]);
    expect(tableFromText('a\tb\n1\t2\n')).toEqual([
      ['a', 'b'],
      ['1', '2'],
    ]);
    expect(tableFromText('a,b\n"1,5",2')).toEqual([
      ['a', 'b'],
      ['1,5', '2'],
    ]);
    expect(tableFromText('Milk, eggs and bread\nCall Sam')).toEqual([
      ['Milk, eggs and bread'],
      ['Call Sam'],
    ]);
  });

  it('keeps a row of dashes that holds data', () => {
    expect(tableFromText('| a |\n| --- |\n| - |')).toEqual([['a'], ['-']]);
  });

  it('survives a round trip through Markdown and CSV', () => {
    const cells: Cells = { A1: 'Item', B1: 'Cost | net', B3: '=SUM(B1:B2)', A2: 'say "hi", ok' };
    const table = tableOf(cells, (ref) => cells[ref] ?? '');
    expect(gridFrom(tableFromText(toMarkdownTable(table))).cells).toEqual(cells);
    expect(gridFrom(parseCsv(toCsv(table).replaceAll('\r\n', '\n'))).cells).toEqual(cells);
  });

  it('only accepts cells that can exist', () => {
    expect(parseRef('Z200')).toEqual({ row: 199, column: 25 });
    for (const ref of ['Z201', 'A0', 'AA1', 'a1', 'A01', '__proto__']) {
      expect(parseRef(ref)).toBeNull();
    }
  });
});
