// The time zone progress reports use to decide where each day starts and ends. Like the
// theme, it is a preference of this window, kept in local storage: the core has no time
// zone of its own and is given spans of time, not dates, to count.
//
// The default is Eastern Time (America/New_York), which follows daylight saving time, so
// it is EST in winter and EDT in summer.
//
// A day runs from its midnight up to the next one: from 12:00 AM to 11:59:59.999 PM. A
// range that ends today runs to the current minute.

import { useSyncExternalStore } from 'react';
import type { IsoDate } from '../domain/types';

const KEY = 'prodometer.timeZone';
export const DEFAULT_TIME_ZONE = 'America/New_York';

const listeners = new Set<() => void>();
let current: string | null = null;

export function isTimeZone(value: string): boolean {
  if (value.trim() === '') return false;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: value });
    return true;
  } catch {
    return false;
  }
}

export function readTimeZone(): string {
  try {
    const value = window.localStorage.getItem(KEY);
    return value !== null && isTimeZone(value) ? value : DEFAULT_TIME_ZONE;
  } catch {
    return DEFAULT_TIME_ZONE;
  }
}

export function saveTimeZone(value: string): void {
  const zone = isTimeZone(value) ? value : DEFAULT_TIME_ZONE;
  try {
    if (zone === DEFAULT_TIME_ZONE) window.localStorage.removeItem(KEY);
    else window.localStorage.setItem(KEY, zone);
  } catch {
    // The preference simply does not persist.
  }
  current = zone;
  listeners.forEach((listener) => listener());
}

/** Forgets what was read, so the next read goes to storage again. For tests. */
export function forgetTimeZone(): void {
  current = null;
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function snapshot(): string {
  if (current === null) current = readTimeZone();
  return current;
}

/** The time zone and a setter that saves it. */
export function useTimeZone(): [string, (zone: string) => void] {
  return [useSyncExternalStore(subscribe, snapshot), saveTimeZone];
}

// ---- Dates in a time zone ------------------------------------------------

const formatters = new Map<string, Intl.DateTimeFormat>();

function partsFormatter(zone: string): Intl.DateTimeFormat {
  let formatter = formatters.get(zone);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat('en-US', {
      timeZone: zone,
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
    formatters.set(zone, formatter);
  }
  return formatter;
}

function wallClock(instant: number, zone: string): { year: number; month: number; day: number; hour: number; minute: number; second: number } {
  const parts: Record<string, number> = {};
  for (const part of partsFormatter(zone).formatToParts(new Date(instant))) {
    if (part.type !== 'literal') parts[part.type] = Number(part.value);
  }
  return { year: parts.year ?? 1970, month: parts.month ?? 1, day: parts.day ?? 1, hour: parts.hour ?? 0, minute: parts.minute ?? 0, second: parts.second ?? 0 };
}

/** How far the zone's clocks are ahead of UTC at `instant`, in milliseconds. */
export function zoneOffset(instant: number, zone: string): number {
  const w = wallClock(instant, zone);
  const asUtc = Date.UTC(w.year, w.month - 1, w.day, w.hour, w.minute, w.second);
  return asUtc - Math.floor(instant / 1000) * 1000;
}

/** The calendar date in the zone at `instant`. */
export function dateIn(instant: number, zone: string): IsoDate {
  const w = wallClock(instant, zone);
  return `${String(w.year).padStart(4, '0')}-${String(w.month).padStart(2, '0')}-${String(w.day).padStart(2, '0')}`;
}

function plusDays(date: IsoDate, days: number): IsoDate {
  const [y, m, d] = date.split('-').map(Number);
  const next = new Date(Date.UTC(y ?? 1970, (m ?? 1) - 1, (d ?? 1) + days));
  return next.toISOString().slice(0, 10);
}

/** The instant the date's first moment happens in the zone (its midnight, or the first time after a gap). */
export function startOfDay(date: IsoDate, zone: string): number {
  const [y, m, d] = date.split('-').map(Number);
  const asUtc = Date.UTC(y ?? 1970, (m ?? 1) - 1, d ?? 1);
  // Two rounds settle the offset even when the guess lands on the other side of a change.
  let instant = asUtc - zoneOffset(asUtc, zone);
  instant = asUtc - zoneOffset(instant, zone);
  // If midnight did not exist that day (clocks jumped forward at midnight), the day starts later.
  if (dateIn(instant, zone) !== date) instant = asUtc - zoneOffset(asUtc, zone);
  return instant;
}

/**
 * The span of time a report from `start` to `end` counts, both ends included: from the
 * first moment of the start date to the last millisecond of the end date, or to now when
 * the end date is today (or later).
 */
export function reportSpan(start: IsoDate, end: IsoDate, zone: string, now: number): { from: number; to: number } {
  const from = startOfDay(start, zone);
  const endOfLastDay = startOfDay(plusDays(end, 1), zone) - 1;
  return { from, to: Math.min(endOfLastDay, now) };
}

/** Every time zone this browser knows, as Select options, by place name. */
export function timeZoneOptions(now: number): Array<{ value: string; label: string }> {
  const supported = (Intl as unknown as { supportedValuesOf?: (key: 'timeZone') => string[] }).supportedValuesOf;
  const zones = new Set(supported ? supported('timeZone') : []);
  zones.add(DEFAULT_TIME_ZONE);
  zones.add('UTC');
  return [...zones]
    .filter(isTimeZone)
    .map((zone) => ({ value: zone, label: timeZoneLabel(zone, now) }))
    .sort((a, b) => a.label.localeCompare(b.label));
}

/** "New York, America (UTC−05:00)". */
export function timeZoneLabel(zone: string, now: number): string {
  const offset = zoneOffset(now, zone) / 60_000;
  const sign = offset < 0 ? '−' : '+';
  const hours = String(Math.floor(Math.abs(offset) / 60)).padStart(2, '0');
  const minutes = String(Math.abs(offset) % 60).padStart(2, '0');
  const segments = zone.split('/');
  const place = (segments.pop() ?? zone).replace(/_/g, ' ');
  const region = segments.map((s) => s.replace(/_/g, ' ')).join(' / ');
  return `${region ? `${place}, ${region}` : place} (UTC${sign}${hours}:${minutes})`;
}
