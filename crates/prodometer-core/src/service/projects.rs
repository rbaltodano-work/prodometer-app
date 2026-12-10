//! Projects, their repository associations and their milestones.

use rusqlite::{params, Connection, OptionalExtension, Row};

use super::clock::new_id;
use super::error::{ServiceError, ServiceResult};
use super::records::{
    Milestone, MilestoneInput, MilestonePatch, Project, ProjectDetail, ProjectInput, ProjectPatch,
    ProjectSummary, Repository, RepositoryInput,
};
use super::workspace::{parse_column, Event, WorkspaceService};
use crate::domain::agent::{derive_state, ReportedStatus, DEFAULT_STALE_AFTER_MILLIS};
use crate::domain::date::Date;
use crate::domain::input;
use crate::domain::progress::{self, MilestoneFact, ProgressInputs, ProgressMethod};
use crate::domain::project::{self as rules, ProjectColor, ProjectStatus};
use crate::domain::task::Priority;
use crate::domain::Actor;

const MILESTONE_ORDER: &str = "ORDER BY target_date IS NULL, target_date, created_at, id";

impl WorkspaceService {
    // ---- Reading -----------------------------------------------------------

    /// Projects the actor can see, active work first. Archived projects only on request.
    pub fn list_projects(&self, actor: &Actor, include_archived: bool) -> ServiceResult<Vec<ProjectSummary>> {
        let mut stmt = self.conn().prepare("SELECT * FROM project")?;
        let mut projects = stmt
            .query_map([], project_from_row)?
            .collect::<rusqlite::Result<Vec<_>>>()?
            .into_iter()
            .filter(|p| include_archived || p.status != ProjectStatus::Archived)
            .filter(|p| actor.can_see_project(&p.id))
            .collect::<Vec<_>>();
        projects.sort_by(|a, b| {
            a.status
                .list_order()
                .cmp(&b.status.list_order())
                .then_with(|| a.name.to_lowercase().cmp(&b.name.to_lowercase()))
        });
        projects.into_iter().map(|p| self.summary(self.conn(), p)).collect()
    }

    pub fn get_project(&self, actor: &Actor, id: &str) -> ServiceResult<ProjectDetail> {
        let project = self.visible_project(self.conn(), actor, id)?;
        self.detail(self.conn(), project)
    }

    /// The project, if the actor may see it. An agent gets the same answer whether the
    /// project is out of its reach or does not exist.
    pub(super) fn visible_project(
        &self,
        conn: &Connection,
        actor: &Actor,
        id: &str,
    ) -> ServiceResult<Project> {
        actor.require_project_read(id)?;
        load_project(conn, id)?.ok_or_else(|| ServiceError::not_found("Project not found."))
    }

