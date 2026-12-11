use std::collections::BTreeSet;

use super::error::RuleViolation;

/// Who is performing an operation.
///
/// An `Actor` is built by the adapter from something it has verified: the desktop shell
/// constructs `Human`, the MCP server constructs `Agent` from a validated credential.
/// It is never built from a value the caller merely claims in a request body.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Actor {
    /// The person at the desktop application.
    Human,
    /// An external agent authenticated by a credential.
    Agent(AgentIdentity),
    /// A Prodometer integration, such as the GitHub refresher.
    Integration { name: String },
    /// Prodometer itself, for housekeeping such as flagging stale sessions.
    System,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, serde::Serialize)]
#[serde(rename_all = "snake_case")]
pub enum ActorKind {
    Human,
    Agent,
    Integration,
    System,
}

impl ActorKind {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Human => "human",
            Self::Agent => "agent",
            Self::Integration => "integration",
            Self::System => "system",
        }
    }

    pub fn parse(text: &str) -> Option<Self> {
        [Self::Human, Self::Agent, Self::Integration, Self::System].into_iter().find(|k| k.as_str() == text)
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "snake_case")]
pub enum AgentAccess {
    /// May read projects, tasks and context. May not change anything.
    ReadOnly,
    /// May also claim tasks, report progress, update working context and submit proposals.
    Standard,
}

impl AgentAccess {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::ReadOnly => "read_only",
            Self::Standard => "standard",
        }
    }

    pub fn parse(text: &str) -> Option<Self> {
        match text {
            "read_only" => Some(Self::ReadOnly),
            "standard" => Some(Self::Standard),
            _ => None,
        }
    }
}

/// The projects a credential may reach.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum ProjectScope {
    All,
    Only(BTreeSet<String>),
}

impl ProjectScope {
    pub fn only<I, S>(project_ids: I) -> Self
    where
        I: IntoIterator<Item = S>,
        S: Into<String>,
    {
        Self::Only(project_ids.into_iter().map(Into::into).collect())
    }

    pub fn includes(&self, project_id: &str) -> bool {
        match self {
            Self::All => true,
            Self::Only(ids) => ids.contains(project_id),
        }
    }
}

/// What Prodometer knows about an authenticated agent.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct AgentIdentity {
    pub credential_id: String,
    /// The registered session this call belongs to, once the agent has registered one and
    /// Prodometer has confirmed the session was created under `credential_id`.
    pub session_id: Option<String>,
    pub access: AgentAccess,
    pub scope: ProjectScope,
    /// Human-assigned label of the credential, for display only.
    pub label: String,
}

impl Actor {
    pub fn kind(&self) -> ActorKind {
        match self {
            Self::Human => ActorKind::Human,
            Self::Agent(_) => ActorKind::Agent,
            Self::Integration { .. } => ActorKind::Integration,
            Self::System => ActorKind::System,
        }
    }

    pub fn is_human(&self) -> bool {
        matches!(self, Self::Human)
    }

    pub fn agent(&self) -> Option<&AgentIdentity> {
        match self {
            Self::Agent(identity) => Some(identity),
            _ => None,
        }
    }

    /// The agent session making this call, if any.
    pub fn session_id(&self) -> Option<&str> {
        self.agent().and_then(|a| a.session_id.as_deref())
    }

    pub fn can_see_project(&self, project_id: &str) -> bool {
        match self {
            Self::Agent(identity) => identity.scope.includes(project_id),
            Self::Human | Self::Integration { .. } | Self::System => true,
        }
    }

    /// Refuses when the actor may not read the project.
    ///
    /// The refusal deliberately reads the same whether the project is out of scope or does
    /// not exist, so an agent cannot use it to discover other projects.
    pub fn require_project_read(&self, project_id: &str) -> Result<(), RuleViolation> {
        if self.can_see_project(project_id) {
            Ok(())
        } else {
            Err(RuleViolation::forbidden("project not found or not accessible with this credential"))
        }
    }

    /// Refuses when the actor may not change anything in the project.
    pub fn require_project_write(&self, project_id: &str) -> Result<(), RuleViolation> {
        self.require_project_read(project_id)?;
        match self {
            Self::Agent(identity) if identity.access == AgentAccess::ReadOnly => {
                Err(RuleViolation::forbidden("this credential is read-only"))
            }
            _ => Ok(()),
        }
    }

    /// Refuses unless the caller is the human at the desktop application.
    pub fn require_human(&self, operation: &str) -> Result<(), RuleViolation> {
        if self.is_human() {
            Ok(())
        } else {
            Err(RuleViolation::forbidden(format!("{operation} requires human approval in Prodometer")))
        }
    }

    /// The registered session of an agent caller, or a refusal telling it to register.
    pub fn require_session(&self) -> Result<&str, RuleViolation> {
        match self {
            Self::Agent(identity) => identity.session_id.as_deref().ok_or_else(|| {
                RuleViolation::invalid_state("register an agent session before calling this operation")
            }),
            _ => Err(RuleViolation::forbidden("this operation is for agent sessions")),
        }
    }
}

#[cfg(test)]
pub(crate) mod test_support {
    use super::*;

    pub fn agent(session: Option<&str>, access: AgentAccess, scope: ProjectScope) -> Actor {
        Actor::Agent(AgentIdentity {
            credential_id: "cred-1".into(),
            session_id: session.map(str::to_owned),
            access,
            scope,
            label: "Test agent".into(),
        })
    }

    pub fn standard_agent(session: &str) -> Actor {
        agent(Some(session), AgentAccess::Standard, ProjectScope::All)
    }
}

#[cfg(test)]
mod tests {
    use super::test_support::agent;
    use super::*;

    #[test]
    fn humans_and_internal_actors_see_every_project() {
        for actor in [Actor::Human, Actor::System, Actor::Integration { name: "github".into() }] {
            assert!(actor.can_see_project("p1"));
            assert!(actor.require_project_write("p1").is_ok());
        }
    }

    #[test]
    fn agents_are_confined_to_their_projects() {
        let scoped = agent(Some("s1"), AgentAccess::Standard, ProjectScope::only(["p1"]));
        assert!(scoped.require_project_read("p1").is_ok());
        assert!(scoped.require_project_write("p1").is_ok());
        assert_eq!(scoped.require_project_read("p2").unwrap_err().code(), "forbidden");
        assert_eq!(scoped.require_project_write("p2").unwrap_err().code(), "forbidden");
    }

    #[test]
    fn read_only_credentials_cannot_write() {
        let reader = agent(Some("s1"), AgentAccess::ReadOnly, ProjectScope::All);
        assert!(reader.require_project_read("p1").is_ok());
        assert!(reader.require_project_write("p1").is_err());
    }

    #[test]
    fn only_the_human_passes_a_human_gate() {
        assert!(Actor::Human.require_human("completing a task").is_ok());
        let agent = agent(Some("s1"), AgentAccess::Standard, ProjectScope::All);
        assert!(agent.require_human("completing a task").is_err());
        assert!(Actor::System.require_human("completing a task").is_err());
    }

    #[test]
    fn session_is_required_for_session_operations() {
        let registered = agent(Some("s1"), AgentAccess::Standard, ProjectScope::All);
        assert_eq!(registered.require_session(), Ok("s1"));
        let unregistered = agent(None, AgentAccess::Standard, ProjectScope::All);
        assert_eq!(unregistered.require_session().unwrap_err().code(), "invalid_state");
        assert_eq!(Actor::Human.require_session().unwrap_err().code(), "forbidden");
    }
}
