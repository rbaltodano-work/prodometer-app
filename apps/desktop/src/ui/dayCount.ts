// Counting the days in a range, for the range picker's footer. Days are whole numbers of
// days since 1970-01-01 (a Thursday), as the picker keeps them; both ends count.

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/**
 * A range's length as whole weeks and the days left over, both ends counted. Up to a week it
 * is days only; "2 weeks" is weeks with no days.
 */
export function rangeParts(first: number, last: number): { weeks: number; days: number } {
  const days = Math.abs(last - first) + 1;
  return days <= 7 ? { weeks: 0, days } : { weeks: Math.floor(days / 7), days: days % 7 };
}

export const dayWord = (n: number) => (n === 1 ? "Day" : "Days");
export const weekWord = (n: number) => (n === 1 ? "Week" : "Weeks");
export const businessDayWord = (n: number) => (n === 1 ? "Business Day" : "Business Days");

/** "3 Days", or, past a week, "1 Week & 3 Days" ("2 Weeks" when the days come out even). */
export function rangeLength(first: number, last: number): string {
  const { weeks, days } = rangeParts(first, last);
  if (weeks === 0) return plural(days, "Day", "Days");
  const w = plural(weeks, "Week", "Weeks");
  return days === 0 ? w : `${w} & ${plural(days, "Day", "Days")}`;
}

/** Monday to Friday, both ends counted. */
export function businessDays(first: number, last: number): number {
  const a = Math.min(first, last);
  const days = Math.abs(last - first) + 1;
  let count = Math.floor(days / 7) * 5;
  for (let d = a + days - (days % 7); d < a + days; d++) {
    const weekday = (((d + 4) % 7) + 7) % 7; // 0 is Sunday
    if (weekday !== 0 && weekday !== 6) count++;
  }
  return count;
}

export const businessDaysLabel = (first: number, last: number) =>
  `or ${plural(businessDays(first, last), "Business Day", "Business Days")}`;
