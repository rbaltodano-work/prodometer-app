//! Project rules.
//!
//! Projects, their repositories and their milestones are set up by the person using
//! Prodometer. Agents can read the projects their credential reaches and nothing more.

use super::actor::Actor;
use super::error::RuleViolation;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum ProjectStatus {
    Planning,
    Active,
    OnHold,
    Maintenance,
    Completed,
    Archived,
}

impl ProjectStatus {
    /// The order projects are listed in: work in motion first, archived last.
    pub const ALL: [ProjectStatus; 6] =
        [Self::Active, Self::Planning, Self::OnHold, Self::Maintenance, Self::Completed, Self::Archived];

    pub fn as_str(self) -> &'static str {
        match self {
            Self::Planning => "planning",
            Self::Active => "active",
            Self::OnHold => "on_hold",
            Self::Maintenance => "maintenance",
            Self::Completed => "completed",
            Self::Archived => "archived",
        }
    }

    pub fn parse(text: &str) -> Option<Self> {
        Self::ALL.into_iter().find(|s| s.as_str() == text)
    }

    pub fn label(self) -> &'static str {
        match self {
            Self::Planning => "planning",
            Self::Active => "active",
            Self::OnHold => "on hold",
            Self::Maintenance => "maintenance",
            Self::Completed => "completed",
            Self::Archived => "archived",
        }
    }

    /// Position in [`ProjectStatus::ALL`], for sorting.
    pub fn list_order(self) -> usize {
        Self::ALL.iter().position(|s| *s == self).unwrap_or(usize::MAX)
    }
}

/// Creating, changing or deleting a project, a repository association or a milestone.
pub fn check_manage(actor: &Actor) -> Result<(), RuleViolation> {
    actor.require_human("changing projects, repositories or milestones")
}

/// Deleting a project removes everything in it, so the person must type its name.
pub fn check_delete_confirmation(project_name: &str, typed: &str) -> Result<(), RuleViolation> {
    if typed == project_name {
        Ok(())
    } else {
        Err(RuleViolation::invalid_input("confirmName", "Type the project name exactly to confirm deletion."))
    }
}

#[cfg(test)]
mod tests {
    use super::super::actor::test_support::standard_agent;
    use super::*;

    #[test]
    fn status_names_round_trip_and_sort_active_first() {
        for status in ProjectStatus::ALL {
            assert_eq!(ProjectStatus::parse(status.as_str()), Some(status));
        }
        assert!(ProjectStatus::Active.list_order() < ProjectStatus::Planning.list_order());
        assert!(ProjectStatus::Completed.list_order() < ProjectStatus::Archived.list_order());
    }

    #[test]
    fn only_the_human_manages_projects() {
        assert!(check_manage(&Actor::Human).is_ok());
        assert_eq!(check_manage(&standard_agent("s1")).unwrap_err().code(), "forbidden");
        assert!(check_manage(&Actor::System).is_err());
    }

    #[test]
    fn deletion_needs_the_exact_name() {
        assert!(check_delete_confirmation("Atlas", "Atlas").is_ok());
        assert!(check_delete_confirmation("Atlas", "atlas").is_err());
        assert!(check_delete_confirmation("Atlas", "").is_err());
    }
}
