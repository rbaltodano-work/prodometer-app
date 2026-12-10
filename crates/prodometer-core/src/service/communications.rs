//! Communications: requests and conversations the person records, and the tasks made
//! from them. Only the person at the desktop application works with these
//! (`domain::communication::check_access`).

use rusqlite::{params, Connection, OptionalExtension, Row};

use super::clock::new_id;
use super::error::{ServiceError, ServiceResult};
use super::projects::load_project;
use super::records::{Communication, CommunicationInput, Task, TaskInput};
use super::workspace::{parse_column, Event, WorkspaceService};
use crate::domain::communication::{check_access, Channel, CommunicationStatus};
use crate::domain::input;
use crate::domain::Actor;

impl WorkspaceService {
    /// Newest first; with a project, only that project's.
    pub fn list_communications(
        &self,
        actor: &Actor,
        project_id: Option<&str>,
    ) -> ServiceResult<Vec<Communication>> {
        check_access(actor)?;
        let mut stmt = self.conn().prepare(
            "SELECT * FROM communication WHERE (?1 IS NULL OR project_id = ?1) ORDER BY occurred_at DESC, id DESC",
        )?;
        let rows =
            stmt.query_map([project_id], communication_from_row)?.collect::<rusqlite::Result<Vec<_>>>()?;
        rows.into_iter().map(|c| with_tasks(self.conn(), c)).collect()
    }

    pub fn create_communication(
        &self,
        actor: &Actor,
        input: CommunicationInput,
    ) -> ServiceResult<Communication> {
        check_access(actor)?;
        let channel = input::one_of("channel", &input.channel, Channel::parse)?;
        let subject = input::required("subject", "Subject", &input.subject)?;
        self.write(|tx| {
            if let Some(project_id) = input.project_id.as_deref() {
                load_project(tx, project_id)?.ok_or_else(|| ServiceError::not_found("Project not found."))?;
            }
            let id = new_id();
            let now = self.now();
            tx.execute(
                "INSERT INTO communication (id, project_id, channel, counterpart, subject, body, occurred_at,
                                            is_request, status, created_at, updated_at)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, 'open', ?9, ?9)",
                params![
                    id,
                    input.project_id,
                    channel.as_str(),
                    input.counterpart.as_deref().map_or("", str::trim),
                    subject,
                    input.body.as_deref().map_or("", str::trim),
                    input.occurred_at.unwrap_or(now),
                    input.is_request,
                    now,
                ],
            )?;
            let what = if input.is_request { "request" } else { "communication" };
            self.log(
                tx,
                actor,
                Event {
                    event_type: "communication.recorded",
                    project_id: input.project_id.as_deref(),
                    entity: Some(("communication", &id)),
                    description: format!("Recorded {what}: {subject}"),
                },
            )?;
            with_tasks(tx, load_communication(tx, &id)?)
        })
    }

    pub fn archive_communication(&self, actor: &Actor, id: &str) -> ServiceResult<()> {
        check_access(actor)?;
        self.write(|tx| {
            let changed = tx.execute(
                "UPDATE communication SET status = 'archived', updated_at = ?2 WHERE id = ?1",
                params![id, self.now()],
            )?;
            if changed == 0 {
                return Err(ServiceError::not_found("Communication not found."));
            }
            Ok(())
        })
    }

    /// Makes a task from a communication, in one transaction: the task, the link between
    /// them, and the communication marked converted. A communication filed under no
    /// project takes the task's project.
    pub fn convert_communication_to_task(
        &self,
        actor: &Actor,
        id: &str,
        input: TaskInput,
    ) -> ServiceResult<Task> {
        check_access(actor)?;
        self.write(|tx| {
            let communication = load_communication(tx, id)?;
            let task = self.insert_task(tx, actor, &input)?;
            let now = self.now();
            tx.execute(
                "INSERT INTO communication_task (communication_id, task_id, created_at) VALUES (?1, ?2, ?3)",
                params![id, task.id, now],
            )?;
            tx.execute(
                "UPDATE communication SET status = 'converted', project_id = coalesce(project_id, ?2), updated_at = ?3
                 WHERE id = ?1",
                params![id, task.project_id, now],
            )?;
            self.log(
                tx,
                actor,
                Event {
                    event_type: "task.created",
                    project_id: Some(&task.project_id),
                    entity: Some(("task", &task.id)),
                    description: format!("Created {} from \"{}\"", task.display_id, communication.subject),
                },
            )?;
            Ok(task)
        })
    }
}

fn load_communication(conn: &Connection, id: &str) -> ServiceResult<Communication> {
    conn.query_row("SELECT * FROM communication WHERE id = ?1", [id], communication_from_row)
        .optional()?
        .ok_or_else(|| ServiceError::not_found("Communication not found."))
}

fn with_tasks(conn: &Connection, mut communication: Communication) -> ServiceResult<Communication> {
    let mut stmt = conn.prepare(
        "SELECT task_id FROM communication_task WHERE communication_id = ?1 ORDER BY created_at, task_id",
    )?;
    communication.task_ids =
        stmt.query_map([&communication.id], |r| r.get(0))?.collect::<rusqlite::Result<Vec<String>>>()?;
    Ok(communication)
}

fn communication_from_row(row: &Row<'_>) -> rusqlite::Result<Communication> {
    Ok(Communication {
        id: row.get("id")?,
        project_id: row.get("project_id")?,
        channel: parse_column(row, "channel", Channel::parse)?,
        counterpart: row.get("counterpart")?,
        subject: row.get("subject")?,
        body: row.get("body")?,
        occurred_at: row.get("occurred_at")?,
        is_request: row.get("is_request")?,
        status: parse_column(row, "status", CommunicationStatus::parse)?,
        task_ids: Vec::new(),
        created_at: row.get("created_at")?,
    })
}
