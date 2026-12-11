//! Progress reports: what the person did between two dates.
//!
//! A report covers only the person's own actions, read from the activity history. The
//! adapter turns the chosen calendar dates into a span of time using the person's time
//! zone (the core has none of its own) and passes both: the dates are what the report
//! shows, the span is what it counts. A span that runs into the future stops at now.
//!
//! What counts is decided here, so the browser stand-in (`rules.ts`) and the service agree:
//! a task counts once the person completed it (moved it to Done, or approved it from
//! review) inside the span, a milestone once the person marked it complete. Things deleted
//! since are left out by the service; archived projects still count.

use super::actor::Actor;
use super::date::Date;
use super::error::RuleViolation;

pub fn check_access(actor: &Actor) -> Result<(), RuleViolation> {
    actor.require_human("making a progress report")
}

/// The dates a report shows and the span of time it counts, both ends included.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Period {
    pub start: String,
    pub end: String,
    pub from: i64,
    pub to: i64,
}

/// Checks a requested period. `from` and `to` are unix milliseconds, both included; `to`
/// is brought back to `now` when it is later, so a range ending today runs to the minute.
pub fn check_period(start: &str, end: &str, from: i64, to: i64, now: i64) -> Result<Period, RuleViolation> {
    let first =
        Date::parse(start).ok_or_else(|| RuleViolation::invalid_input("start", "Choose a start date."))?;
    let last = Date::parse(end).ok_or_else(|| RuleViolation::invalid_input("end", "Choose an end date."))?;
    if last < first {
        return Err(RuleViolation::invalid_input("end", "The end date is before the start date."));
    }
    if from > to {
        return Err(RuleViolation::invalid_input("end", "The end of the range is before its start."));
    }
    if from > now {
        return Err(RuleViolation::invalid_input("start", "The range starts in the future."));
    }
    Ok(Period { start: first.to_string(), end: last.to_string(), from, to: to.min(now) })
}

/// Work counted in a report but not listed item by item.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, PartialOrd, Ord, serde::Serialize)]
#[serde(rename_all = "snake_case")]
pub enum OtherWork {
    TasksCreated,
    ContextEdited,
    ProposalsDecided,
    RequestsRecorded,
}

impl OtherWork {
    pub const ALL: [OtherWork; 4] =
        [Self::TasksCreated, Self::ContextEdited, Self::ProposalsDecided, Self::RequestsRecorded];

    pub fn as_str(self) -> &'static str {
        match self {
            Self::TasksCreated => "tasks_created",
            Self::ContextEdited => "context_edited",
            Self::ProposalsDecided => "proposals_decided",
            Self::RequestsRecorded => "requests_recorded",
        }
    }
}

/// What one entry in the activity history means for a report.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Counted {
    TaskCompleted,
    MilestoneCompleted,
    Other(OtherWork),
}

/// How an entry of the person's own activity counts, by its type; `None` for entries a
/// report does not count (status changes, blocking, reopening and the like).
pub fn classify(event_type: &str) -> Option<Counted> {
    Some(match event_type {
        "task.completed" | "task.approved" => Counted::TaskCompleted,
        "milestone.completed" => Counted::MilestoneCompleted,
        "task.created" => Counted::Other(OtherWork::TasksCreated),
        "context.created" | "context.updated" | "context.document_added" | "context.document_saved" => {
            Counted::Other(OtherWork::ContextEdited)
        }
        "context.proposal_approved" | "context.proposal_rejected" => {
            Counted::Other(OtherWork::ProposalsDecided)
        }
        "communication.recorded" => Counted::Other(OtherWork::RequestsRecorded),
        _ => return None,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::domain::actor::test_support::standard_agent;

    const NOW: i64 = 1_765_000_000_000;

    #[test]
    fn only_the_human_makes_reports() {
        assert!(check_access(&Actor::Human).is_ok());
        assert_eq!(check_access(&standard_agent("session-1")).unwrap_err().code(), "forbidden");
    }

    #[test]
    fn a_period_keeps_its_dates_and_stops_at_now() {
        let period = check_period("2025-12-01", "2025-12-31", NOW - 1_000, NOW + 50_000, NOW).unwrap();
        assert_eq!(period.start, "2025-12-01");
        assert_eq!(period.end, "2025-12-31");
        assert_eq!(period.from, NOW - 1_000);
        assert_eq!(period.to, NOW);
        let past = check_period("2025-11-01", "2025-11-01", 10, 20, NOW).unwrap();
        assert_eq!(past.to, 20);
    }

    #[test]
    fn bad_periods_are_refused_with_the_field_to_fix() {
        let field = |r: Result<Period, RuleViolation>| match r.unwrap_err() {
            RuleViolation::InvalidInput { field, .. } => field,
            other => panic!("unexpected {other:?}"),
        };
        assert_eq!(field(check_period("", "2025-12-01", 0, 1, NOW)), "start");
        assert_eq!(field(check_period("2025-12-01", "2025-13-01", 0, 1, NOW)), "end");
        assert_eq!(field(check_period("2025-12-02", "2025-12-01", 0, 1, NOW)), "end");
        assert_eq!(field(check_period("2025-12-01", "2025-12-01", 5, 4, NOW)), "end");
        assert_eq!(field(check_period("2025-12-01", "2025-12-01", NOW + 1, NOW + 2, NOW)), "start");
    }

    #[test]
    fn entries_are_classified_by_type() {
        assert_eq!(classify("task.completed"), Some(Counted::TaskCompleted));
        assert_eq!(classify("task.approved"), Some(Counted::TaskCompleted));
        assert_eq!(classify("milestone.completed"), Some(Counted::MilestoneCompleted));
        assert_eq!(classify("context.document_saved"), Some(Counted::Other(OtherWork::ContextEdited)));
        assert_eq!(classify("communication.recorded"), Some(Counted::Other(OtherWork::RequestsRecorded)));
        assert_eq!(classify("task.status_changed"), None);
        assert_eq!(classify("milestone.reopened"), None);
        assert_eq!(classify("task.changes_requested"), None);
    }
}
