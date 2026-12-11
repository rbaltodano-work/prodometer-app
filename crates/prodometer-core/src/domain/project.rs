//! Project rules.
//!
//! Projects, their repositories and their milestones are set up by the person using
//! Prodometer. Agents can read the projects their credential reaches and nothing more.

use super::actor::Actor;
use super::error::RuleViolation;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, serde::Serialize)]
#[serde(rename_all = "snake_case")]
pub enum ProjectStatus {
    Planning,
    Active,
    OnHold,
    Maintenance,
    Completed,
    Archived,
}

impl ProjectStatus {
    /// The order projects are listed in, and the order the status drop-down shows:
    /// active, on hold, maintenance, planning, archived, completed.
    pub const ALL: [ProjectStatus; 6] =
        [Self::Active, Self::OnHold, Self::Maintenance, Self::Planning, Self::Archived, Self::Completed];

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

/// The colour of a project's folder icon. Stored by name; the interface draws each name
/// with its own token (`--project-color-<name>` in `styles/tokens.css`).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Default, serde::Serialize)]
#[serde(rename_all = "snake_case")]
pub enum ProjectColor {
    #[default]
    Blue,
    Teal,
    Green,
    Yellow,
    Orange,
    Red,
    Pink,
    Purple,
    Grey,
}

impl ProjectColor {
    /// The order the picker shows them in.
    pub const ALL: [ProjectColor; 9] = [
        Self::Blue,
        Self::Teal,
        Self::Green,
        Self::Yellow,
        Self::Orange,
        Self::Red,
        Self::Pink,
        Self::Purple,
        Self::Grey,
    ];

    pub fn as_str(self) -> &'static str {
        match self {
            Self::Blue => "blue",
            Self::Teal => "teal",
            Self::Green => "green",
            Self::Yellow => "yellow",
            Self::Orange => "orange",
            Self::Red => "red",
            Self::Pink => "pink",
            Self::Purple => "purple",
            Self::Grey => "grey",
        }
    }

    pub fn parse(text: &str) -> Option<Self> {
        Self::ALL.into_iter().find(|c| c.as_str() == text)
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
        let listed: Vec<_> = ProjectStatus::ALL.iter().map(|s| s.as_str()).collect();
        assert_eq!(listed, ["active", "on_hold", "maintenance", "planning", "archived", "completed"]);
        assert!(ProjectStatus::Active.list_order() < ProjectStatus::Planning.list_order());
        assert!(ProjectStatus::Archived.list_order() < ProjectStatus::Completed.list_order());
    }

    #[test]
    fn colour_names_round_trip_and_blue_is_the_default() {
        for color in ProjectColor::ALL {
            assert_eq!(ProjectColor::parse(color.as_str()), Some(color));
        }
        assert_eq!(ProjectColor::default(), ProjectColor::Blue);
        assert_eq!(ProjectColor::parse("Blue"), None);
        assert_eq!(ProjectColor::parse("#84aefa"), None);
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
