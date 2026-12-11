//! Agent credentials and sessions.
//!
//! The person issues a credential; the agent presents its token, which becomes an
//! [`Actor`] here and only here. Everything a session says about itself (its name, what
//! it is doing, what it intends to touch) is display text and advisory, never a
//! permission.

use std::collections::BTreeSet;

use rusqlite::{params, Connection, OptionalExtension, Row};

use super::clock::new_id;
use super::error::{ServiceError, ServiceResult};
use super::projects::load_project;
use super::records::{
    AgentCredential, AgentSession, CredentialInput, IssuedCredential, SessionRegistration, SessionReport,
    WorkScopeInput,
};
use super::workspace::{parse_column, Event, WorkspaceService};
use crate::domain::agent::{derive_state, ReportedStatus, SessionState, DEFAULT_STALE_AFTER_MILLIS};
use crate::domain::hash::{hex, sha256};
use crate::domain::input;
use crate::domain::scope::{find_overlaps, normalize, DeclaredScope, ScopeOverlap};
use crate::domain::{Actor, AgentAccess, AgentIdentity, ProjectScope};
use crate::persistence::StorageError;

/// Recognisable by secret scanners.
const TOKEN_PREFIX: &str = "hst_";

const SESSION_SELECT: &str = "SELECT s.*, p.key || '-' || t.number AS task_display_id
     FROM agent_session s
     LEFT JOIN task t ON t.id = s.task_id
     LEFT JOIN project p ON p.id = t.project_id";

impl WorkspaceService {
    // ---- Authentication ----------------------------------------------------

