import { describe, expect, it } from 'vitest';
import { businessDays, businessDaysLabel, rangeLength } from './dayCount';

const day = (iso: string) => Date.UTC(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8, 10)) / 864e5;
const length = (a: string, b: string) => rangeLength(day(a), day(b));
const business = (a: string, b: string) => businessDays(day(a), day(b));

describe('counting a range', () => {
  it('says days up to a week, and weeks and days past it', () => {
    expect(length('2026-12-08', '2026-12-08')).toBe('1 Day');
    expect(length('2026-12-08', '2026-12-10')).toBe('3 Days');
    expect(length('2026-12-06', '2026-12-12')).toBe('7 Days');
    expect(length('2026-12-06', '2026-12-13')).toBe('1 Week & 1 Day');
    expect(length('2026-12-01', '2026-12-10')).toBe('1 Week & 3 Days');
    expect(length('2026-12-01', '2026-12-14')).toBe('2 Weeks');
    expect(length('2026-12-01', '2026-12-31')).toBe('4 Weeks & 3 Days');
  });

  it('counts the same whichever end comes first', () => {
    expect(length('2026-12-10', '2026-12-01')).toBe('1 Week & 3 Days');
    expect(business('2026-12-10', '2026-12-01')).toBe(8);
  });

  it('counts Monday to Friday as business days', () => {
    // December 2026: the 5th is a Saturday, the 6th a Sunday, the 7th a Monday.
    expect(business('2026-12-05', '2026-12-06')).toBe(0);
    expect(business('2026-12-07', '2026-12-07')).toBe(1);
    expect(business('2026-12-06', '2026-12-12')).toBe(5);
    expect(business('2026-12-01', '2026-12-31')).toBe(23);
    expect(business('2026-01-01', '2026-12-31')).toBe(261);
    // Before 1970, where the day numbers are negative.
    expect(business('1969-12-27', '1969-12-31')).toBe(3);
  });

  it('says "Day" for one business day', () => {
    expect(businessDaysLabel(day('2026-12-07'), day('2026-12-07'))).toBe('or 1 Business Day');
    expect(businessDaysLabel(day('2026-12-07'), day('2026-12-09'))).toBe('or 3 Business Days');
  });
});