    pub(super) fn summary(&self, conn: &Connection, project: Project) -> ServiceResult<ProjectSummary> {
        // Overdue is judged against today's UTC date: the core has no time zone of its own.
        // A clock outside the supported dates gives NULL, and then nothing counts as overdue.
        let today = Date::from_unix_millis_utc(self.now()).map(|d| d.to_string());
        let (total, done, in_review, blocked, overdue): (u32, u32, u32, u32, u32) = conn.query_row(
            "SELECT count(*),
                    count(*) FILTER (WHERE status = 'done'),
                    count(*) FILTER (WHERE status = 'in_review'),
                    count(*) FILTER (WHERE status <> 'done' AND is_blocked = 1),
                    count(*) FILTER (WHERE status <> 'done' AND due_date < ?2)
             FROM task WHERE project_id = ?1",
            params![&project.id, &today],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?)),
        )?;
        let milestones = list_milestones(conn, &project.id)?;
        let progress = progress::compute(
            project.progress_method,
            &ProgressInputs {
                manual_percent: project.manual_progress_pct,
                milestones: milestones
                    .iter()
                    .map(|m| MilestoneFact { weight: m.weight, completed: m.completed_at.is_some() })
                    .collect(),
                tasks_total: total,
                tasks_done: done,
            },
        );
        let now = self.now();
        let mut stmt =
            conn.prepare("SELECT reported_status, last_seen_at FROM agent_session WHERE project_id = ?1 AND ended_at IS NULL")?;
        let mut active_agents = 0;
        for row in stmt.query_map([&project.id], |r| {
            Ok((parse_column(r, "reported_status", ReportedStatus::parse)?, r.get::<_, i64>(1)?))
        })? {
            let (reported, last_seen) = row?;
            if derive_state(reported, last_seen, None, now, DEFAULT_STALE_AFTER_MILLIS).is_active() {
                active_agents += 1;
            }
        }
        let repository_count: u32 =
            conn.query_row("SELECT count(*) FROM repository WHERE project_id = ?1", [&project.id], |r| {
                r.get(0)
            })?;
        let last_activity_at: Option<i64> = conn.query_row(
            "SELECT max(occurred_at) FROM activity_event WHERE project_id = ?1",
            [&project.id],
            |r| r.get(0),
        )?;
        let next_milestone = milestones.into_iter().find(|m| m.completed_at.is_none());
        Ok(ProjectSummary {
            project,
            progress,
            open_tasks: total - done,
            in_review,
            blocked,
            overdue,
            active_agents,
            repository_count,
            next_milestone,
            last_activity_at,
        })
    }

    fn detail(&self, conn: &Connection, project: Project) -> ServiceResult<ProjectDetail> {
        let repositories = list_repositories(conn, &project.id)?;
        let milestones = list_milestones(conn, &project.id)?;
        Ok(ProjectDetail { summary: self.summary(conn, project)?, repositories, milestones })
    }

    // ---- Projects ----------------------------------------------------------

    pub fn create_project(&self, actor: &Actor, input: ProjectInput) -> ServiceResult<ProjectDetail> {
        rules::check_manage(actor)?;
        let now = self.now();
        let mut project = Project {
            id: new_id(),
            key: String::new(),
            name: String::new(),
            description: String::new(),
            business_purpose: String::new(),
            status: ProjectStatus::Planning,
            priority: Priority::Medium,
            start_date: None,
            target_date: None,
            progress_method: ProgressMethod::Manual,
            manual_progress_pct: None,
            color: ProjectColor::default(),
            version: 1,
            created_at: now,
            updated_at: now,
        };
        apply_project_patch(
            &mut project,
            ProjectPatch {
                name: Some(input.name),
                key: Some(input.key),
                description: input.description,
                business_purpose: input.business_purpose,
                status: input.status,
                priority: input.priority,
                start_date: Some(input.start_date),
                target_date: Some(input.target_date),
                progress_method: input.progress_method,
                manual_progress_pct: Some(input.manual_progress_pct),
                color: input.color,
            },
        )?;
        self.write(|tx| {
            check_key_free(tx, &project.key, &project.id)?;
            tx.execute(
                "INSERT INTO project (id, key, name, description, business_purpose, status, priority, start_date,
                                      target_date, progress_method, manual_progress_pct, color, version, created_at,
                                      updated_at)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, 1, ?13, ?13)",
                params![
                    project.id,
                    project.key,
                    project.name,
                    project.description,
                    project.business_purpose,
                    project.status.as_str(),
                    project.priority.as_str(),
                    project.start_date,
                    project.target_date,
                    project.progress_method.as_str(),
                    project.manual_progress_pct,
                    project.color.as_str(),
                    now,
                ],
            )?;
            self.log(
                tx,
                actor,
                Event {
                    event_type: "project.created",
                    project_id: Some(&project.id),
                    entity: Some(("project", &project.id)),
                    description: format!("Created project {}", project.name),
                },
            )?;
            self.detail(tx, project)
        })
    }

    /// Changes a project. With `expected_version`, refuses if someone changed it since.
    pub fn update_project(
        &self,
        actor: &Actor,
        id: &str,
        patch: ProjectPatch,
        expected_version: Option<i64>,
    ) -> ServiceResult<ProjectDetail> {
        rules::check_manage(actor)?;
        self.write(|tx| {
            let before = self.visible_project(tx, actor, id)?;
            if expected_version.is_some_and(|v| v != before.version) {
                return Err(ServiceError::conflict(
                    "This project was changed elsewhere. Reload it and try again.",
                ));
            }
            let mut project = before.clone();
            apply_project_patch(&mut project, patch)?;
            check_key_free(tx, &project.key, id)?;
            project.version += 1;
            project.updated_at = self.now();
            tx.execute(
                "UPDATE project SET key = ?2, name = ?3, description = ?4, business_purpose = ?5, status = ?6,
                        priority = ?7, start_date = ?8, target_date = ?9, progress_method = ?10,
                        manual_progress_pct = ?11, color = ?12, version = ?13, updated_at = ?14
                 WHERE id = ?1",
                params![
                    id,
                    project.key,
                    project.name,
                    project.description,
                    project.business_purpose,
                    project.status.as_str(),
                    project.priority.as_str(),
                    project.start_date,
                    project.target_date,
                    project.progress_method.as_str(),
                    project.manual_progress_pct,
                    project.color.as_str(),
                    project.version,
                    project.updated_at,
                ],
            )?;
            let (event_type, description) = if before.status == project.status {
                ("project.updated", format!("Updated project {}", project.name))
            } else {
                (
                    "project.status_changed",
                    format!(
                        "{}: status changed from {} to {}",
                        project.name,
                        before.status.label(),
                        project.status.label()
                    ),
                )
            };
            self.log(
                tx,
                actor,
                Event { event_type, project_id: Some(id), entity: Some(("project", id)), description },
            )?;
            self.detail(tx, project)
        })
    }

    /// Permanently removes the project and everything in it. `confirm_name` must match
    /// the project's name exactly.
    pub fn delete_project(&self, actor: &Actor, id: &str, confirm_name: &str) -> ServiceResult<()> {
        rules::check_manage(actor)?;
        self.write(|tx| {
            let project = self.visible_project(tx, actor, id)?;
            rules::check_delete_confirmation(&project.name, confirm_name)?;
            // Foreign keys remove or detach everything that belongs to the project.
            tx.execute("DELETE FROM project WHERE id = ?1", [id])?;
            self.log(
                tx,
                actor,
                Event {
                    event_type: "project.deleted",
                    project_id: None,
                    entity: Some(("project", id)),
                    description: format!("Deleted project {} and everything in it", project.name),
                },
            )
        })
    }

    // ---- Repositories ------------------------------------------------------

    /// Associates a repository with a project. Nothing on disk is read or changed.
    pub fn add_repository(
        &self,
        actor: &Actor,
        project_id: &str,
        input: RepositoryInput,
    ) -> ServiceResult<Repository> {
        rules::check_manage(actor)?;
        let name = input::required("name", "Repository name", &input.name)?;
        let local_path = input::optional(input.local_path.as_deref());
        let remote_url =
            input::optional(input.remote_url.as_deref()).map(|u| input::remote_url(&u)).transpose()?;
        if local_path.is_none() && remote_url.is_none() {
            return Err(ServiceError::InvalidInput {
                field: "localPath",
                reason: "Give a local folder or a remote URL.".into(),
            });
        }
        self.write(|tx| {
            let project = self.visible_project(tx, actor, project_id)?;
            if let Some(path) = &local_path {
                let taken: bool = tx.query_row(
                    "SELECT EXISTS (SELECT 1 FROM repository WHERE project_id = ?1 AND local_path = ?2)",
                    params![project_id, path],
                    |r| r.get(0),
                )?;
                if taken {
                    return Err(ServiceError::conflict_on("localPath", "That folder is already associated with this project."));
                }
            }
            let repository = Repository {
                id: new_id(),
                project_id: project_id.to_owned(),
                name,
                role: input.role.as_deref().map(str::trim).unwrap_or("").to_owned(),
                local_path,
                remote_url,
                default_branch: None,
                created_at: self.now(),
            };
            tx.execute(
                "INSERT INTO repository (id, project_id, name, role, local_path, remote_url, created_at, updated_at)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?7)",
                params![
                    repository.id,
                    repository.project_id,
                    repository.name,
                    repository.role,
                    repository.local_path,
                    repository.remote_url,
                    repository.created_at,
                ],
            )?;
            self.log(
                tx,
                actor,
                Event {
                    event_type: "repository.added",
                    project_id: Some(project_id),
                    entity: Some(("repository", &repository.id)),
                    description: format!("Added repository {} to {}", repository.name, project.name),
                },
            )?;
            Ok(repository)
        })
    }

    /// Removes the association. The repository's files are not touched.
    pub fn remove_repository(&self, actor: &Actor, id: &str) -> ServiceResult<()> {
        rules::check_manage(actor)?;
        self.write(|tx| {
            let (project_id, name): (String, String) = tx
                .query_row("SELECT project_id, name FROM repository WHERE id = ?1", [id], |r| {
                    Ok((r.get(0)?, r.get(1)?))
                })
                .optional()?
                .ok_or_else(|| ServiceError::not_found("Repository not found."))?;
            tx.execute("DELETE FROM repository WHERE id = ?1", [id])?;
            self.log(
                tx,
                actor,
                Event {
                    event_type: "repository.removed",
                    project_id: Some(&project_id),
                    entity: Some(("repository", id)),
                    description: format!("Removed repository {name}. Files on disk were not touched."),
                },
            )
        })
    }

    // ---- Milestones --------------------------------------------------------

    pub fn add_milestone(
        &self,
        actor: &Actor,
        project_id: &str,
        input: MilestoneInput,
    ) -> ServiceResult<Milestone> {
        rules::check_manage(actor)?;
        let mut milestone = Milestone {
            id: new_id(),
            project_id: project_id.to_owned(),
            title: String::new(),
            description: String::new(),
            target_date: None,
            weight: 1,
            completed_at: None,
            created_at: self.now(),
        };
        apply_milestone_patch(
            &mut milestone,
            MilestonePatch {
                title: Some(input.title),
                description: input.description,
                target_date: Some(input.target_date),
                weight: input.weight,
            },
        )?;
        self.write(|tx| {
            self.visible_project(tx, actor, project_id)?;
            tx.execute(
                "INSERT INTO milestone (id, project_id, title, description, target_date, weight, created_at, updated_at)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?7)",
                params![
                    milestone.id,
                    milestone.project_id,
                    milestone.title,
                    milestone.description,
                    milestone.target_date,
                    milestone.weight,
                    milestone.created_at,
                ],
            )?;
            self.log(
                tx,
                actor,
                Event {
                    event_type: "milestone.created",
                    project_id: Some(project_id),
                    entity: Some(("milestone", &milestone.id)),
                    description: format!("Added milestone \"{}\"", milestone.title),
                },
            )?;
            Ok(milestone)
        })
    }

    pub fn update_milestone(
        &self,
        actor: &Actor,
        id: &str,
        patch: MilestonePatch,
    ) -> ServiceResult<Milestone> {
        rules::check_manage(actor)?;
        self.write(|tx| {
            let mut milestone = load_milestone(tx, id)?;
            apply_milestone_patch(&mut milestone, patch)?;
            tx.execute(
                "UPDATE milestone SET title = ?2, description = ?3, target_date = ?4, weight = ?5, updated_at = ?6
                 WHERE id = ?1",
                params![id, milestone.title, milestone.description, milestone.target_date, milestone.weight, self.now()],
            )?;
            Ok(milestone)
        })
    }

    pub fn set_milestone_completed(
        &self,
        actor: &Actor,
        id: &str,
        completed: bool,
    ) -> ServiceResult<Milestone> {
        rules::check_manage(actor)?;
        self.write(|tx| {
            let mut milestone = load_milestone(tx, id)?;
            if milestone.completed_at.is_some() == completed {
                return Ok(milestone);
            }
            let now = self.now();
            milestone.completed_at = completed.then_some(now);
            tx.execute(
                "UPDATE milestone SET completed_at = ?2, updated_at = ?3 WHERE id = ?1",
                params![id, milestone.completed_at, now],
            )?;
            let (event_type, description) = if completed {
                ("milestone.completed", format!("Milestone complete: {}", milestone.title))
            } else {
                ("milestone.reopened", format!("Reopened milestone: {}", milestone.title))
            };
            self.log(
                tx,
                actor,
                Event {
                    event_type,
                    project_id: Some(&milestone.project_id),
                    entity: Some(("milestone", id)),
                    description,
                },
            )?;
            Ok(milestone)
        })
    }

    pub fn remove_milestone(&self, actor: &Actor, id: &str) -> ServiceResult<()> {
        rules::check_manage(actor)?;
        self.write(|tx| {
            let milestone = load_milestone(tx, id)?;
            tx.execute("DELETE FROM milestone WHERE id = ?1", [id])?;
            self.log(
                tx,
                actor,
                Event {
                    event_type: "milestone.removed",
                    project_id: Some(&milestone.project_id),
                    entity: Some(("milestone", id)),
                    description: format!("Removed milestone \"{}\"", milestone.title),
                },
            )
        })
    }
}