    /// Turns a bearer token into the actor making the call. This is the only way an agent
    /// actor is made. `session_id` is the session the call says it acts for; it is checked
    /// against the credential by every operation that uses it, and refreshed here, since
    /// any call from a session counts as a sign of life.
    pub fn authenticate_agent(&self, token: &str, session_id: Option<&str>) -> ServiceResult<Actor> {
        let refused =
            || ServiceError::Forbidden { reason: "This token is not recognised or has been revoked.".into() };
        let hash = token_hash(token.trim());
        self.write(|tx| {
            let row: Option<(String, String, String, bool)> = tx
                .query_row(
                    "SELECT id, label, access, all_projects FROM agent_credential
                     WHERE token_hash = ?1 AND revoked_at IS NULL",
                    [&hash],
                    |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)),
                )
                .optional()?;
            let Some((credential_id, label, access, all_projects)) = row else {
                return Err(refused());
            };
            let access = AgentAccess::parse(&access).ok_or_else(refused)?;
            let scope = if all_projects {
                ProjectScope::All
            } else {
                ProjectScope::only(credential_projects(tx, &credential_id)?)
            };
            let now = self.now();
            tx.execute(
                "UPDATE agent_credential SET last_used_at = ?2 WHERE id = ?1",
                params![credential_id, now],
            )?;
            if let Some(session) = session_id {
                tx.execute(
                    "UPDATE agent_session SET last_seen_at = ?3
                     WHERE id = ?1 AND credential_id = ?2 AND ended_at IS NULL",
                    params![session, credential_id, now],
                )?;
            }
            Ok(Actor::Agent(AgentIdentity {
                credential_id,
                session_id: session_id.map(str::to_owned),
                access,
                scope,
                label,
            }))
        })
    }

    // ---- Credentials -------------------------------------------------------

    pub fn list_credentials(&self, actor: &Actor) -> ServiceResult<Vec<AgentCredential>> {
        actor.require_human("managing agent credentials")?;
        let mut stmt = self.conn().prepare("SELECT * FROM agent_credential ORDER BY created_at, id")?;
        let rows = stmt.query_map([], credential_from_row)?.collect::<rusqlite::Result<Vec<_>>>()?;
        rows.into_iter().map(|c| with_projects(self.conn(), c)).collect()
    }

    /// Issues a credential. The token is in the result and nowhere else: only its hash is
    /// stored, so it cannot be shown again.
    pub fn create_credential(
        &self,
        actor: &Actor,
        input: CredentialInput,
    ) -> ServiceResult<IssuedCredential> {
        actor.require_human("issuing agent credentials")?;
        let label = input::required("label", "Label", &input.label)?;
        let access = input::one_of("access", &input.access, AgentAccess::parse)?;
        let project_ids = input.project_ids.map(|ids| ids.into_iter().collect::<BTreeSet<_>>());
        if project_ids.as_ref().is_some_and(BTreeSet::is_empty) {
            return Err(ServiceError::InvalidInput {
                field: "projectIds",
                reason: "Choose at least one project, or all projects.".into(),
            });
        }
        let token = new_token()?;
        let hint = format!("{}…", &token[..10]);
        self.write(|tx| {
            for project_id in project_ids.iter().flatten() {
                load_project(tx, project_id)?.ok_or_else(|| ServiceError::not_found("Project not found."))?;
            }
            let id = new_id();
            let now = self.now();
            tx.execute(
                "INSERT INTO agent_credential (id, label, token_hash, token_hint, access, all_projects, created_at)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
                params![id, label, token_hash(&token), hint, access.as_str(), project_ids.is_none(), now],
            )?;
            for project_id in project_ids.iter().flatten() {
                tx.execute(
                    "INSERT INTO agent_credential_project (credential_id, project_id) VALUES (?1, ?2)",
                    params![id, project_id],
                )?;
            }
            self.log(
                tx,
                actor,
                Event {
                    event_type: "agent.credential_created",
                    project_id: None,
                    entity: Some(("agent_credential", &id)),
                    description: format!("Created agent credential \"{label}\""),
                },
            )?;
            let credential = load_credential(tx, &id)?;
            Ok(IssuedCredential { credential, token: token.clone() })
        })
    }

    /// Refuses the token from now on and ends every session that used it.
    pub fn revoke_credential(&self, actor: &Actor, id: &str) -> ServiceResult<()> {
        actor.require_human("revoking agent credentials")?;
        self.write(|tx| {
            let credential = load_credential(tx, id)?;
            if credential.revoked_at.is_some() {
                return Ok(());
            }
            let now = self.now();
            tx.execute("UPDATE agent_credential SET revoked_at = ?2 WHERE id = ?1", params![id, now])?;
            tx.execute(
                "UPDATE agent_session SET ended_at = ?2, end_reason = 'credential_revoked'
                 WHERE credential_id = ?1 AND ended_at IS NULL",
                params![id, now],
            )?;
            self.log(
                tx,
                actor,
                Event {
                    event_type: "agent.credential_revoked",
                    project_id: None,
                    entity: Some(("agent_credential", id)),
                    description: format!("Revoked agent credential \"{}\"", credential.label),
                },
            )?;
            Ok(())
        })
    }

    // ---- Sessions ----------------------------------------------------------

    /// An agent announces itself in one project. Read-only credentials may register too,
    /// so the person can see who is looking.
    pub fn register_agent_session(
        &self,
        actor: &Actor,
        input: SessionRegistration,
    ) -> ServiceResult<AgentSession> {
        let Some(identity) = actor.agent() else {
            return Err(ServiceError::Forbidden { reason: "Only an agent registers a session.".into() });
        };
        let name = input::required("agentName", "Agent name", &input.agent_name)?;
        self.write(|tx| {
            let project = self.visible_project(tx, actor, &input.project_id)?;
            let live: Option<bool> = tx
                .query_row(
                    "SELECT revoked_at IS NULL FROM agent_credential WHERE id = ?1",
                    [&identity.credential_id],
                    |r| r.get(0),
                )
                .optional()?;
            if live != Some(true) {
                return Err(ServiceError::Forbidden {
                    reason: "This token is not recognised or has been revoked.".into(),
                });
            }
            if let Some(repository_id) = input.repository_id.as_deref() {
                check_repository(tx, &project.id, repository_id)?;
            }
            let id = new_id();
            let now = self.now();
            tx.execute(
                "INSERT INTO agent_session (id, credential_id, project_id, repository_id, agent_name, client_name,
                                            working_directory, branch, intended_scope, reported_status,
                                            status_note, started_at, last_seen_at)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, 'idle', '', ?10, ?10)",
                params![
                    id,
                    identity.credential_id,
                    project.id,
                    input.repository_id,
                    name,
                    input.client_name.as_deref().map_or("", str::trim),
                    input::optional(input.working_directory.as_deref()),
                    input::optional(input.branch.as_deref()),
                    input.intended_scope.as_deref().map_or("", str::trim),
                    now,
                ],
            )?;
            let as_session = Actor::Agent(AgentIdentity { session_id: Some(id.clone()), ..identity.clone() });
            self.log(
                tx,
                &as_session,
                Event {
                    event_type: "agent.session_started",
                    project_id: Some(&project.id),
                    entity: Some(("agent_session", &id)),
                    description: format!("{name} started a session"),
                },
            )?;
            load_session(tx, &id, now)
        })
    }

    /// Status and a note, from the session itself. Also a heartbeat. A change of status is
    /// recorded in the history; a repeated report is not.
    pub fn update_agent_session(&self, actor: &Actor, report: SessionReport) -> ServiceResult<AgentSession> {
        let session_id = actor.require_session()?;
        let status = input::one_of("status", &report.status, ReportedStatus::parse)?;
        let note = report.note.as_deref().map_or("", str::trim).to_owned();
        self.write(|tx| {
            self.check_agent_session(tx, actor)?;
            let (project_id, previous): (String, String) = tx.query_row(
                "SELECT project_id, reported_status FROM agent_session WHERE id = ?1",
                [session_id],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )?;
            let now = self.now();
            tx.execute(
                "UPDATE agent_session SET reported_status = ?2, status_note = ?3, last_seen_at = ?4 WHERE id = ?1",
                params![session_id, status.as_str(), note, now],
            )?;
            if previous != status.as_str() {
                let what = status_label(status);
                self.log(
                    tx,
                    actor,
                    Event {
                        event_type: "agent.status_reported",
                        project_id: Some(&project_id),
                        entity: Some(("agent_session", session_id)),
                        description: if note.is_empty() {
                            format!("Reported {what}")
                        } else {
                            format!("Reported {what}: {note}")
                        },
                    },
                )?;
            }
            load_session(tx, session_id, now)
        })
    }

    /// Ends a session. The person may end any session; an agent only its own. Tasks the
    /// session holds stay assigned unless `release_tasks` is set.
    pub fn end_agent_session(&self, actor: &Actor, id: &str, release_tasks: bool) -> ServiceResult<()> {
        self.write(|tx| {
            let end_reason = match actor {
                Actor::Human => "human",
                Actor::Agent(_) => {
                    self.check_agent_session(tx, actor)?;
                    if actor.session_id() != Some(id) {
                        return Err(ServiceError::Forbidden {
                            reason: "An agent can end only its own session.".into(),
                        });
                    }
                    "agent"
                }
                _ => {
                    return Err(ServiceError::Forbidden {
                        reason: "Sessions are ended by people or agents.".into(),
                    })
                }
            };
            let row: Option<(String, String, Option<i64>)> = tx
                .query_row(
                    "SELECT project_id, agent_name, ended_at FROM agent_session WHERE id = ?1",
                    [id],
                    |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
                )
                .optional()?;
            let (project_id, agent_name, ended_at) =
                row.ok_or_else(|| ServiceError::not_found("Session not found."))?;
            actor.require_project_read(&project_id)?;
            let now = self.now();
            let ended_now = ended_at.is_none();
            if ended_now {
                tx.execute(
                    "UPDATE agent_session SET ended_at = ?2, end_reason = ?3 WHERE id = ?1",
                    params![id, now, end_reason],
                )?;
            }
            let released = if release_tasks {
                let count = tx.execute(
                    "UPDATE task SET assignee_kind = NULL, assignee_session_id = NULL, claimed_at = NULL,
                            version = version + 1, updated_at = ?2
                     WHERE assignee_session_id = ?1 AND status <> 'done'",
                    params![id, now],
                )?;
                tx.execute("UPDATE agent_session SET task_id = NULL WHERE id = ?1", [id])?;
                count
            } else {
                0
            };
            if !ended_now && released == 0 {
                return Ok(());
            }
            let and_released = if released > 0 { " and released its tasks" } else { "" };
            let description = match (actor.is_human(), ended_now) {
                (true, true) => format!("You ended {agent_name}'s session{and_released}"),
                (true, false) => format!("You released the tasks held by {agent_name}"),
                (false, _) => format!("{agent_name} ended its session{and_released}"),
            };
            self.log(
                tx,
                actor,
                Event {
                    event_type: "agent.session_ended",
                    project_id: Some(&project_id),
                    entity: Some(("agent_session", id)),
                    description,
                },
            )?;
            Ok(())
        })
    }

    /// Sessions the caller may see, most in need of attention first: blocked, waiting for
    /// review, working, gone quiet, idle, finished, ended.
    pub fn list_agent_sessions(
        &self,
        actor: &Actor,
        project_id: Option<&str>,
    ) -> ServiceResult<Vec<AgentSession>> {
        if let Some(id) = project_id {
            self.visible_project(self.conn(), actor, id)?;
        }
        let now = self.now();
        let sql = format!("{SESSION_SELECT} WHERE (?1 IS NULL OR s.project_id = ?1)");
        let mut stmt = self.conn().prepare(&sql)?;
        let rows = stmt
            .query_map([project_id], |row| session_from_row(row, now))?
            .collect::<rusqlite::Result<Vec<_>>>()?;
        let mut sessions = rows
            .into_iter()
            .filter(|s| actor.can_see_project(&s.project_id))
            .map(|s| with_scopes(self.conn(), s))
            .collect::<ServiceResult<Vec<_>>>()?;
        sessions.sort_by(|a, b| {
            state_order(a.state).cmp(&state_order(b.state)).then(b.last_seen_at.cmp(&a.last_seen_at))
        });
        Ok(sessions)
    }

    /// Where the scopes declared by the project's open sessions overlap. Advisory: it
    /// compares what agents said, not what they changed.
    pub fn list_scope_overlaps(&self, actor: &Actor, project_id: &str) -> ServiceResult<Vec<ScopeOverlap>> {
        self.visible_project(self.conn(), actor, project_id)?;
        Ok(find_overlaps(&declared_scopes(self.conn(), project_id)?))
    }

    /// Replaces the paths the calling session intends to change, and returns where they
    /// overlap with other open sessions in the project.
    pub fn declare_work_scope(
        &self,
        actor: &Actor,
        input: WorkScopeInput,
    ) -> ServiceResult<Vec<ScopeOverlap>> {
        let session_id = actor.require_session()?;
        let patterns = input
            .paths
            .iter()
            .map(|path| normalize(path).map(|segments| stored_pattern(&segments)))
            .collect::<Result<BTreeSet<_>, _>>()?;
        self.write(|tx| {
            self.check_agent_session(tx, actor)?;
            let project_id: String =
                tx.query_row("SELECT project_id FROM agent_session WHERE id = ?1", [session_id], |r| {
                    r.get(0)
                })?;
            actor.require_project_write(&project_id)?;
            if let Some(repository_id) = input.repository_id.as_deref() {
                check_repository(tx, &project_id, repository_id)?;
            }
            let now = self.now();
            tx.execute("DELETE FROM work_scope WHERE session_id = ?1", [session_id])?;
            for pattern in &patterns {
                tx.execute(
                    "INSERT INTO work_scope (id, session_id, repository_id, path_pattern, created_at)
                     VALUES (?1, ?2, ?3, ?4, ?5)",
                    params![new_id(), session_id, input.repository_id, pattern, now],
                )?;
            }
            tx.execute("UPDATE agent_session SET last_seen_at = ?2 WHERE id = ?1", params![session_id, now])?;
            let description = if patterns.is_empty() {
                "Cleared its declared scope".to_owned()
            } else {
                format!(
                    "Declared scope: {}",
                    patterns.iter().map(String::as_str).collect::<Vec<_>>().join(", ")
                )
            };
            self.log(
                tx,
                actor,
                Event {
                    event_type: "agent.scope_declared",
                    project_id: Some(&project_id),
                    entity: Some(("agent_session", session_id)),
                    description,
                },
            )?;
            Ok(find_overlaps(&declared_scopes(tx, &project_id)?)
                .into_iter()
                .filter(|o| o.first_session == session_id || o.second_session == session_id)
                .collect())
        })
    }

    /// An agent records something notable in a project's history, such as a decision or a
    /// milestone reached. Stored as agent-reported: a claim, not a verified fact.
    pub fn record_project_event(
        &self,
        actor: &Actor,
        project_id: &str,
        description: &str,
    ) -> ServiceResult<()> {
        actor.require_session()?;
        actor.require_project_write(project_id)?;
        let description = input::required("description", "Description", description)?;
        self.write(|tx| {
            self.check_agent_session(tx, actor)?;
            self.visible_project(tx, actor, project_id)?;
            self.log(
                tx,
                actor,
                Event {
                    event_type: "agent.reported",
                    project_id: Some(project_id),
                    entity: actor.session_id().map(|s| ("agent_session", s)),
                    description,
                },
            )
        })
    }
}

