use std::fmt;

/// A calendar date without a time zone, stored as `YYYY-MM-DD`.
///
/// Field order gives the derived ordering its meaning: earlier dates compare as smaller.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash)]
pub struct Date {
    year: i32,
    month: u8,
    day: u8,
}

const MILLIS_PER_DAY: i64 = 86_400_000;

impl Date {
    pub fn new(year: i32, month: u8, day: u8) -> Option<Self> {
        if !(1..=9999).contains(&year) || !(1..=12).contains(&month) {
            return None;
        }
        if day == 0 || day > days_in_month(year, month) {
            return None;
        }
        Some(Self { year, month, day })
    }

    /// Parses strict `YYYY-MM-DD`. Anything else, including a valid date in another
    /// format, is `None`.
    pub fn parse(text: &str) -> Option<Self> {
        let bytes = text.as_bytes();
        if bytes.len() != 10 || bytes[4] != b'-' || bytes[7] != b'-' {
            return None;
        }
        let digits = |range: std::ops::Range<usize>| -> Option<u32> {
            let mut value = 0u32;
            for &b in &bytes[range] {
                if !b.is_ascii_digit() {
                    return None;
                }
                value = value * 10 + u32::from(b - b'0');
            }
            Some(value)
        };
        let year = i32::try_from(digits(0..4)?).ok()?;
        let month = u8::try_from(digits(5..7)?).ok()?;
        let day = u8::try_from(digits(8..10)?).ok()?;
        Self::new(year, month, day)
    }

    pub fn year(self) -> i32 {
        self.year
    }

    pub fn month(self) -> u8 {
        self.month
    }

    pub fn day(self) -> u8 {
        self.day
    }

    /// Days since 1970-01-01 in the proleptic Gregorian calendar.
    pub fn days_since_epoch(self) -> i64 {
        let m = i64::from(self.month);
        let d = i64::from(self.day);
        let y = i64::from(self.year) - i64::from(m <= 2);
        let era = y.div_euclid(400);
        let year_of_era = y.rem_euclid(400);
        let shifted_month = if m > 2 { m - 3 } else { m + 9 };
        let day_of_year = (153 * shifted_month + 2) / 5 + d - 1;
        let day_of_era = year_of_era * 365 + year_of_era / 4 - year_of_era / 100 + day_of_year;
        era * 146_097 + day_of_era - 719_468
    }

    /// Inverse of [`Date::days_since_epoch`]. `None` when the result is outside years 1–9999.
    pub fn from_days_since_epoch(days: i64) -> Option<Self> {
        let z = days.checked_add(719_468)?;
        let era = z.div_euclid(146_097);
        let day_of_era = z.rem_euclid(146_097);
        let year_of_era =
            (day_of_era - day_of_era / 1_460 + day_of_era / 36_524 - day_of_era / 146_096) / 365;
        let day_of_year = day_of_era - (365 * year_of_era + year_of_era / 4 - year_of_era / 100);
        let shifted_month = (5 * day_of_year + 2) / 153;
        let day = day_of_year - (153 * shifted_month + 2) / 5 + 1;
        let month = if shifted_month < 10 { shifted_month + 3 } else { shifted_month - 9 };
        let year = year_of_era + era * 400 + i64::from(month <= 2);
        Self::new(i32::try_from(year).ok()?, u8::try_from(month).ok()?, u8::try_from(day).ok()?)
    }

    /// The UTC calendar date of a unix timestamp in milliseconds.
    pub fn from_unix_millis_utc(millis: i64) -> Option<Self> {
        Self::from_days_since_epoch(millis.div_euclid(MILLIS_PER_DAY))
    }

    /// Whole days from `self` to `other`; negative when `other` is earlier.
    pub fn days_until(self, other: Date) -> i64 {
        other.days_since_epoch() - self.days_since_epoch()
    }

    pub fn next_day(self) -> Option<Self> {
        Self::from_days_since_epoch(self.days_since_epoch() + 1)
    }

    /// The date `months` calendar months later. When the target month is shorter, the day
    /// is clamped to its last day (31 January plus one month is 28 or 29 February).
    pub fn plus_months(self, months: u32) -> Option<Self> {
        let zero_based = i64::from(self.month) - 1 + i64::from(months);
        let year = i64::from(self.year) + zero_based / 12;
        let month = u8::try_from(zero_based % 12 + 1).ok()?;
        let year = i32::try_from(year).ok()?;
        if !(1..=9999).contains(&year) {
            return None;
        }
        Self::new(year, month, self.day.min(days_in_month(year, month)))
    }

