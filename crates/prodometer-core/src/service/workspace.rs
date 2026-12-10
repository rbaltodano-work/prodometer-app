//! The service for one workspace: one database file, one connection.
//!
//! Every public method takes the [`Actor`] making the call. Methods that change data run
//! in one immediate transaction, so a refusal part-way leaves nothing behind, and record
//! what happened in the activity history inside that same transaction.

use std::path::Path;
use std::sync::Arc;

use rusqlite::types::Type;
use rusqlite::{params, Connection, OptionalExtension, Row, Transaction, TransactionBehavior};

use super::clock::{new_id, Clock};
use super::error::{ServiceError, ServiceResult};
use super::records::{ActivityEvent, ActivityFilter, Page};
use crate::domain::{Actor, ActorKind};
use crate::persistence::{self, WORKSPACE_MIGRATIONS};

pub struct WorkspaceService {
    conn: Connection,
    clock: Arc<dyn Clock>,
}

/// One entry for the activity history.
pub(super) struct Event<'a> {
    pub event_type: &'a str,
    pub project_id: Option<&'a str>,
    pub entity: Option<(&'a str, &'a str)>,
    pub description: String,
}

impl WorkspaceService {
    /// Opens a workspace file, bringing its schema up to date. `workspace_id` is recorded
    /// in a new file and checked against an existing one, so a file is never opened as
    /// the wrong workspace.
    pub fn open(path: &Path, workspace_id: &str, clock: Arc<dyn Clock>) -> ServiceResult<Self> {
        let conn = persistence::open(path, WORKSPACE_MIGRATIONS)?;
        Self::init(conn, workspace_id, clock)
    }

    /// A workspace held in memory only, for tests.
    pub fn in_memory(clock: Arc<dyn Clock>) -> ServiceResult<Self> {
        let conn = persistence::open_in_memory(WORKSPACE_MIGRATIONS)?;
        Self::init(conn, &new_id(), clock)
    }

    fn init(conn: Connection, workspace_id: &str, clock: Arc<dyn Clock>) -> ServiceResult<Self> {
        let recorded: Option<String> = conn
            .query_row("SELECT workspace_id FROM workspace_meta WHERE id = 1", [], |r| r.get(0))
            .optional()?;
        match recorded {
            None => {
                conn.execute(
                    "INSERT INTO workspace_meta (id, workspace_id, created_at) VALUES (1, ?1, ?2)",
                    params![workspace_id, clock.now_millis()],
                )?;
            }
            Some(id) if id == workspace_id => {}
            Some(_) => {
                return Err(ServiceError::InvalidState {
                    reason: "This workspace file belongs to a different workspace.".into(),
                })
            }
        }
        Ok(Self { conn, clock })
    }

    pub(super) fn now(&self) -> i64 {
        self.clock.now_millis()
    }

    pub(super) fn conn(&self) -> &Connection {
        &self.conn
    }

    /// Runs `f` in one immediate transaction. An error rolls everything back.
    pub(super) fn write<T>(&self, f: impl FnOnce(&Transaction<'_>) -> ServiceResult<T>) -> ServiceResult<T> {
        let tx = Transaction::new_unchecked(&self.conn, TransactionBehavior::Immediate)?;
        let out = f(&tx)?;
        tx.commit()?;
        Ok(out)
    }

    /// Confirms that an agent's session exists, belongs to the credential presenting it
    /// and has not ended. Every agent operation that names a session goes through this.
    pub(super) fn check_agent_session(&self, conn: &Connection, actor: &Actor) -> ServiceResult<()> {
        let Some(identity) = actor.agent() else { return Ok(()) };
        let Some(session_id) = identity.session_id.as_deref() else { return Ok(()) };
        let row: Option<(String, Option<i64>)> = conn
            .query_row("SELECT credential_id, ended_at FROM agent_session WHERE id = ?1", [session_id], |r| {
                Ok((r.get(0)?, r.get(1)?))
            })
            .optional()?;
        match row {
            Some((credential, _)) if credential != identity.credential_id => Err(ServiceError::Forbidden {
                reason: "this session does not belong to this credential".into(),
            }),
            Some((_, Some(_))) => Err(ServiceError::InvalidState {
                reason: "this session has ended; register a new one".into(),
            }),
            Some((_, None)) => Ok(()),
            None => Err(ServiceError::Forbidden {
                reason: "this session does not belong to this credential".into(),
            }),
        }
    }

    /// How an actor is named in the history. An agent is named by what it reported about
    /// itself, which is display text and nothing more.
    pub(super) fn actor_label(&self, conn: &Connection, actor: &Actor) -> ServiceResult<String> {
        Ok(match actor {
            Actor::Human => "You".to_owned(),
            Actor::Agent(identity) => {
                let reported: Option<String> = match identity.session_id.as_deref() {
                    Some(id) => conn
                        .query_row("SELECT agent_name FROM agent_session WHERE id = ?1", [id], |r| r.get(0))
                        .optional()?,
                    None => None,
                };
                reported.unwrap_or_else(|| identity.label.clone())
            }
            Actor::Integration { name } => name.clone(),
            Actor::System => "Prodometer".to_owned(),
        })
    }

    pub(super) fn log(&self, conn: &Connection, actor: &Actor, event: Event<'_>) -> ServiceResult<()> {
        let label = self.actor_label(conn, actor)?;
        let (entity_kind, entity_id) = event.entity.unzip();
        conn.execute(
            "INSERT INTO activity_event
               (id, occurred_at, event_type, source, actor_label, actor_session_id, project_id,
                entity_kind, entity_id, description)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)",
            params![
                new_id(),
                self.now(),
                event.event_type,
                actor.kind().as_str(),
                label,
                actor.session_id(),
                event.project_id,
                entity_kind,
                entity_id,
                event.description,
            ],
        )?;
        Ok(())
    }