// ---- Helpers ----------------------------------------------------------------

/// The hash stored for a token: hex SHA-256 of its text.
pub(super) fn token_hash(token: &str) -> String {
    hex(&sha256(token.as_bytes()))
}

/// 256 random bits from the operating system, hex, with the prefix.
fn new_token() -> ServiceResult<String> {
    let mut bytes = [0u8; 32];
    getrandom::fill(&mut bytes)
        .map_err(|e| ServiceError::Storage(StorageError::Io(std::io::Error::other(e.to_string()))))?;
    Ok(format!("{TOKEN_PREFIX}{}", hex(&bytes)))
}

fn credential_projects(conn: &Connection, credential_id: &str) -> ServiceResult<Vec<String>> {
    let mut stmt = conn.prepare(
        "SELECT project_id FROM agent_credential_project WHERE credential_id = ?1 ORDER BY project_id",
    )?;
    let ids = stmt.query_map([credential_id], |r| r.get(0))?.collect::<rusqlite::Result<Vec<String>>>()?;
    Ok(ids)
}

fn check_repository(conn: &Connection, project_id: &str, repository_id: &str) -> ServiceResult<()> {
    let found: Option<i64> = conn
        .query_row(
            "SELECT 1 FROM repository WHERE id = ?1 AND project_id = ?2",
            params![repository_id, project_id],
            |r| r.get(0),
        )
        .optional()?;
    match found {
        Some(_) => Ok(()),
        None => Err(ServiceError::InvalidInput {
            field: "repositoryId",
            reason: "That repository is not linked to this project.".into(),
        }),
    }
}