// ---- Validation ------------------------------------------------------------

fn apply_project_patch(project: &mut Project, patch: ProjectPatch) -> ServiceResult<()> {
    if let Some(name) = patch.name {
        project.name = input::required("name", "Project name", &name)?;
    }
    if let Some(key) = patch.key {
        project.key = input::project_key(&key)?;
    }
    if let Some(text) = patch.description {
        project.description = text.trim().to_owned();
    }
    if let Some(text) = patch.business_purpose {
        project.business_purpose = text.trim().to_owned();
    }
    if let Some(status) = patch.status {
        project.status = input::one_of("status", &status, ProjectStatus::parse)?;
    }
    if let Some(priority) = patch.priority {
        project.priority = input::one_of("priority", &priority, Priority::parse)?;
    }
    if let Some(date) = patch.start_date {
        project.start_date =
            input::optional_date("startDate", "Start date", date.as_deref())?.map(|d| d.to_string());
    }
    if let Some(date) = patch.target_date {
        project.target_date =
            input::optional_date("targetDate", "Target date", date.as_deref())?.map(|d| d.to_string());
    }
    if let Some(method) = patch.progress_method {
        project.progress_method = input::one_of("progressMethod", &method, ProgressMethod::parse)?;
    }
    if let Some(pct) = patch.manual_progress_pct {
        project.manual_progress_pct = input::percent("manualProgressPct", pct)?;
    }
    if let Some(color) = patch.color {
        project.color = input::one_of("color", &color, ProjectColor::parse)?;
    }
    Ok(())
}

