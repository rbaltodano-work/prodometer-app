//! Board ordering keys.
//!
//! A task's position in a column is a short string that sorts bytewise. Moving a task
//! writes one new key between its new neighbours; no other row changes.
//!
//! Keys use the alphabet `0-9A-Za-z`, which is ascending in ASCII, so SQLite's default
//! BINARY collation orders them correctly. A key never ends in `'0'`, the smallest digit,
//! which guarantees there is always room for another key below it.

use super::error::RuleViolation;

const DIGITS: &[u8; 62] = b"0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz";
const BASE: usize = DIGITS.len();

fn digit_value(byte: u8) -> Option<usize> {
    match byte {
        b'0'..=b'9' => Some(usize::from(byte - b'0')),
        b'A'..=b'Z' => Some(usize::from(byte - b'A') + 10),
        b'a'..=b'z' => Some(usize::from(byte - b'a') + 36),
        _ => None,
    }
}

pub fn is_valid(key: &str) -> bool {
    !key.is_empty() && !key.ends_with('0') && key.bytes().all(|b| digit_value(b).is_some())
}

fn validate(field: &'static str, key: Option<&str>) -> Result<(), RuleViolation> {
    match key {
        Some(k) if !is_valid(k) => Err(RuleViolation::invalid_input(field, "not a valid ordering key")),
        _ => Ok(()),
    }
}

/// Returns a key that sorts strictly between `before` and `after`.
///
/// `None` for `before` means "at the start of the column"; `None` for `after` means "at
/// the end". With both `None` the column is empty.
pub fn between(before: Option<&str>, after: Option<&str>) -> Result<String, RuleViolation> {
    validate("before", before)?;
    validate("after", after)?;
    if let (Some(lo), Some(hi)) = (before, after) {
        if lo >= hi {
            return Err(RuleViolation::invalid_input("after", "must sort after `before`"));
        }
    }
    let key = midpoint(before.unwrap_or("").as_bytes(), after.map(str::as_bytes));
    Ok(String::from_utf8(key).expect("ordering keys are ASCII"))
}

/// `lo` is a valid key or empty (meaning the lowest possible position); `hi` is a valid
/// key greater than `lo`, or `None` (meaning no upper bound).
fn midpoint(lo: &[u8], hi: Option<&[u8]>) -> Vec<u8> {
    if let Some(hi) = hi {
        // Carry over the shared prefix, treating `lo` as padded with the smallest digit.
        let shared =
            hi.iter().enumerate().take_while(|&(i, &b)| lo.get(i).copied().unwrap_or(DIGITS[0]) == b).count();
        if shared > 0 {
            let mut key = hi[..shared].to_vec();
            let lo_rest = lo.get(shared..).unwrap_or(&[]);
            let hi_rest = &hi[shared..];
            key.extend(midpoint(lo_rest, if hi_rest.is_empty() { None } else { Some(hi_rest) }));
            return key;
        }
    }

    let lo_digit = lo.first().and_then(|&b| digit_value(b)).unwrap_or(0);
    let hi_digit = hi.and_then(|h| h.first()).and_then(|&b| digit_value(b)).unwrap_or(BASE);

    if hi_digit > lo_digit + 1 {
        // There is a digit strictly between the two leading digits.
        return vec![DIGITS[(lo_digit + hi_digit) / 2]];
    }

    // The leading digits are adjacent.
    match hi {
        // `hi` has more digits, so its first digit alone already sorts between the two.
        Some(hi) if hi.len() > 1 => vec![hi[0]],
        // Otherwise keep `lo`'s leading digit and find room after the rest of `lo`.
        _ => {
            let mut key = vec![DIGITS[lo_digit]];
            key.extend(midpoint(lo.get(1..).unwrap_or(&[]), None));
            key
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn mid(before: Option<&str>, after: Option<&str>) -> String {
        let key = between(before, after).expect("valid neighbours");
        assert!(is_valid(&key), "{key} should be valid");
        if let Some(lo) = before {
            assert!(lo < key.as_str(), "{lo} < {key}");
        }
        if let Some(hi) = after {
            assert!(key.as_str() < hi, "{key} < {hi}");
        }
        key
    }

    #[test]
    fn first_key_sits_in_the_middle() {
        assert_eq!(mid(None, None), "V");
    }

    #[test]
    fn keys_fit_between_any_neighbours() {
        mid(Some("V"), None);
        mid(None, Some("V"));
        mid(Some("A"), Some("B"));
        mid(Some("A"), Some("A1"));
        mid(Some("A"), Some("A01"));
        mid(Some("Az"), Some("B"));
        mid(Some("zz"), None);
        mid(None, Some("1"));
        mid(None, Some("01"));
        mid(Some("A1"), Some("A2"));
        mid(Some("A"), Some("B1"));
    }

    #[test]
    fn repeated_insertion_at_either_end_stays_ordered() {
        let mut last = mid(None, None);
        for _ in 0..200 {
            let next = mid(Some(&last), None);
            last = next;
        }
        let mut first = mid(None, None);
        for _ in 0..200 {
            let next = mid(None, Some(&first));
            first = next;
        }
    }

    #[test]
    fn repeated_insertion_into_the_same_gap_stays_ordered() {
        let lo = mid(None, None);
        let mut hi = mid(Some(&lo), None);
        for _ in 0..200 {
            hi = mid(Some(&lo), Some(&hi));
        }
        let hi_fixed = mid(Some(&lo), None);
        let mut low = lo;
        for _ in 0..200 {
            low = mid(Some(&low), Some(&hi_fixed));
        }
    }

    #[test]
    fn invalid_neighbours_are_rejected() {
        assert!(between(Some("B"), Some("A")).is_err());
        assert!(between(Some("A"), Some("A")).is_err());
        assert!(between(Some("A0"), None).is_err());
        assert!(between(Some(""), None).is_err());
        assert!(between(None, Some("a-b")).is_err());
    }
}