fn load_credential(conn: &Connection, id: &str) -> ServiceResult<AgentCredential> {
    let credential = conn
        .query_row("SELECT * FROM agent_credential WHERE id = ?1", [id], credential_from_row)
        .optional()?
        .ok_or_else(|| ServiceError::not_found("Credential not found."))?;
    with_projects(conn, credential)
}

fn with_projects(conn: &Connection, mut credential: AgentCredential) -> ServiceResult<AgentCredential> {
    if credential.project_ids.is_some() {
        credential.project_ids = Some(credential_projects(conn, &credential.id)?);
    }
    Ok(credential)
}

fn credential_from_row(row: &Row<'_>) -> rusqlite::Result<AgentCredential> {
    let all_projects: bool = row.get("all_projects")?;
    Ok(AgentCredential {
        id: row.get("id")?,
        label: row.get("label")?,
        token_hint: row.get("token_hint")?,
        access: parse_column(row, "access", AgentAccess::parse)?,
        project_ids: if all_projects { None } else { Some(Vec::new()) },
        created_at: row.get("created_at")?,
        last_used_at: row.get("last_used_at")?,
        revoked_at: row.get("revoked_at")?,
    })
}

pub(super) fn load_session(conn: &Connection, id: &str, now: i64) -> ServiceResult<AgentSession> {
    let sql = format!("{SESSION_SELECT} WHERE s.id = ?1");
    let session = conn
        .query_row(&sql, [id], |row| session_from_row(row, now))
        .optional()?
        .ok_or_else(|| ServiceError::not_found("Session not found."))?;
    with_scopes(conn, session)
}

