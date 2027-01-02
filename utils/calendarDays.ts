import type { Language } from './translations';

/**
 * Calendar arithmetic on plain day ('YYYY-MM-DD') and month ('YYYY-MM')
 * strings. Everything runs in UTC, so neither the device time zone nor DST
 * can shift a day.
 */

const DAY_MS = 24 * 60 * 60 * 1000;

const toDate = (day: string) => new Date(`${day}T00:00:00Z`);
const locale = (language: Language) => (language === 'de' ? 'de-DE' : 'en-US');

export function addDays(day: string, count: number): string {
  return new Date(toDate(day).getTime() + count * DAY_MS).toISOString().slice(0, 10);
}

export function addMonths(month: string, count: number): string {
  const date = toDate(`${month}-01`);
  date.setUTCMonth(date.getUTCMonth() + count);
  return date.toISOString().slice(0, 7);
}

/** Days of a month in rows of seven, Monday first; null fills up the weeks. */
export function monthCells(month: string): (string | null)[] {
  const first = `${month}-01`;
  const length = (toDate(`${addMonths(month, 1)}-01`).getTime() - toDate(first).getTime()) / DAY_MS;
  const offset = (toDate(first).getUTCDay() + 6) % 7;
  return Array.from({ length: Math.ceil((offset + length) / 7) * 7 }, (_, i) =>
    i >= offset && i < offset + length ? addDays(first, i - offset) : null
  );
}

export function formatDay(day: string, language: Language): string {
  return toDate(day).toLocaleDateString(locale(language), {
    weekday: 'short',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  });
}

export function formatMonth(month: string, language: Language): string {
  return toDate(`${month}-01`).toLocaleDateString(locale(language), {
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  });
}

/** Short weekday names, Monday first. */
export function weekdayNames(language: Language): string[] {
  return Array.from({ length: 7 }, (_, i) =>
    toDate(addDays('2027-01-04', i)).toLocaleDateString(locale(language), {
      weekday: 'short',
      timeZone: 'UTC',
    })
  );
}
