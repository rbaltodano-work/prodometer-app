//! Agent session state.
//!
//! Prodometer only knows what an agent has reported. A session that has gone quiet is shown
//! as stale rather than as whatever it last claimed to be doing.

/// What the agent last said about itself.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum ReportedStatus {
    Idle,
    Working,
    Blocked,
    AwaitingReview,
    Completed,
}

impl ReportedStatus {
    pub const ALL: [ReportedStatus; 5] =
        [Self::Idle, Self::Working, Self::Blocked, Self::AwaitingReview, Self::Completed];

    pub fn as_str(self) -> &'static str {
        match self {
            Self::Idle => "idle",
            Self::Working => "working",
            Self::Blocked => "blocked",
            Self::AwaitingReview => "awaiting_review",
            Self::Completed => "completed",
        }
    }

    pub fn parse(text: &str) -> Option<Self> {
        Self::ALL.into_iter().find(|s| s.as_str() == text)
    }
}

/// What Prodometer shows for a session.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, serde::Serialize)]
#[serde(rename_all = "snake_case")]
pub enum SessionState {
    Idle,
    Working,
    Blocked,
    AwaitingReview,
    Completed,
    /// No report within the staleness threshold. The agent may have stopped, crashed or
    /// lost its connection; Prodometer cannot tell which.
    Stale,
    /// The session was ended, by the agent or by the human.
    Ended,
}

impl SessionState {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Idle => "idle",
            Self::Working => "working",
            Self::Blocked => "blocked",
            Self::AwaitingReview => "awaiting_review",
            Self::Completed => "completed",
            Self::Stale => "stale",
            Self::Ended => "ended",
        }
    }

    /// Counted in "active agents" summaries. A stale session is never counted as active.
    pub fn is_active(self) -> bool {
        matches!(self, Self::Working | Self::Blocked | Self::AwaitingReview)
    }
}

pub const DEFAULT_STALE_AFTER_MILLIS: i64 = 15 * 60 * 1000;

/// Derives the displayed state from what was reported and when.
///
/// `Completed` and `AwaitingReview` do not go stale: an agent that has handed its work
/// over is expected to fall silent.
pub fn derive_state(
    reported: ReportedStatus,
    last_seen_at: i64,
    ended_at: Option<i64>,
    now: i64,
    stale_after_millis: i64,
) -> SessionState {
    if ended_at.is_some() {
        return SessionState::Ended;
    }
    let quiet_for = now.saturating_sub(last_seen_at);
    let expects_reports =
        matches!(reported, ReportedStatus::Idle | ReportedStatus::Working | ReportedStatus::Blocked);
    if expects_reports && quiet_for > stale_after_millis {
        return SessionState::Stale;
    }
    match reported {
        ReportedStatus::Idle => SessionState::Idle,
        ReportedStatus::Working => SessionState::Working,
        ReportedStatus::Blocked => SessionState::Blocked,
        ReportedStatus::AwaitingReview => SessionState::AwaitingReview,
        ReportedStatus::Completed => SessionState::Completed,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const T0: i64 = 1_800_000_000_000;
    const LIMIT: i64 = DEFAULT_STALE_AFTER_MILLIS;

    #[test]
    fn a_recent_report_is_shown_as_reported() {
        for reported in ReportedStatus::ALL {
            let state = derive_state(reported, T0, None, T0 + LIMIT, LIMIT);
            assert_eq!(state.as_str(), reported.as_str());
        }
    }

    #[test]
    fn a_quiet_working_session_becomes_stale_not_working() {
        for reported in [ReportedStatus::Idle, ReportedStatus::Working, ReportedStatus::Blocked] {
            let state = derive_state(reported, T0, None, T0 + LIMIT + 1, LIMIT);
            assert_eq!(state, SessionState::Stale);
            assert!(!state.is_active());
        }
    }

    #[test]
    fn handed_over_work_does_not_go_stale() {
        let later = T0 + LIMIT * 100;
        assert_eq!(
            derive_state(ReportedStatus::AwaitingReview, T0, None, later, LIMIT),
            SessionState::AwaitingReview
        );
        assert_eq!(derive_state(ReportedStatus::Completed, T0, None, later, LIMIT), SessionState::Completed);
    }

    #[test]
    fn an_ended_session_is_ended_whatever_it_reported() {
        assert_eq!(
            derive_state(ReportedStatus::Working, T0, Some(T0 + 1), T0 + 2, LIMIT),
            SessionState::Ended
        );
    }

    #[test]
    fn a_clock_that_moved_backwards_does_not_overflow_or_mark_stale() {
        assert_eq!(derive_state(ReportedStatus::Working, T0, None, T0 - 5_000, LIMIT), SessionState::Working);
        assert_eq!(
            derive_state(ReportedStatus::Working, i64::MAX, None, i64::MIN, LIMIT),
            SessionState::Working
        );
    }

    #[test]
    fn only_live_states_count_as_active() {
        assert!(SessionState::Working.is_active());
        assert!(SessionState::Blocked.is_active());
        assert!(SessionState::AwaitingReview.is_active());
        for state in [SessionState::Idle, SessionState::Completed, SessionState::Stale, SessionState::Ended] {
            assert!(!state.is_active());
        }
    }
}
