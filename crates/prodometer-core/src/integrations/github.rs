//! Reads a pull request's state and checks with the GitHub CLI (`gh`), only after the person
//! has turned it on in Settings.
//!
//! Prodometer holds no GitHub token: `gh` signs in with its own credential, which it keeps in
//! the OS credential store. Only `gh pr view` runs, with an argument array, prompts off and
//! the address rebuilt from its checked parts, so nothing in a link can become an option.
//! Read-only: nothing is approved, merged, commented or pushed. Never stored.

use std::time::Duration;

use serde::Serialize;
use serde_json::Value;

use super::process::{self, RunError};

const TIMEOUT: Duration = Duration::from_secs(20);
const MAX_OUTPUT: usize = 2 * 1024 * 1024;
const FIELDS: &str = "number,title,state,isDraft,reviewDecision,statusCheckRollup,url";

#[derive(Debug, Clone, Default, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct CheckCounts {
    pub passed: u32,
    pub failed: u32,
    pub pending: u32,
    pub skipped: u32,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct PullRequestStatus {
    pub url: String,
    /// ok, off, not_github, gh_missing, signed_out, unavailable or error.
    pub state: &'static str,
    pub message: Option<String>,
    pub checked_at: i64,
    pub number: Option<u64>,
    pub title: Option<String>,
    /// open, closed or merged.
    pub pr_state: Option<String>,
    pub is_draft: bool,
    /// approved, changes_requested or review_required; null when the repository asks for none.
    pub review_decision: Option<String>,
    pub checks: CheckCounts,
    /// Names of the checks that failed, at most ten.
    pub failing_checks: Vec<String>,
}

impl PullRequestStatus {
    pub fn unread(url: &str, state: &'static str, message: impl Into<String>, checked_at: i64) -> Self {
        Self {
            url: url.to_owned(),
            state,
            message: Some(message.into()),
            checked_at,
            number: None,
            title: None,
            pr_state: None,
            is_draft: false,
            review_decision: None,
            checks: CheckCounts::default(),
            failing_checks: Vec::new(),
        }
    }
}

/// `https://<host>/<owner>/<repo>/pull/<number>`, rebuilt from its parts, when `url` is the
/// address of a pull request (anything after the number, such as `/files`, is dropped).
pub fn pull_request_address(url: &str) -> Option<String> {
    let rest = url.trim().strip_prefix("https://")?;
    let mut parts = rest.split(['/', '?', '#']);
    let (host, owner, repo, pull, number) =
        (parts.next()?, parts.next()?, parts.next()?, parts.next()?, parts.next()?);
    let host_ok =
        !host.is_empty() && host.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'.' || b == b'-');
    let name_ok = |s: &str| {
        !s.is_empty()
            && !s.starts_with('-')
            && s.bytes().all(|b| b.is_ascii_alphanumeric() || b"._-".contains(&b))
    };
    let number_ok = !number.is_empty() && number.len() <= 10 && number.bytes().all(|b| b.is_ascii_digit());
    (host_ok && name_ok(owner) && name_ok(repo) && pull == "pull" && number_ok)
        .then(|| format!("https://{host}/{owner}/{repo}/pull/{number}"))
}

/// The installed `gh`'s version, such as "2.81.0", or `None` when there is none.
pub fn gh_version() -> Option<String> {
    let out = gh(&["--version"]).ok()?;
    out.split_whitespace().find(|w| w.chars().next().is_some_and(|c| c.is_ascii_digit())).map(str::to_owned)
}

fn gh(args: &[&str]) -> Result<String, RunError> {
    process::run(
        "gh",
        args,
        &std::env::temp_dir(),
        &[
            ("GH_PROMPT_DISABLED", "1"),
            ("GH_NO_UPDATE_NOTIFIER", "1"),
            ("GH_SPINNER_DISABLED", "1"),
            ("NO_COLOR", "1"),
            ("LC_ALL", "C"),
        ],
        TIMEOUT,
        MAX_OUTPUT,
    )
}

/// What GitHub says about the pull request at `url` now. Never fails; `state` says what was
/// found.
pub fn read_pull_request(url: &str, now: i64) -> PullRequestStatus {
    let Some(address) = pull_request_address(url) else {
        return PullRequestStatus::unread(
            url,
            "not_github",
            "This is not the address of a pull request, such as https://github.com/owner/repo/pull/12.",
            now,
        );
    };
    match gh(&["pr", "view", &address, "--json", FIELDS]) {
        Ok(out) => match serde_json::from_str::<Value>(&out) {
            Ok(value) => parse_pull_request(url, &value, now),
            Err(_) => PullRequestStatus::unread(
                url,
                "error",
                "The GitHub CLI gave an answer Prodometer could not read.",
                now,
            ),
        },
        Err(RunError::Missing) => PullRequestStatus::unread(
            url,
            "gh_missing",
            "The GitHub CLI (gh) is not installed on this computer, or is not on the PATH.",
            now,
        ),
        Err(RunError::TooLarge) => {
            PullRequestStatus::unread(url, "error", "GitHub's answer was too large.", now)
        }
        Err(RunError::Failed(text)) => {
            let lower = text.to_lowercase();
            if lower.contains("gh auth login")
                || lower.contains("not logged")
                || lower.contains("authentication")
            {
                PullRequestStatus::unread(
                    url,
                    "signed_out",
                    "The GitHub CLI is not signed in. Run gh auth login in a terminal.",
                    now,
                )
            } else if lower.contains("could not resolve")
                || lower.contains("dial tcp")
                || lower.contains("connect")
            {
                PullRequestStatus::unread(
                    url,
                    "unavailable",
                    "GitHub could not be reached. Check the connection and try again.",
                    now,
                )
            } else {
                PullRequestStatus::unread(url, "error", text, now)
            }
        }
    }
}

