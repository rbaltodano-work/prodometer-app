//! Context records and proposals: who may change what.
//!
//! * Persistent context (architecture, conventions, requirements) changes only by the
//!   person's own edit or an approved proposal. Agents propose; they never write it.
//! * Working context (objectives, known bugs, coordination notes) may be written by the
//!   person and by agents whose credential may change the project.
//! * Historical records are append-only: never edited, never removed. A correction is a
//!   new record. The schema enforces this again with a trigger.
//! * Only the person decides a proposal.

use super::actor::Actor;
use super::error::RuleViolation;

#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, serde::Serialize)]
#[serde(rename_all = "snake_case")]
pub enum ContextCategory {
    Persistent,
    Working,
    Historical,
}

impl ContextCategory {
    pub const ALL: [ContextCategory; 3] = [Self::Persistent, Self::Working, Self::Historical];

    pub fn as_str(self) -> &'static str {
        match self {
            Self::Persistent => "persistent",
            Self::Working => "working",
            Self::Historical => "historical",
        }
    }

    pub fn parse(text: &str) -> Option<Self> {
        Self::ALL.into_iter().find(|c| c.as_str() == text)
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "snake_case")]
pub enum ProposalStatus {
    Pending,
    Approved,
    Rejected,
    Conflicted,
    Withdrawn,
}

impl ProposalStatus {
    pub const ALL: [ProposalStatus; 5] =
        [Self::Pending, Self::Approved, Self::Rejected, Self::Conflicted, Self::Withdrawn];

    pub fn as_str(self) -> &'static str {
        match self {
            Self::Pending => "pending",
            Self::Approved => "approved",
            Self::Rejected => "rejected",
            Self::Conflicted => "conflicted",
            Self::Withdrawn => "withdrawn",
        }
    }

    pub fn parse(text: &str) -> Option<Self> {
        Self::ALL.into_iter().find(|s| s.as_str() == text)
    }
}

/// Adding a record directly, without a proposal.
pub fn check_create(actor: &Actor, project_id: &str, category: ContextCategory) -> Result<(), RuleViolation> {
    actor.require_project_write(project_id)?;
    match category {
        ContextCategory::Persistent if !actor.is_human() => Err(RuleViolation::forbidden(
            "agents propose changes to persistent context; the person approves them in Prodometer",
        )),
        _ => Ok(()),
    }
}

/// Changing an existing record directly, without a proposal.
pub fn check_edit(actor: &Actor, project_id: &str, category: ContextCategory) -> Result<(), RuleViolation> {
    if category == ContextCategory::Historical {
        return Err(RuleViolation::invalid_state(
            "Historical records are not edited. Add a new record that corrects this one.",
        ));
    }
    check_create(actor, project_id, category)
}

pub fn check_delete(actor: &Actor, category: ContextCategory) -> Result<(), RuleViolation> {
    actor.require_human("removing context")?;
    if category == ContextCategory::Historical {
        return Err(RuleViolation::invalid_state(
            "Historical records are never removed. Add a new record that corrects this one.",
        ));
    }
    Ok(())
}

/// An agent asking for a change to persistent context. Read-only credentials may not.
pub fn check_propose(actor: &Actor, project_id: &str) -> Result<(), RuleViolation> {
    actor.require_session()?;
    actor.require_project_write(project_id)
}

pub fn check_decide(actor: &Actor, status: ProposalStatus) -> Result<(), RuleViolation> {
    actor.require_human("deciding a context proposal")?;
    if status != ProposalStatus::Pending {
        return Err(RuleViolation::invalid_state(format!("This proposal was already {}.", status.as_str())));
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::domain::actor::test_support::{agent, standard_agent};
    use crate::domain::{AgentAccess, ProjectScope};

    #[test]
    fn agents_write_working_context_but_only_propose_persistent_context() {
        let helper = standard_agent("s1");
        assert!(check_create(&helper, "p1", ContextCategory::Working).is_ok());
        assert!(check_create(&helper, "p1", ContextCategory::Persistent).is_err());
        assert!(check_create(&Actor::Human, "p1", ContextCategory::Persistent).is_ok());
        assert!(check_propose(&helper, "p1").is_ok());
        let read_only = agent(Some("s2"), AgentAccess::ReadOnly, ProjectScope::All);
        assert!(check_create(&read_only, "p1", ContextCategory::Working).is_err());
        assert!(check_propose(&read_only, "p1").is_err());
    }

    #[test]
    fn historical_records_are_never_edited_or_removed() {
        assert!(check_edit(&Actor::Human, "p1", ContextCategory::Historical).is_err());
        assert!(check_delete(&Actor::Human, ContextCategory::Historical).is_err());
        assert!(check_delete(&Actor::Human, ContextCategory::Working).is_ok());
        assert!(check_delete(&standard_agent("s1"), ContextCategory::Working).is_err());
    }

    #[test]
    fn only_the_person_decides_and_only_once() {
        assert!(check_decide(&Actor::Human, ProposalStatus::Pending).is_ok());
        assert!(check_decide(&standard_agent("s1"), ProposalStatus::Pending).is_err());
        assert!(check_decide(&Actor::Human, ProposalStatus::Approved).is_err());
    }
}
