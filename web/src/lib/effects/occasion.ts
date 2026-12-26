/** Days that Fire Moss dresses up for. */
export const OCCASIONS = ['christmas', 'lunar-new-year', 'halloween'] as const;
export type Occasion = (typeof OCCASIONS)[number];

/**
 * Lunar New Year's Day in China, by year, as month and day. Browsers can work
 * it out, but get it wrong when the new moon is close to midnight there: they
 * are a day off in 2027 and 2030. After the last year here, nothing is shown.
 */
const LUNAR_NEW_YEAR: Record<number, readonly [month: number, day: number]> = {
  2026: [2, 17],
  2027: [2, 6],
  2028: [1, 26],
  2029: [2, 13],
  2030: [2, 3],
  2031: [1, 23],
  2032: [2, 11],
  2033: [1, 31],
  2034: [2, 19],
  2035: [2, 8],
  2036: [1, 28],
  2037: [2, 15],
  2038: [2, 4],
  2039: [1, 24],
  2040: [2, 12],
  2041: [2, 1],
  2042: [1, 22],
  2043: [2, 10],
  2044: [1, 30],
  2045: [2, 17],
  2046: [2, 6],
  2047: [1, 26],
  2048: [2, 14],
  2049: [2, 2],
  2050: [1, 23],
};

/** What is celebrated on a day, where the person is. The eve counts, as it does for most. */
export function occasionOn(date: Date): Occasion | null {
  const is = (month: number, day: number) =>
    date.getMonth() === month - 1 && date.getDate() === day;
  if (is(12, 24) || is(12, 25)) return 'christmas';
  // An eve in itself.
  if (is(10, 31)) return 'halloween';
  const tomorrow = new Date(date.getFullYear(), date.getMonth(), date.getDate() + 1);
  for (const day of [date, tomorrow]) {
    const [month, first] = LUNAR_NEW_YEAR[day.getFullYear()] ?? [];
    if (day.getMonth() + 1 === month && day.getDate() === first) return 'lunar-new-year';
  }
  return null;
}

/**
 * Names the holiday of one year, such as "christmas-2026", the same on its eve,
 * on its day and in every time zone. Boards store it, so it has to stay as it is.
 */
export function celebrationOn(date: Date): string | null {
  const occasion = occasionOn(date);
  return occasion && `${occasion}-${date.getFullYear()}`;
}