fn apply_milestone_patch(milestone: &mut Milestone, patch: MilestonePatch) -> ServiceResult<()> {
    if let Some(title) = patch.title {
        milestone.title = input::required("title", "Milestone title", &title)?;
    }
    if let Some(text) = patch.description {
        milestone.description = text.trim().to_owned();
    }
    if let Some(date) = patch.target_date {
        milestone.target_date =
            input::optional_date("targetDate", "Target date", date.as_deref())?.map(|d| d.to_string());
    }
    if let Some(weight) = patch.weight {
        milestone.weight = input::weight(weight)?;
    }
    Ok(())
}

fn check_key_free(conn: &Connection, key: &str, except_id: &str) -> ServiceResult<()> {
    let taken: bool = conn.query_row(
        "SELECT EXISTS (SELECT 1 FROM project WHERE key = ?1 AND id <> ?2)",
        params![key, except_id],
        |r| r.get(0),
    )?;
    if taken {
        return Err(ServiceError::conflict_on("key", format!("Another project already uses the key {key}.")));
    }
    Ok(())
}

// ---- Rows ------------------------------------------------------------------

pub(super) fn load_project(conn: &Connection, id: &str) -> ServiceResult<Option<Project>> {
    Ok(conn.query_row("SELECT * FROM project WHERE id = ?1", [id], project_from_row).optional()?)
}