/// Reads `gh pr view --json` output.
pub fn parse_pull_request(url: &str, value: &Value, now: i64) -> PullRequestStatus {
    let text = |key: &str| value.get(key).and_then(Value::as_str).map(str::to_owned);
    let mut status = PullRequestStatus {
        url: url.to_owned(),
        state: "ok",
        message: None,
        checked_at: now,
        number: value.get("number").and_then(Value::as_u64),
        title: text("title"),
        pr_state: text("state").map(|s| s.to_lowercase()),
        is_draft: value.get("isDraft").and_then(Value::as_bool).unwrap_or(false),
        review_decision: text("reviewDecision").filter(|s| !s.is_empty()).map(|s| s.to_lowercase()),
        checks: CheckCounts::default(),
        failing_checks: Vec::new(),
    };
    for check in value.get("statusCheckRollup").and_then(Value::as_array).into_iter().flatten() {
        let field = |key: &str| check.get(key).and_then(Value::as_str).unwrap_or("").to_uppercase();
        let name =
            check.get("name").or_else(|| check.get("context")).and_then(Value::as_str).unwrap_or("A check");
        // A check run has a status and, once completed, a conclusion; a commit status has a state.
        let outcome = if check.get("__typename").and_then(Value::as_str) == Some("StatusContext") {
            field("state")
        } else if field("status") != "COMPLETED" {
            "PENDING".to_owned()
        } else {
            field("conclusion")
        };
        match outcome.as_str() {
            "SUCCESS" | "NEUTRAL" => status.checks.passed += 1,
            "SKIPPED" | "STALE" => status.checks.skipped += 1,
            "PENDING" | "EXPECTED" | "QUEUED" | "IN_PROGRESS" | "WAITING" | "REQUESTED" | "" => {
                status.checks.pending += 1
            }
            _ => {
                status.checks.failed += 1;
                if status.failing_checks.len() < 10 {
                    status.failing_checks.push(name.to_owned());
                }
            }
        }
    }
    status
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn only_a_pull_request_address_is_passed_on() {
        assert_eq!(
            pull_request_address("https://github.com/acme/atlas/pull/12/files?x=1").as_deref(),
            Some("https://github.com/acme/atlas/pull/12")
        );
        assert_eq!(
            pull_request_address("https://git.example.com/acme/atlas.web/pull/3#top").as_deref(),
            Some("https://git.example.com/acme/atlas.web/pull/3")
        );
        for bad in [
            "http://github.com/acme/atlas/pull/12",
            "https://github.com/acme/atlas/issues/12",
            "https://github.com/acme/atlas/pull/",
            "https://github.com/acme/atlas/pull/12x",
            "https://github.com/--repo/atlas/pull/1",
            "https://github.com/acme/at las/pull/1",
            "https://user@github.com/acme/atlas/pull/1",
        ] {
            assert_eq!(pull_request_address(bad), None, "{bad}");
        }
    }

    #[test]
    fn checks_are_counted_by_outcome() {
        let value = json!({
            "number": 12, "title": "Map parcels", "state": "OPEN", "isDraft": false, "reviewDecision": "REVIEW_REQUIRED",
            "statusCheckRollup": [
                { "__typename": "CheckRun", "name": "build", "status": "COMPLETED", "conclusion": "SUCCESS" },
                { "__typename": "CheckRun", "name": "lint", "status": "COMPLETED", "conclusion": "FAILURE" },
                { "__typename": "CheckRun", "name": "e2e", "status": "IN_PROGRESS", "conclusion": "" },
                { "__typename": "CheckRun", "name": "docs", "status": "COMPLETED", "conclusion": "SKIPPED" },
                { "__typename": "StatusContext", "context": "ci/legacy", "state": "ERROR" }
            ]
        });
        let status = parse_pull_request("u", &value, 7);
        assert_eq!(status.state, "ok");
        assert_eq!(status.number, Some(12));
        assert_eq!(status.pr_state.as_deref(), Some("open"));
        assert_eq!(status.review_decision.as_deref(), Some("review_required"));
        assert_eq!(status.checks, CheckCounts { passed: 1, failed: 2, pending: 1, skipped: 1 });
        assert_eq!(status.failing_checks, ["lint", "ci/legacy"]);

        let none = parse_pull_request("u", &json!({ "state": "MERGED", "reviewDecision": "" }), 7);
        assert_eq!(none.review_decision, None);
        assert_eq!(none.pr_state.as_deref(), Some("merged"));
    }

    #[test]
    fn a_link_that_is_not_a_pull_request_is_not_sent_to_gh() {
        assert_eq!(read_pull_request("https://example.com/x", 1).state, "not_github");
    }
}
