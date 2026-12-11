//! The list of workspaces on this machine. Each workspace's data lives in its own file in
//! `<data dir>/workspaces/`; the registry holds names and file names only.

use std::path::{Path, PathBuf};
use std::sync::Arc;

use rusqlite::{params, Connection, OptionalExtension, Row};

use super::clock::{new_id, Clock};
use super::error::{ServiceError, ServiceResult};
use super::records::{Workspace, WorkspaceList};
use super::workspace::WorkspaceService;
use crate::domain::{input, Actor};
use crate::persistence::{self, REGISTRY_MIGRATIONS};

const REGISTRY_FILE: &str = "registry.sqlite3";
const WORKSPACES_DIR: &str = "workspaces";
const ACTIVE_KEY: &str = "active_workspace_id";
/// The workspace created when there is none.
const FIRST_WORKSPACE_NAME: &str = "Personal";

pub struct RegistryService {
    conn: Connection,
    workspaces_dir: PathBuf,
    clock: Arc<dyn Clock>,
}

impl RegistryService {
    /// Opens the registry in `data_dir`, creating it, and a first workspace, if needed.
    pub fn open(data_dir: &Path, clock: Arc<dyn Clock>) -> ServiceResult<Self> {
        let workspaces_dir = data_dir.join(WORKSPACES_DIR);
        std::fs::create_dir_all(&workspaces_dir)?;
        let conn = persistence::open(&data_dir.join(REGISTRY_FILE), REGISTRY_MIGRATIONS)?;
        let registry = Self { conn, workspaces_dir, clock };
        registry.ensure_active()?;
        Ok(registry)
    }

    /// Makes sure the active workspace exists and is not archived, creating a first one on
    /// a new installation.
    fn ensure_active(&self) -> ServiceResult<String> {
        if let Some(id) = self.active_setting()? {
            if self.find(&id)?.is_some_and(|w| w.archived_at.is_none()) {
                return Ok(id);
            }
        }
        let first: Option<String> = self
            .conn
            .query_row(
                "SELECT id FROM workspace WHERE archived_at IS NULL ORDER BY created_at, id LIMIT 1",
                [],
                |r| r.get(0),
            )
            .optional()?;
        let id = match first {
            Some(id) => id,
            None => self.insert_workspace(FIRST_WORKSPACE_NAME)?.id,
        };
        self.set_active(&id)?;
        Ok(id)
    }

    pub fn list(&self, actor: &Actor) -> ServiceResult<WorkspaceList> {
        check(actor)?;
        let mut stmt = self.conn.prepare("SELECT * FROM workspace ORDER BY created_at, id")?;
        let workspaces = stmt.query_map([], workspace_from_row)?.collect::<rusqlite::Result<_>>()?;
        Ok(WorkspaceList { workspaces, active_id: self.ensure_active()? })
    }

    pub fn create(&self, actor: &Actor, name: &str) -> ServiceResult<Workspace> {
        check(actor)?;
        let name = self.check_name(name, None)?;
        self.insert_workspace(&name)
    }

    pub fn rename(&self, actor: &Actor, id: &str, name: &str) -> ServiceResult<Workspace> {
        check(actor)?;
        self.require(id)?;
        let name = self.check_name(name, Some(id))?;
        self.conn.execute(
            "UPDATE workspace SET name = ?2, updated_at = ?3 WHERE id = ?1",
            params![id, name, self.clock.now_millis()],
        )?;
        self.require(id)
    }

    /// Hides a workspace without deleting its file. The last open workspace cannot be
    /// archived.
    pub fn archive(&self, actor: &Actor, id: &str) -> ServiceResult<()> {
        check(actor)?;
        let workspace = self.require(id)?;
        if workspace.archived_at.is_some() {
            return Ok(());
        }
        let others: i64 = self.conn.query_row(
            "SELECT count(*) FROM workspace WHERE id <> ?1 AND archived_at IS NULL",
            [id],
            |r| r.get(0),
        )?;
        if others == 0 {
            return Err(ServiceError::InvalidState {
                reason: "The only workspace cannot be archived. Create another one first.".into(),
            });
        }
        let now = self.clock.now_millis();
        self.conn.execute(
            "UPDATE workspace SET archived_at = ?2, updated_at = ?2 WHERE id = ?1",
            params![id, now],
        )?;
        self.ensure_active()?;
        Ok(())
    }

