import { addDays, addMonths, formatDay, monthCells } from './calendarDays';

describe('calendarDays', () => {
  it('adds days across month, year and DST boundaries', () => {
    expect(addDays('2027-01-01', -1)).toBe('2026-12-31');
    expect(addDays('2026-03-28', 2)).toBe('2026-03-30');
    expect(addDays('2026-10-26', -1)).toBe('2026-10-25');
  });

  it('adds months', () => {
    expect(addMonths('2027-01', -1)).toBe('2026-12');
    expect(addMonths('2026-12', 1)).toBe('2027-01');
  });

  it('starts weeks on Monday and fills them up', () => {
    const cells = monthCells('2027-01'); // 1 January 2027 is a Friday
    expect(cells.slice(0, 5)).toEqual([null, null, null, null, '2027-01-01']);
    expect(cells.filter(Boolean)).toHaveLength(31);
    expect(cells.length % 7).toBe(0);
  });

  it('formats a day in the app language', () => {
    expect(formatDay('2027-01-01', 'de')).toMatch(/Fr.*1\. Januar 2027/);
    expect(formatDay('2027-01-01', 'en')).toMatch(/Fri.*January 1, 2027/);
  });
});
