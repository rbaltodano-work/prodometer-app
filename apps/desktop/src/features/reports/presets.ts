// Ready-made ranges for a progress report. Weeks start on Sunday, as the date picker's do.
// Every range ends no later than today: a report counts what has happened. All time starts
// on the day the workspace was created, since nothing in it can be older.

import type { IsoDate } from '../../domain/types';

export const RANGE_PRESETS = ['today', 'this_week', 'last_week', 'this_month', 'last_month', 'all_time', 'custom'] as const;
export type RangePreset = (typeof RANGE_PRESETS)[number];

export const RANGE_PRESET_LABEL: Record<RangePreset, string> = {
  today: 'Today',
  this_week: 'This week',
  last_week: 'Last week',
  this_month: 'This month',
  last_month: 'Last month',
  all_time: 'All time',
  custom: 'Dates I choose',
};

function parts(date: IsoDate): [number, number, number] {
  const [y, m, d] = date.split('-').map(Number);
  return [y ?? 1970, (m ?? 1) - 1, d ?? 1];
}

function iso(utcMillis: number): IsoDate {
  return new Date(utcMillis).toISOString().slice(0, 10);
}

/**
 * The first and last day of a preset, given today's date in the report's time zone and, for
 * All time, the day the workspace was created (today when it is not known yet).
 */
export function presetRange(preset: Exclude<RangePreset, 'custom'>, today: IsoDate, firstDay: IsoDate = today): { start: IsoDate; end: IsoDate } {
  const [y, m, d] = parts(today);
  const weekday = new Date(Date.UTC(y, m, d)).getUTCDay();
  switch (preset) {
    case 'today':
      return { start: today, end: today };
    case 'this_week':
      return { start: iso(Date.UTC(y, m, d - weekday)), end: today };
    case 'last_week':
      return { start: iso(Date.UTC(y, m, d - weekday - 7)), end: iso(Date.UTC(y, m, d - weekday - 1)) };
    case 'this_month':
      return { start: iso(Date.UTC(y, m, 1)), end: today };
    case 'last_month':
      return { start: iso(Date.UTC(y, m - 1, 1)), end: iso(Date.UTC(y, m, 0)) };
    case 'all_time':
      return { start: firstDay < today ? firstDay : today, end: today };
  }
}

/**
 * The ready-made range that covers exactly these days, or 'custom' when none does. When two
 * agree (today on a Sunday is also This week), the one earlier in the list wins.
 */
export function matchPreset(range: { start: IsoDate; end: IsoDate }, today: IsoDate, firstDay: IsoDate = today): RangePreset {
  for (const preset of RANGE_PRESETS) {
    if (preset === 'custom') continue;
    const candidate = presetRange(preset, today, firstDay);
    if (candidate.start === range.start && candidate.end === range.end) return preset;
  }
  return 'custom';
}