fn with_scopes(conn: &Connection, mut session: AgentSession) -> ServiceResult<AgentSession> {
    let mut stmt =
        conn.prepare("SELECT path_pattern FROM work_scope WHERE session_id = ?1 ORDER BY path_pattern")?;
    session.scopes =
        stmt.query_map([&session.id], |r| r.get(0))?.collect::<rusqlite::Result<Vec<String>>>()?;
    Ok(session)
}

fn session_from_row(row: &Row<'_>, now: i64) -> rusqlite::Result<AgentSession> {
    let reported = parse_column(row, "reported_status", ReportedStatus::parse)?;
    let last_seen_at: i64 = row.get("last_seen_at")?;
    let ended_at: Option<i64> = row.get("ended_at")?;
    Ok(AgentSession {
        id: row.get("id")?,
        project_id: row.get("project_id")?,
        agent_name: row.get("agent_name")?,
        client_name: row.get("client_name")?,
        repository_id: row.get("repository_id")?,
        working_directory: row.get("working_directory")?,
        branch: row.get("branch")?,
        task_id: row.get("task_id")?,
        task_display_id: row.get("task_display_id")?,
        intended_scope: row.get("intended_scope")?,
        state: derive_state(reported, last_seen_at, ended_at, now, DEFAULT_STALE_AFTER_MILLIS),
        status_note: row.get("status_note")?,
        scopes: Vec::new(),
        started_at: row.get("started_at")?,
        last_seen_at,
        ended_at,
    })
}

