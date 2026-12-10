//! Progress reports: what the person did between two dates, for a PDF the interface makes.
//!
//! Everything is read from the activity history, which is append-only, so a task the
//! person completed and later reopened still counts for the days it was done. What counts
//! is decided in `domain::report`; this file reads the history, drops what was deleted
//! since and puts the rest in order. Archived projects count like any other.

use std::collections::{BTreeMap, HashMap};

use rusqlite::{params, Connection, OptionalExtension};

use super::error::{ServiceError, ServiceResult};
use super::projects::{list_repositories, load_project};
use super::records::{
    ProgressReport, ReportCount, ReportMilestone, ReportProject, ReportRepository, ReportRequest, ReportTask,
};
use super::tasks::{link_from_row, task_from_row, TASK_SELECT};
use super::workspace::WorkspaceService;
use crate::domain::report::{self as rules, Counted, OtherWork};
use crate::domain::task::TaskStatus;
use crate::domain::Actor;

/// What the history says the person did in one project.
#[derive(Default)]
struct Found {
    /// Task id to the last time it was completed in the period.
    tasks: HashMap<String, i64>,
    milestones: HashMap<String, i64>,
    other: BTreeMap<OtherWork, u32>,
}

impl WorkspaceService {
    pub fn progress_report(&self, actor: &Actor, request: &ReportRequest) -> ServiceResult<ProgressReport> {
        rules::check_access(actor)?;
        let now = self.now();
        let period = rules::check_period(&request.start, &request.end, request.from, request.to, now)?;
        let conn = self.conn();
        if let Some(project_id) = request.project_id.as_deref() {
            load_project(conn, project_id)?.ok_or_else(|| ServiceError::not_found("Project not found."))?;
        }

        let mut found: BTreeMap<String, Found> = BTreeMap::new();
        if let Some(project_id) = &request.project_id {
            found.entry(project_id.clone()).or_default();
        }
        let mut stmt = conn.prepare(
            "SELECT event_type, project_id, entity_kind, entity_id, occurred_at FROM activity_event
             WHERE source = 'human' AND occurred_at >= ?1 AND occurred_at <= ?2
               AND project_id IS NOT NULL AND (?3 IS NULL OR project_id = ?3)
             ORDER BY occurred_at, id",
        )?;
        let rows = stmt.query_map(params![period.from, period.to, request.project_id], |r| {
            Ok((
                r.get::<_, String>(0)?,
                r.get::<_, String>(1)?,
                r.get::<_, Option<String>>(2)?,
                r.get::<_, Option<String>>(3)?,
                r.get::<_, i64>(4)?,
            ))
        })?;
        for row in rows {
            let (event_type, project_id, entity_kind, entity_id, at) = row?;
            let Some(counted) = rules::classify(&event_type) else { continue };
            let Some(entity_id) = entity_id else { continue };
            let into = found.entry(project_id).or_default();
            match counted {
                Counted::TaskCompleted => {
                    into.tasks.insert(entity_id, at);
                }
                Counted::MilestoneCompleted => {
                    into.milestones.insert(entity_id, at);
                }
                Counted::Other(kind) => {
                    if still_there(conn, entity_kind.as_deref(), &entity_id)? {
                        *into.other.entry(kind).or_default() += 1;
                    }
                }
            }
        }

        let mut projects = Vec::new();
        for (project_id, work) in found {
            // A project deleted since takes its history with it; this is only a safeguard.
            let Some(project) = load_project(conn, &project_id)? else { continue };
            let progress = self.summary(conn, project.clone())?.progress;
            let milestones = report_milestones(conn, &work.milestones)?;
            let repositories = report_repositories(conn, &project_id, &work.tasks)?;
            let other_work = OtherWork::ALL
                .into_iter()
                .filter_map(|kind| work.other.get(&kind).map(|&count| ReportCount { kind, count }))
                .collect::<Vec<_>>();
            let has_work = !milestones.is_empty()
                || repositories.iter().any(|r| !r.tasks.is_empty())
                || !other_work.is_empty();
            if request.project_id.is_none() && !has_work {
                continue;
            }
            projects.push(ReportProject {
                id: project.id,
                key: project.key,
                name: project.name,
                status: project.status,
                progress,
                milestones,
                repositories,
                other_work,
            });
        }
        projects
            .sort_by(|a, b| a.name.to_lowercase().cmp(&b.name.to_lowercase()).then_with(|| a.id.cmp(&b.id)));

        let tasks_completed =
            projects.iter().flat_map(|p| &p.repositories).map(|r| r.tasks.len() as u32).sum();
        let milestones_completed = projects.iter().map(|p| p.milestones.len() as u32).sum();
        let repositories_with_work = projects
            .iter()
            .flat_map(|p| &p.repositories)
            .filter(|r| r.id.is_some() && !r.tasks.is_empty())
            .count() as u32;
        Ok(ProgressReport {
            start: period.start,
            end: period.end,
            from: period.from,
            to: period.to,
            generated_at: now,
            projects,
            tasks_completed,
            milestones_completed,
            repositories_with_work,
        })
    }
}

