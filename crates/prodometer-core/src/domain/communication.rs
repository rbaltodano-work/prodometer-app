//! Communications: requests and conversations the person records, and their conversion
//! into tasks.
//!
//! Recording them is for the person at the desktop application. Agents have no tool for
//! communications (docs/mcp-tools.md), so the rule refuses everyone else.

use super::actor::Actor;
use super::error::RuleViolation;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, serde::Serialize)]
#[serde(rename_all = "snake_case")]
pub enum Channel {
    InPerson,
    Email,
    Chat,
    Phone,
    Meeting,
    Other,
}

impl Channel {
    pub const ALL: [Channel; 6] =
        [Self::InPerson, Self::Email, Self::Chat, Self::Phone, Self::Meeting, Self::Other];

    pub fn as_str(self) -> &'static str {
        match self {
            Self::InPerson => "in_person",
            Self::Email => "email",
            Self::Chat => "chat",
            Self::Phone => "phone",
            Self::Meeting => "meeting",
            Self::Other => "other",
        }
    }

    pub fn parse(text: &str) -> Option<Self> {
        Self::ALL.into_iter().find(|c| c.as_str() == text)
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, serde::Serialize)]
#[serde(rename_all = "snake_case")]
pub enum CommunicationStatus {
    Open,
    /// At least one task was made from it.
    Converted,
    Archived,
}

impl CommunicationStatus {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Open => "open",
            Self::Converted => "converted",
            Self::Archived => "archived",
        }
    }

    pub fn parse(text: &str) -> Option<Self> {
        [Self::Open, Self::Converted, Self::Archived].into_iter().find(|s| s.as_str() == text)
    }
}

/// Reading, recording, archiving or converting communications.
pub fn check_access(actor: &Actor) -> Result<(), RuleViolation> {
    actor.require_human("working with communications")
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::domain::actor::test_support::standard_agent;

    #[test]
    fn channels_and_statuses_round_trip() {
        for channel in Channel::ALL {
            assert_eq!(Channel::parse(channel.as_str()), Some(channel));
        }
        assert_eq!(Channel::parse("fax"), None);
        assert_eq!(CommunicationStatus::parse("converted"), Some(CommunicationStatus::Converted));
    }

    #[test]
    fn only_the_human_works_with_communications() {
        assert!(check_access(&Actor::Human).is_ok());
        assert_eq!(check_access(&standard_agent("s1")).unwrap_err().code(), "forbidden");
        assert_eq!(check_access(&Actor::System).unwrap_err().code(), "forbidden");
    }
}
