import { afterEach, describe, expect, it } from 'vitest';
import { DEFAULT_TIME_ZONE, dateIn, forgetTimeZone, readTimeZone, reportSpan, saveTimeZone, startOfDay, timeZoneLabel, timeZoneOptions } from './timeZone';

afterEach(() => {
  window.localStorage.clear();
  forgetTimeZone();
});

const NY = 'America/New_York';

describe('the time zone preference', () => {
  it('is Eastern Time until changed, and refuses names it does not know', () => {
    expect(readTimeZone()).toBe(DEFAULT_TIME_ZONE);
    expect(DEFAULT_TIME_ZONE).toBe(NY);
    saveTimeZone('Europe/Lisbon');
    forgetTimeZone();
    expect(readTimeZone()).toBe('Europe/Lisbon');
    window.localStorage.setItem('prodometer.timeZone', 'Mars/Olympus_Mons');
    expect(readTimeZone()).toBe(NY);
    saveTimeZone(NY);
    expect(window.localStorage.getItem('prodometer.timeZone')).toBeNull();
  });
});

describe('days in a time zone', () => {
  it('start at local midnight, EST in winter and EDT in summer', () => {
    expect(startOfDay('2026-12-01', NY)).toBe(Date.UTC(2026, 11, 1, 5));
    expect(startOfDay('2026-07-01', NY)).toBe(Date.UTC(2026, 6, 1, 4));
    expect(startOfDay('2026-12-01', 'UTC')).toBe(Date.UTC(2026, 11, 1));
    expect(startOfDay('2026-12-01', 'Asia/Kolkata')).toBe(Date.UTC(2026, 10, 30, 18, 30));
  });

  it('cover the whole of each day, short and long ones included', () => {
    // Clocks went forward on 2026-03-08 and back on 2026-11-01 in New York.
    const spring = reportSpan('2026-03-08', '2026-03-08', NY, Number.MAX_SAFE_INTEGER);
    expect(spring).toEqual({ from: Date.UTC(2026, 2, 8, 5), to: Date.UTC(2026, 2, 9, 4) - 1 });
    expect(spring.to - spring.from + 1).toBe(23 * 3_600_000);
    const autumn = reportSpan('2026-11-01', '2026-11-01', NY, Number.MAX_SAFE_INTEGER);
    expect(autumn.to - autumn.from + 1).toBe(25 * 3_600_000);
  });

  it('run a range from 12:00 AM on the first day to the end of the last, or to now', () => {
    const now = Date.UTC(2026, 11, 10, 17, 42, 13);
    expect(dateIn(now, NY)).toBe('2026-12-10');
    expect(reportSpan('2026-12-01', '2026-12-07', NY, now)).toEqual({ from: Date.UTC(2026, 11, 1, 5), to: Date.UTC(2026, 11, 8, 5) - 1 });
    expect(reportSpan('2026-12-01', '2026-12-10', NY, now)).toEqual({ from: Date.UTC(2026, 11, 1, 5), to: now });
  });

  it('read 11 PM in New York as that day, not the next one in UTC', () => {
    expect(dateIn(Date.UTC(2026, 11, 11, 4), NY)).toBe('2026-12-10');
  });
});

describe('time zone names', () => {
  it('read as a place with its offset', () => {
    const winter = Date.UTC(2026, 11, 10);
    expect(timeZoneLabel(NY, winter)).toBe('New York, America (UTC−05:00)');
    expect(timeZoneLabel('Asia/Kolkata', winter)).toBe('Kolkata, Asia (UTC+05:30)');
    expect(timeZoneLabel('UTC', winter)).toBe('UTC (UTC+00:00)');
    const options = timeZoneOptions(winter);
    expect(options.some((o) => o.value === NY)).toBe(true);
    expect(options.some((o) => o.value === 'UTC')).toBe(true);
  });
});