/// Milestones completed in the period that still exist, in the order they were completed.
fn report_milestones(
    conn: &Connection,
    completed: &HashMap<String, i64>,
) -> ServiceResult<Vec<ReportMilestone>> {
    let mut out = Vec::new();
    for (id, &at) in completed {
        let row: Option<(String, Option<i64>)> = conn
            .query_row("SELECT title, completed_at FROM milestone WHERE id = ?1", [id], |r| {
                Ok((r.get(0)?, r.get(1)?))
            })
            .optional()?;
        if let Some((title, completed_at)) = row {
            out.push(ReportMilestone {
                id: id.clone(),
                title,
                completed_at: at,
                reopened: completed_at.is_none(),
            });
        }
    }
    out.sort_by(|a, b| a.completed_at.cmp(&b.completed_at).then_with(|| a.id.cmp(&b.id)));
    Ok(out)
}

/// The project's repositories with the tasks completed in each, then the tasks tied to no
/// repository (or to one removed since) when there are any. Deleted tasks are left out.
fn report_repositories(
    conn: &Connection,
    project_id: &str,
    completed: &HashMap<String, i64>,
) -> ServiceResult<Vec<ReportRepository>> {
    let mut by_repository: HashMap<Option<String>, Vec<ReportTask>> = HashMap::new();
    let mut link_stmt = conn.prepare("SELECT * FROM task_link WHERE task_id = ?1 ORDER BY created_at, id")?;
    for (id, &at) in completed {
        let Some(task) =
            conn.query_row(&format!("{TASK_SELECT} WHERE t.id = ?1"), [id], task_from_row).optional()?
        else {
            continue;
        };
        let links = link_stmt.query_map([id], link_from_row)?.collect::<rusqlite::Result<Vec<_>>>()?;
        by_repository.entry(task.repository_id.clone()).or_default().push(ReportTask {
            id: task.id,
            display_id: task.display_id,
            title: task.title,
            priority: task.priority,
            completed_at: at,
            reopened: task.status != TaskStatus::Done,
            links,
        });
    }
    for tasks in by_repository.values_mut() {
        tasks.sort_by(|a, b| a.completed_at.cmp(&b.completed_at).then_with(|| a.id.cmp(&b.id)));
    }
    let mut out = Vec::new();
    for repository in list_repositories(conn, project_id)? {
        let tasks = by_repository.remove(&Some(repository.id.clone())).unwrap_or_default();
        out.push(ReportRepository {
            id: Some(repository.id),
            name: Some(repository.name),
            remote_url: repository.remote_url,
            tasks,
        });
    }
    // Removing a repository unties its tasks (ON DELETE SET NULL), so only `None` is left.
    let unattached: Vec<ReportTask> = by_repository.into_values().flatten().collect();
    if !unattached.is_empty() {
        let mut tasks = unattached;
        tasks.sort_by(|a, b| a.completed_at.cmp(&b.completed_at).then_with(|| a.id.cmp(&b.id)));
        out.push(ReportRepository { id: None, name: None, remote_url: None, tasks });
    }
    Ok(out)
}

/// Whether the thing an entry is about still exists. Deleted things do not count; a
/// removed context record is hidden rather than erased, and counts as deleted here.
fn still_there(conn: &Connection, kind: Option<&str>, id: &str) -> ServiceResult<bool> {
    let sql = match kind {
        Some("task") => "SELECT 1 FROM task WHERE id = ?1",
        Some("communication") => "SELECT 1 FROM communication WHERE id = ?1",
        Some("context_record") => "SELECT 1 FROM context_record WHERE id = ?1 AND archived_at IS NULL",
        Some("context_document") => "SELECT 1 FROM context_document WHERE id = ?1",
        Some("proposal") => "SELECT 1 FROM context_proposal WHERE id = ?1",
        _ => return Ok(true),
    };
    Ok(conn.query_row(sql, [id], |_| Ok(())).optional()?.is_some())
}
