//! Validation of values supplied by a caller.
//!
//! Each function returns the normalized value or an `InvalidInput` refusal whose reason is
//! a sentence fit to show the person who typed it. The schema repeats most of these checks
//! as constraints; these exist so the refusal names the field and says what is wrong.

use super::date::Date;
use super::error::RuleViolation;

/// Trimmed text that must not be empty.
pub fn required(field: &'static str, label: &str, value: &str) -> Result<String, RuleViolation> {
    let trimmed = value.trim();
    if trimmed.is_empty() {
        return Err(RuleViolation::invalid_input(field, format!("{label} is required.")));
    }
    Ok(trimmed.to_owned())
}

/// Trimmed text where empty means "none".
pub fn optional(value: Option<&str>) -> Option<String> {
    value.map(str::trim).filter(|v| !v.is_empty()).map(str::to_owned)
}

/// A calendar date `YYYY-MM-DD`. An empty value means no date.
pub fn optional_date(
    field: &'static str,
    label: &str,
    value: Option<&str>,
) -> Result<Option<Date>, RuleViolation> {
    match value.map(str::trim) {
        None | Some("") => Ok(None),
        Some(text) => Date::parse(text)
            .map(Some)
            .ok_or_else(|| RuleViolation::invalid_input(field, format!("{label} must be a valid date."))),
    }
}

/// A project key: 2 to 8 letters or digits, starting with a letter. Lower case is accepted
/// and converted.
pub fn project_key(value: &str) -> Result<String, RuleViolation> {
    let key = value.trim().to_ascii_uppercase();
    let valid = (2..=8).contains(&key.len())
        && key.bytes().next().is_some_and(|b| b.is_ascii_uppercase())
        && key.bytes().all(|b| b.is_ascii_uppercase() || b.is_ascii_digit());
    if valid {
        Ok(key)
    } else {
        Err(RuleViolation::invalid_input(
            "key",
            "Key must be 2 to 8 letters or digits, starting with a letter.",
        ))
    }
}

pub fn percent(field: &'static str, value: Option<i64>) -> Result<Option<u8>, RuleViolation> {
    match value {
        None => Ok(None),
        Some(v) => u8::try_from(v).ok().filter(|p| *p <= 100).map(Some).ok_or_else(|| {
            RuleViolation::invalid_input(field, "Progress must be a whole number from 0 to 100.")
        }),
    }
}

pub fn weight(value: i64) -> Result<u32, RuleViolation> {
    u32::try_from(value)
        .ok()
        .filter(|w| *w >= 1)
        .ok_or_else(|| RuleViolation::invalid_input("weight", "Weight must be a whole number of 1 or more."))
}

/// A commit identifier: 7 to 64 hexadecimal characters, stored in lower case.
pub fn commit_sha(value: &str) -> Result<String, RuleViolation> {
    let sha = value.trim().to_ascii_lowercase();
    if (7..=64).contains(&sha.len()) && sha.bytes().all(|b| b.is_ascii_hexdigit()) {
        Ok(sha)
    } else {
        Err(RuleViolation::invalid_input("sha", "A commit is 7 to 64 hexadecimal characters."))
    }
}

/// An absolute `http` or `https` address with a host.
pub fn web_url(field: &'static str, value: &str) -> Result<String, RuleViolation> {
    let url = value.trim();
    let rest = url.strip_prefix("https://").or_else(|| url.strip_prefix("http://"));
    let host = rest.map(|r| r.split(['/', '?', '#']).next().unwrap_or(""));
    match host {
        Some(h) if !h.is_empty() && !url.chars().any(char::is_whitespace) => Ok(url.to_owned()),
        _ => Err(RuleViolation::invalid_input(field, "Enter the full web address of the pull request.")),
    }
}

/// A Git remote: `https://`, `http://`, `ssh://` or `git@host:path`.
pub fn remote_url(value: &str) -> Result<String, RuleViolation> {
    let url = value.trim();
    let ok =
        ["https://", "http://", "ssh://", "git@"].iter().any(|p| url.starts_with(p) && url.len() > p.len())
            && !url.chars().any(char::is_whitespace);
    if ok {
        Ok(url.to_owned())
    } else {
        Err(RuleViolation::invalid_input("remoteUrl", "Remote must be an https, ssh or git@ URL."))
    }
}

/// Parses one of a fixed set of names, refusing anything else.
pub fn one_of<T>(
    field: &'static str,
    value: &str,
    parse: impl FnOnce(&str) -> Option<T>,
) -> Result<T, RuleViolation> {
    parse(value).ok_or_else(|| RuleViolation::invalid_input(field, format!("Unknown value \"{value}\".")))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn required_text_is_trimmed_and_never_empty() {
        assert_eq!(required("name", "Name", "  Atlas ").unwrap(), "Atlas");
        let err = required("name", "Project name", "   ").unwrap_err();
        assert_eq!(err, RuleViolation::invalid_input("name", "Project name is required."));
        assert_eq!(optional(Some("  ")), None);
        assert_eq!(optional(Some(" x ")), Some("x".into()));
    }

    #[test]
    fn project_keys_are_upper_case_letters_and_digits() {
        assert_eq!(project_key(" atlas2 ").unwrap(), "ATLAS2");
        for bad in ["A", "2ATLAS", "AT-LAS", "TOOLONGKEY", ""] {
            assert!(project_key(bad).is_err(), "{bad}");
        }
    }

    #[test]
    fn dates_percentages_and_weights_are_checked() {
        assert_eq!(optional_date("d", "Due date", Some("")).unwrap(), None);
        assert!(optional_date("d", "Due date", Some("2026-02-30")).is_err());
        assert_eq!(
            optional_date("d", "Due date", Some("2026-02-28")).unwrap().unwrap().to_string(),
            "2026-02-28"
        );
        assert_eq!(percent("p", Some(100)).unwrap(), Some(100));
        assert!(percent("p", Some(101)).is_err());
        assert!(percent("p", Some(-1)).is_err());
        assert!(weight(0).is_err());
        assert_eq!(weight(3).unwrap(), 3);
    }

    #[test]
    fn links_are_checked() {
        assert_eq!(commit_sha(" ABCDEF1 ").unwrap(), "abcdef1");
        assert!(commit_sha("abc").is_err());
        assert!(commit_sha("abcdefg").is_err());
        assert!(web_url("url", "https://example.com/pr/1").is_ok());
        assert!(web_url("url", "example.com/pr/1").is_err());
        assert!(web_url("url", "https://").is_err());
        assert!(web_url("url", "javascript:alert(1)").is_err());
        assert!(remote_url("git@example.com:team/repo.git").is_ok());
        assert!(remote_url("file:///tmp/repo").is_err());
    }
}
