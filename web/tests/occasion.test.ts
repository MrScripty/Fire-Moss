import { describe, expect, it } from 'vitest';
import { celebrationOn, occasionOn } from '../src/lib/effects/occasion';

/** At noon where the test runs, or at the given hour. */
const on = (day: string, time = '12:00') => occasionOn(new Date(`${day}T${time}:00`));

describe('occasions', () => {
  it.each([
    ['2026-12-23', null],
    ['2026-12-24', 'christmas'],
    ['2026-12-25', 'christmas'],
    ['2026-12-26', null],
    ['2027-10-30', null],
    ['2027-10-31', 'halloween'],
    ['2027-11-01', null],
    // Browsers think that these two years begin a day later and a day earlier.
    ['2027-02-04', null],
    ['2027-02-05', 'lunar-new-year'],
    ['2027-02-06', 'lunar-new-year'],
    ['2027-02-07', null],
    ['2030-02-01', null],
    ['2030-02-02', 'lunar-new-year'],
    ['2030-02-03', 'lunar-new-year'],
    ['2030-02-04', null],
    // The eve of a first of February is in another month.
    ['2041-01-31', 'lunar-new-year'],
    ['2060-02-02', null],
  ])('on %s: %s', (day, occasion) => {
    expect(on(day)).toBe(occasion);
  });

  it('lasts from midnight to midnight', () => {
    expect(on('2026-12-24', '00:00')).toBe('christmas');
    expect(on('2026-12-25', '23:59')).toBe('christmas');
  });

  it('has one name on the eve and on the day, and another the year after', () => {
    const name = (day: string) => celebrationOn(new Date(`${day}T12:00:00`));
    expect(name('2026-12-24')).toBe('christmas-2026');
    expect(name('2026-12-25')).toBe('christmas-2026');
    expect(name('2027-12-24')).toBe('christmas-2027');
    // The eve is in January, the day in February.
    expect(name('2041-01-31')).toBe('lunar-new-year-2041');
    expect(name('2041-02-01')).toBe('lunar-new-year-2041');
    expect(name('2026-12-26')).toBeNull();
  });

  it('agrees with the calendar of the browser, unless the new moon is near midnight', () => {
    const calendar = new Intl.DateTimeFormat('en-u-ca-chinese', {
      month: 'numeric',
      day: 'numeric',
    });
    const differs = [];
    for (let year = 2026; year <= 2050; year += 1) {
      for (let day = 20; day < 52; day += 1) {
        const date = new Date(year, 0, day, 12);
        if (calendar.format(date) !== '1/1') continue;
        const after = new Date(year, 0, day + 1, 12);
        if (occasionOn(date) !== 'lunar-new-year' || occasionOn(after) !== null) differs.push(year);
      }
    }
    // None at all once that is corrected there.
    expect(differs.filter((year) => year !== 2027 && year !== 2030)).toEqual([]);
  });
});