    pub fn restore(&self, actor: &Actor, id: &str) -> ServiceResult<()> {
        check(actor)?;
        let workspace = self.require(id)?;
        if workspace.archived_at.is_none() {
            return Ok(());
        }
        self.check_name(&workspace.name, Some(id))?;
        self.conn.execute(
            "UPDATE workspace SET archived_at = NULL, updated_at = ?2 WHERE id = ?1",
            params![id, self.clock.now_millis()],
        )?;
        Ok(())
    }

    pub fn switch(&self, actor: &Actor, id: &str) -> ServiceResult<()> {
        check(actor)?;
        if self.require(id)?.archived_at.is_some() {
            return Err(ServiceError::InvalidState {
                reason: "Restore this workspace before opening it.".into(),
            });
        }
        self.set_active(id)
    }

    /// Opens the active workspace's data.
    pub fn open_active(&self) -> ServiceResult<WorkspaceService> {
        let id = self.ensure_active()?;
        self.open_workspace(&id)
    }

    /// Opens one workspace's data by id, whether or not it is the active one.
    pub fn open_workspace(&self, id: &str) -> ServiceResult<WorkspaceService> {
        let file_name: String = self
            .conn
            .query_row("SELECT file_name FROM workspace WHERE id = ?1", [id], |r| r.get(0))
            .optional()?
            .ok_or_else(|| ServiceError::not_found("Workspace not found."))?;
        let service = WorkspaceService::open(&self.workspaces_dir.join(file_name), id, self.clock.clone())?;
        self.conn.execute(
            "UPDATE workspace SET last_opened_at = ?2 WHERE id = ?1",
            params![id, self.clock.now_millis()],
        )?;
        Ok(service)
    }

    // ---- Helpers -----------------------------------------------------------

    fn insert_workspace(&self, name: &str) -> ServiceResult<Workspace> {
        let id = new_id();
        let file_name = format!("{id}.sqlite3");
        let path = self.workspaces_dir.join(&file_name);
        // Create the file first, so the registry never lists a workspace without one.
        drop(WorkspaceService::open(&path, &id, self.clock.clone())?);
        let now = self.clock.now_millis();
        let inserted = self.conn.execute(
            "INSERT INTO workspace (id, name, file_name, created_at, updated_at) VALUES (?1, ?2, ?3, ?4, ?4)",
            params![id, name, file_name, now],
        );
        if let Err(e) = inserted {
            for suffix in ["", "-wal", "-shm"] {
                let _ = std::fs::remove_file(self.workspaces_dir.join(format!("{file_name}{suffix}")));
            }
            return Err(e.into());
        }
        self.require(&id)
    }

    fn check_name(&self, name: &str, except: Option<&str>) -> ServiceResult<String> {
        let name = input::required("name", "Workspace name", name)?;
        let clash: bool = self.conn.query_row(
            "SELECT EXISTS (SELECT 1 FROM workspace
                            WHERE archived_at IS NULL AND name = ?1 COLLATE NOCASE AND id IS NOT ?2)",
            params![name, except],
            |r| r.get(0),
        )?;
        if clash {
            return Err(ServiceError::conflict_on(
                "name",
                format!("A workspace named \"{name}\" already exists."),
            ));
        }
        Ok(name)
    }

    fn find(&self, id: &str) -> ServiceResult<Option<Workspace>> {
        Ok(self
            .conn
            .query_row("SELECT * FROM workspace WHERE id = ?1", [id], workspace_from_row)
            .optional()?)
    }

    fn require(&self, id: &str) -> ServiceResult<Workspace> {
        self.find(id)?.ok_or_else(|| ServiceError::not_found("Workspace not found."))
    }

    fn active_setting(&self) -> ServiceResult<Option<String>> {
        Ok(self
            .conn
            .query_row("SELECT value FROM app_setting WHERE key = ?1", [ACTIVE_KEY], |r| r.get(0))
            .optional()?)
    }

    fn set_active(&self, id: &str) -> ServiceResult<()> {
        self.conn.execute(
            "INSERT INTO app_setting (key, value, updated_at) VALUES (?1, ?2, ?3)
             ON CONFLICT (key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at",
            params![ACTIVE_KEY, id, self.clock.now_millis()],
        )?;
        Ok(())
    }
}

/// Workspaces are managed by the person at the application only.
fn check(actor: &Actor) -> ServiceResult<()> {
    Ok(actor.require_human("managing workspaces")?)
}

fn workspace_from_row(row: &Row<'_>) -> rusqlite::Result<Workspace> {
    Ok(Workspace {
        id: row.get("id")?,
        name: row.get("name")?,
        created_at: row.get("created_at")?,
        archived_at: row.get("archived_at")?,
    })
}