    /// Whole calendar months from `self` up to but not including `end_exclusive`.
    /// A partial trailing month does not count. Zero when `end_exclusive` is not later.
    pub fn whole_months_until(self, end_exclusive: Date) -> u32 {
        if end_exclusive <= self {
            return 0;
        }
        let mut months =
            (end_exclusive.year - self.year) * 12 + (i32::from(end_exclusive.month) - i32::from(self.month));
        if end_exclusive.day < self.day {
            months -= 1;
        }
        u32::try_from(months.max(0)).unwrap_or(0)
    }
}

impl fmt::Display for Date {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "{:04}-{:02}-{:02}", self.year, self.month, self.day)
    }
}

fn is_leap_year(year: i32) -> bool {
    (year % 4 == 0 && year % 100 != 0) || year % 400 == 0
}

fn days_in_month(year: i32, month: u8) -> u8 {
    match month {
        1 | 3 | 5 | 7 | 8 | 10 | 12 => 31,
        4 | 6 | 9 | 11 => 30,
        2 if is_leap_year(year) => 29,
        2 => 28,
        _ => 0,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn d(text: &str) -> Date {
        Date::parse(text).expect("valid test date")
    }

    #[test]
    fn parses_only_strict_iso_dates() {
        assert_eq!(d("2026-12-09"), Date::new(2026, 12, 9).unwrap());
        for bad in [
            "2026-2-31",
            "2026-02-30",
            "2026-13-01",
            "2026/12/09",
            "20261209",
            "",
            "2026-12-09T00:00",
            "abcd-ef-gh",
            "0000-01-01",
        ] {
            assert_eq!(Date::parse(bad), None, "{bad} should not parse");
        }
        assert!(Date::parse("2028-02-29").is_some());
        assert!(Date::parse("2027-02-29").is_none());
    }

    #[test]
    fn epoch_days_round_trip() {
        assert_eq!(d("1970-01-01").days_since_epoch(), 0);
        assert_eq!(d("1970-01-02").days_since_epoch(), 1);
        assert_eq!(d("1969-12-31").days_since_epoch(), -1);
        assert_eq!(d("2000-03-01").days_since_epoch(), 11_017);
        for text in ["1999-12-31", "2000-02-29", "2026-12-09", "2100-03-01", "0001-01-01", "9999-12-31"] {
            let date = d(text);
            assert_eq!(Date::from_days_since_epoch(date.days_since_epoch()), Some(date));
            assert_eq!(date.to_string(), text);
        }
    }

    #[test]
    fn converts_timestamps_to_utc_dates() {
        assert_eq!(Date::from_unix_millis_utc(0), Some(d("1970-01-01")));
        assert_eq!(Date::from_unix_millis_utc(86_399_999), Some(d("1970-01-01")));
        assert_eq!(Date::from_unix_millis_utc(86_400_000), Some(d("1970-01-02")));
        assert_eq!(Date::from_unix_millis_utc(-1), Some(d("1969-12-31")));
    }

    #[test]
    fn counts_days_and_whole_months() {
        assert_eq!(d("2026-12-09").days_until(d("2026-12-16")), 7);
        assert_eq!(d("2026-12-09").days_until(d("2026-12-01")), -8);
        assert_eq!(d("2026-01-01").whole_months_until(d("2027-01-01")), 12);
        assert_eq!(d("2026-01-15").whole_months_until(d("2026-03-14")), 1);
        assert_eq!(d("2026-01-15").whole_months_until(d("2026-03-15")), 2);
        assert_eq!(d("2026-03-01").whole_months_until(d("2026-01-01")), 0);
    }

    #[test]
    fn adds_months_with_day_clamping() {
        assert_eq!(d("2026-01-15").plus_months(0), Some(d("2026-01-15")));
        assert_eq!(d("2026-01-15").plus_months(11), Some(d("2026-12-15")));
        assert_eq!(d("2026-01-15").plus_months(12), Some(d("2027-01-15")));
        assert_eq!(d("2026-01-31").plus_months(1), Some(d("2026-02-28")));
        assert_eq!(d("2028-01-31").plus_months(1), Some(d("2028-02-29")));
        assert_eq!(d("2028-02-29").plus_months(12), Some(d("2029-02-28")));
        assert_eq!(d("9999-12-01").plus_months(1), None);
    }

    #[test]
    fn orders_chronologically() {
        assert!(d("2026-12-09") < d("2027-01-01"));
        assert!(d("2026-02-28") < d("2026-03-01"));
    }
}