    // ---- Activity ----------------------------------------------------------

    /// What happened, newest first. Agents see only events in projects they can reach.
    pub fn list_activity(
        &self,
        actor: &Actor,
        filter: &ActivityFilter,
        cursor: Option<&str>,
        limit: u32,
    ) -> ServiceResult<Page<ActivityEvent>> {
        if let Some(project_id) = filter.project_id.as_deref() {
            actor.require_project_read(project_id)?;
        }
        let size = limit.clamp(1, 200);
        // The cursor is the position of the last event returned: "<occurred_at>:<id>".
        let after = match cursor {
            None => None,
            Some(c) => {
                let parsed =
                    c.split_once(':').and_then(|(t, id)| Some((t.parse::<i64>().ok()?, id.to_owned())));
                Some(parsed.ok_or_else(|| ServiceError::InvalidInput {
                    field: "cursor",
                    reason: "Unknown page.".into(),
                })?)
            }
        };
        let mut stmt = self.conn.prepare(
            "SELECT * FROM activity_event
             WHERE (?1 IS NULL OR project_id = ?1)
               AND (?2 IS NULL OR source = ?2)
               AND (?3 IS NULL OR substr(event_type, 1, length(?3)) = ?3)
               AND (?4 IS NULL OR occurred_at >= ?4)
               AND (?5 IS NULL OR occurred_at <= ?5)
               AND (?6 IS NULL OR occurred_at < ?6 OR (occurred_at = ?6 AND id < ?7))
             ORDER BY occurred_at DESC, id DESC",
        )?;
        let rows = stmt.query_map(
            params![
                filter.project_id,
                filter.source.map(ActorKind::as_str),
                filter.event_type_prefix,
                filter.from,
                filter.to,
                after.as_ref().map(|a| a.0),
                after.as_ref().map(|a| a.1.as_str()),
            ],
            activity_from_row,
        )?;
        let mut items = Vec::new();
        let mut more = false;
        for row in rows {
            let event = row?;
            let visible = match (actor, event.project_id.as_deref()) {
                (Actor::Agent(_), None) => false,
                (_, Some(project_id)) => actor.can_see_project(project_id),
                (_, None) => true,
            };
            if !visible {
                continue;
            }
            if items.len() == size as usize {
                more = true;
                break;
            }
            items.push(event);
        }
        let next_cursor =
            if more { items.last().map(|e| format!("{}:{}", e.occurred_at, e.id)) } else { None };
        Ok(Page { items, next_cursor })
    }
}

fn activity_from_row(row: &Row<'_>) -> rusqlite::Result<ActivityEvent> {
    Ok(ActivityEvent {
        id: row.get("id")?,
        occurred_at: row.get("occurred_at")?,
        event_type: row.get("event_type")?,
        source: parse_column(row, "source", ActorKind::parse)?,
        actor_label: row.get("actor_label")?,
        project_id: row.get("project_id")?,
        entity_kind: row.get("entity_kind")?,
        entity_id: row.get("entity_id")?,
        description: row.get("description")?,
    })
}

/// Reads a text column holding one of a fixed set of names.
pub(super) fn parse_column<T>(
    row: &Row<'_>,
    column: &str,
    parse: impl FnOnce(&str) -> Option<T>,
) -> rusqlite::Result<T> {
    let text: String = row.get(column)?;
    parse(&text).ok_or_else(|| {
        let index = row.as_ref().column_index(column).unwrap_or(0);
        rusqlite::Error::FromSqlConversionFailure(
            index,
            Type::Text,
            format!("unexpected {column} {text:?}").into(),
        )
    })
}