/// The scopes of the project's sessions that have not ended.
fn declared_scopes(conn: &Connection, project_id: &str) -> ServiceResult<Vec<DeclaredScope>> {
    let mut stmt = conn.prepare(
        "SELECT w.session_id, w.repository_id, w.path_pattern
         FROM work_scope w JOIN agent_session s ON s.id = w.session_id
         WHERE s.project_id = ?1 AND s.ended_at IS NULL
         ORDER BY s.started_at, w.session_id, w.path_pattern",
    )?;
    let rows = stmt
        .query_map([project_id], |r| {
            Ok((r.get::<_, String>(0)?, r.get::<_, Option<String>>(1)?, r.get::<_, String>(2)?))
        })?
        .collect::<rusqlite::Result<Vec<_>>>()?;
    Ok(rows
        .into_iter()
        .map(|(session_id, repository_id, pattern)| DeclaredScope {
            session_id,
            repository_id,
            segments: normalize(&pattern).unwrap_or_default(),
        })
        .collect())
}

/// How a normalized path is stored: segments joined with `/`, or `.` for the whole
/// repository (the column may not be empty).
fn stored_pattern(segments: &[String]) -> String {
    if segments.is_empty() {
        ".".to_owned()
    } else {
        segments.join("/")
    }
}

fn state_order(state: SessionState) -> u8 {
    match state {
        SessionState::Blocked => 0,
        SessionState::AwaitingReview => 1,
        SessionState::Working => 2,
        SessionState::Stale => 3,
        SessionState::Idle => 4,
        SessionState::Completed => 5,
        SessionState::Ended => 6,
    }
}

fn status_label(status: ReportedStatus) -> &'static str {
    match status {
        ReportedStatus::Idle => "idle",
        ReportedStatus::Working => "working",
        ReportedStatus::Blocked => "blocked",
        ReportedStatus::AwaitingReview => "waiting for review",
        ReportedStatus::Completed => "completed",
    }
}