fn project_from_row(row: &Row<'_>) -> rusqlite::Result<Project> {
    Ok(Project {
        id: row.get("id")?,
        key: row.get("key")?,
        name: row.get("name")?,
        description: row.get("description")?,
        business_purpose: row.get("business_purpose")?,
        status: parse_column(row, "status", ProjectStatus::parse)?,
        priority: parse_column(row, "priority", Priority::parse)?,
        start_date: row.get("start_date")?,
        target_date: row.get("target_date")?,
        progress_method: parse_column(row, "progress_method", ProgressMethod::parse)?,
        manual_progress_pct: row.get("manual_progress_pct")?,
        color: parse_column(row, "color", ProjectColor::parse)?,
        version: row.get("version")?,
        created_at: row.get("created_at")?,
        updated_at: row.get("updated_at")?,
    })
}

pub(super) fn list_repositories(conn: &Connection, project_id: &str) -> ServiceResult<Vec<Repository>> {
    let mut stmt = conn.prepare("SELECT * FROM repository WHERE project_id = ?1 ORDER BY created_at, id")?;
    let rows = stmt.query_map([project_id], |row| {
        Ok(Repository {
            id: row.get("id")?,
            project_id: row.get("project_id")?,
            name: row.get("name")?,
            role: row.get("role")?,
            local_path: row.get("local_path")?,
            remote_url: row.get("remote_url")?,
            default_branch: row.get("default_branch")?,
            created_at: row.get("created_at")?,
        })
    })?;
    Ok(rows.collect::<rusqlite::Result<_>>()?)
}

fn milestone_from_row(row: &Row<'_>) -> rusqlite::Result<Milestone> {
    Ok(Milestone {
        id: row.get("id")?,
        project_id: row.get("project_id")?,
        title: row.get("title")?,
        description: row.get("description")?,
        target_date: row.get("target_date")?,
        weight: row.get("weight")?,
        completed_at: row.get("completed_at")?,
        created_at: row.get("created_at")?,
    })
}

fn list_milestones(conn: &Connection, project_id: &str) -> ServiceResult<Vec<Milestone>> {
    let mut stmt =
        conn.prepare(&format!("SELECT * FROM milestone WHERE project_id = ?1 {MILESTONE_ORDER}"))?;
    let rows = stmt.query_map([project_id], milestone_from_row)?;
    Ok(rows.collect::<rusqlite::Result<_>>()?)
}

fn load_milestone(conn: &Connection, id: &str) -> ServiceResult<Milestone> {
    conn.query_row("SELECT * FROM milestone WHERE id = ?1", [id], milestone_from_row)
        .optional()?
        .ok_or_else(|| ServiceError::not_found("Milestone not found."))
}
