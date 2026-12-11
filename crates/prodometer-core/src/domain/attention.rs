//! Deterministic "what needs attention" ranking for the Priorities widget.
//!
//! No model is involved. Each reason a task needs attention carries a fixed weight; a
//! task's score is the sum of its reasons, and the reasons are returned alongside the
//! score so the UI can show why a task is listed.

use std::cmp::Ordering;

use super::date::Date;
use super::task::{Priority, TaskStatus};

/// Tasks due within this many days count as "due soon".
pub const DUE_SOON_DAYS: i64 = 7;

#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum AttentionReason {
    /// Waiting for the human to review. Weight 50.
    AwaitingReview,
    /// Marked blocked. Weight 45.
    Blocked,
    /// Past its due date. Weight 40, plus 1 per day overdue up to 20.
    Overdue { days: i64 },
    /// Priority is Urgent. Weight 35.
    Urgent,
    /// Due today or within [`DUE_SOON_DAYS`]. Weight 25 minus 2 per day remaining.
    DueSoon { days: i64 },
    /// Priority is High. Weight 15.
    HighPriority,
}

impl AttentionReason {
    pub fn weight(self) -> u32 {
        match self {
            Self::AwaitingReview => 50,
            Self::Blocked => 45,
            Self::Overdue { days } => 40 + u32::try_from(days.clamp(0, 20)).unwrap_or(0),
            Self::Urgent => 35,
            Self::DueSoon { days } => 25 - 2 * u32::try_from(days.clamp(0, DUE_SOON_DAYS)).unwrap_or(0),
            Self::HighPriority => 15,
        }
    }
}

/// The facts about a task that ranking needs.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct AttentionInput {
    pub status: TaskStatus,
    pub priority: Priority,
    pub due_date: Option<Date>,
    pub is_blocked: bool,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Attention {
    pub score: u32,
    /// Heaviest reason first.
    pub reasons: Vec<AttentionReason>,
}

/// Returns `None` when the task needs no attention: it is done, or nothing about it is
/// pressing.
pub fn assess(task: &AttentionInput, today: Date) -> Option<Attention> {
    if task.status == TaskStatus::Done {
        return None;
    }
    let mut reasons = Vec::new();
    if task.status == TaskStatus::InReview {
        reasons.push(AttentionReason::AwaitingReview);
    }
    if task.is_blocked {
        reasons.push(AttentionReason::Blocked);
    }
    if let Some(due) = task.due_date {
        let days = today.days_until(due);
        if days < 0 {
            reasons.push(AttentionReason::Overdue { days: -days });
        } else if days <= DUE_SOON_DAYS {
            reasons.push(AttentionReason::DueSoon { days });
        }
    }
    match task.priority {
        Priority::Urgent => reasons.push(AttentionReason::Urgent),
        Priority::High => reasons.push(AttentionReason::HighPriority),
        Priority::Medium | Priority::Low => {}
    }
    if reasons.is_empty() {
        return None;
    }
    reasons.sort_by_key(|r| std::cmp::Reverse(r.weight()));
    let score = reasons.iter().map(|r| r.weight()).sum();
    Some(Attention { score, reasons })
}

/// Ordering for the Priorities list: highest score first, then the earlier due date,
/// then the higher priority. Callers break remaining ties by board rank.
pub fn compare(a: (&Attention, &AttentionInput), b: (&Attention, &AttentionInput)) -> Ordering {
    b.0.score
        .cmp(&a.0.score)
        .then_with(|| match (a.1.due_date, b.1.due_date) {
            (Some(x), Some(y)) => x.cmp(&y),
            (Some(_), None) => Ordering::Less,
            (None, Some(_)) => Ordering::Greater,
            (None, None) => Ordering::Equal,
        })
        .then_with(|| b.1.priority.cmp(&a.1.priority))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn today() -> Date {
        Date::parse("2026-12-09").unwrap()
    }

    fn input(status: TaskStatus, priority: Priority, due: Option<&str>, blocked: bool) -> AttentionInput {
        AttentionInput {
            status,
            priority,
            due_date: due.map(|d| Date::parse(d).unwrap()),
            is_blocked: blocked,
        }
    }

    #[test]
    fn quiet_and_finished_tasks_need_no_attention() {
        assert_eq!(assess(&input(TaskStatus::Todo, Priority::Medium, None, false), today()), None);
        assert_eq!(assess(&input(TaskStatus::Todo, Priority::Low, Some("2027-06-01"), false), today()), None);
        assert_eq!(
            assess(&input(TaskStatus::Done, Priority::Urgent, Some("2026-01-01"), true), today()),
            None
        );
    }

    #[test]
    fn reasons_are_listed_heaviest_first_and_summed() {
        let a =
            assess(&input(TaskStatus::InReview, Priority::High, Some("2026-12-05"), true), today()).unwrap();
        assert_eq!(
            a.reasons,
            vec![
                AttentionReason::AwaitingReview,
                AttentionReason::Blocked,
                AttentionReason::Overdue { days: 4 },
                AttentionReason::HighPriority,
            ]
        );
        assert_eq!(a.score, 50 + 45 + 44 + 15);
    }

    #[test]
    fn due_dates_are_classified_by_distance() {
        let reason = |due: &str| {
            assess(&input(TaskStatus::Todo, Priority::Low, Some(due), false), today()).map(|a| a.reasons[0])
        };
        assert_eq!(reason("2026-12-09"), Some(AttentionReason::DueSoon { days: 0 }));
        assert_eq!(reason("2026-12-16"), Some(AttentionReason::DueSoon { days: 7 }));
        assert_eq!(reason("2026-12-17"), None);
        assert_eq!(reason("2026-12-08"), Some(AttentionReason::Overdue { days: 1 }));
    }

    #[test]
    fn weights_are_bounded() {
        assert_eq!(AttentionReason::Overdue { days: 400 }.weight(), 60);
        assert_eq!(AttentionReason::DueSoon { days: 0 }.weight(), 25);
        assert_eq!(AttentionReason::DueSoon { days: 7 }.weight(), 11);
        assert!(AttentionReason::DueSoon { days: 7 }.weight() > 0);
    }

    #[test]
    fn ordering_is_score_then_due_date_then_priority() {
        let rank = |i: &AttentionInput| (assess(i, today()).unwrap(), *i);
        let review = rank(&input(TaskStatus::InReview, Priority::Low, None, false));
        let urgent = rank(&input(TaskStatus::Todo, Priority::Urgent, None, false));
        let urgent_due_later = rank(&input(TaskStatus::Todo, Priority::Urgent, Some("2027-03-01"), false));
        assert_eq!(compare((&review.0, &review.1), (&urgent.0, &urgent.1)), Ordering::Less);
        // Same score: the one with a due date comes first.
        assert_eq!(urgent.0.score, urgent_due_later.0.score);
        assert_eq!(
            compare((&urgent_due_later.0, &urgent_due_later.1), (&urgent.0, &urgent.1)),
            Ordering::Less
        );
    }
}
