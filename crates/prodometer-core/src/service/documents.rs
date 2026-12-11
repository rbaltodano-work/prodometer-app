//! Linked repositories on disk: Git status and diff, and the Markdown documents shown on a
//! project's Context tab.
//!
//! The file on disk is the document. The `context_document` table keeps only where it is
//! and what was last seen of it (hash, size, modification time), so a change made outside
//! Prodometer can be noticed and recorded; `context_revision` keeps a snapshot of the text
//! each time Prodometer saw it change.

use std::path::PathBuf;

use rusqlite::{params, Connection, OptionalExtension};
use serde::Serialize;

use super::clock::new_id;
use super::error::{ServiceError, ServiceResult};
use super::records::Id;
use super::workspace::{Event, WorkspaceService};
use crate::domain::hash::content_hash;
use crate::domain::Actor;
use crate::integrations::files::{self, FileError, FileInfo};
use crate::integrations::git::{self, DiffOptions, DiffSource, RepositoryDiff, RepositoryStatus};
use crate::integrations::outline::DocumentOutline;

const INSTRUCTION_FILES: [&str; 2] = ["AGENTS.md", "CLAUDE.md"];

/// Shown without being added: instruction files and README.md at the root, and docs/.
pub fn is_automatic_document(path: &str) -> bool {
    INSTRUCTION_FILES.contains(&path) || path == "README.md" || path.starts_with("docs/")
}

fn document_kind(path: &str) -> &'static str {
    if INSTRUCTION_FILES.contains(&path) {
        "agents_md"
    } else {
        "document"
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ContextDocument {
    pub id: Id,
    pub project_id: Id,
    pub repository_id: Id,
    pub repository_name: String,
    pub path: String,
    /// `agents_md` or `document`.
    pub kind: String,
    pub automatic: bool,
    pub is_missing: bool,
    pub size: Option<i64>,
    pub modified_at: Option<i64>,
    pub last_checked_at: Option<i64>,
    pub outline: Option<DocumentOutline>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ContextDocumentContent {
    pub document: ContextDocument,
    /// Untrusted: text from a file on disk.
    pub content: String,
    pub hash: String,
    /// `lf` or `crlf`.
    pub line_endings: &'static str,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UnreadableRepository {
    pub repository_id: Id,
    pub repository_name: String,
    pub reason: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DocumentList {
    pub documents: Vec<ContextDocument>,
    pub unreadable: Vec<UnreadableRepository>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DocumentCandidate {
    pub repository_id: Id,
    pub repository_name: String,
    pub path: String,
}

struct LinkedRepository {
    id: Id,
    project_id: Id,
    name: String,
    local_path: Option<String>,
}

struct StoredDocument {
    id: Id,
    project_id: Id,
    repository_id: Id,
    repository_name: String,
    path: String,
    kind: String,
    last_seen_hash: Option<String>,
    size: Option<i64>,
    modified_at: Option<i64>,
    last_checked_at: Option<i64>,
    is_missing: bool,
}

impl StoredDocument {
    fn view(&self, outline: Option<DocumentOutline>) -> ContextDocument {
        ContextDocument {
            id: self.id.clone(),
            project_id: self.project_id.clone(),
            repository_id: self.repository_id.clone(),
            repository_name: self.repository_name.clone(),
            path: self.path.clone(),
            kind: self.kind.clone(),
            automatic: is_automatic_document(&self.path),
            is_missing: self.is_missing,
            size: self.size,
            modified_at: self.modified_at,
            last_checked_at: self.last_checked_at,
            outline: if self.is_missing { None } else { outline },
        }
    }
}

const DOCUMENT_SELECT: &str = "SELECT d.id, r.project_id, d.repository_id, r.name, d.relative_path, d.kind,
            d.last_seen_hash, d.last_seen_size, d.last_modified_at, d.last_checked_at, d.is_missing
     FROM context_document d JOIN repository r ON r.id = d.repository_id";

fn document_from_row(row: &rusqlite::Row<'_>) -> rusqlite::Result<StoredDocument> {
    Ok(StoredDocument {
        id: row.get(0)?,
        project_id: row.get(1)?,
        repository_id: row.get(2)?,
        repository_name: row.get(3)?,
        path: row.get(4)?,
        kind: row.get(5)?,
        last_seen_hash: row.get(6)?,
        size: row.get(7)?,
        modified_at: row.get(8)?,
        last_checked_at: row.get(9)?,
        is_missing: row.get::<_, i64>(10)? != 0,
    })
}

fn file_error(error: FileError) -> ServiceError {
    match error {
        FileError::Invalid(reason) => ServiceError::InvalidInput { field: "path", reason },
        FileError::NotFound(reason) => ServiceError::NotFound { reason },
        FileError::Forbidden(reason) => ServiceError::Forbidden { reason },
        FileError::Changed(reason) => ServiceError::Conflict { reason, field: None },
        FileError::Io(reason) => ServiceError::InvalidState { reason },
    }
}

fn load_repository(conn: &Connection, id: &str) -> ServiceResult<LinkedRepository> {
    conn.query_row("SELECT id, project_id, name, local_path FROM repository WHERE id = ?1", [id], |r| {
        Ok(LinkedRepository { id: r.get(0)?, project_id: r.get(1)?, name: r.get(2)?, local_path: r.get(3)? })
    })
    .optional()?
    .ok_or_else(|| ServiceError::not_found("Repository not found."))
}

fn load_document(conn: &Connection, id: &str) -> ServiceResult<StoredDocument> {
    conn.query_row(&format!("{DOCUMENT_SELECT} WHERE d.id = ?1"), [id], document_from_row)
        .optional()?
        .ok_or_else(|| ServiceError::not_found("Document not found."))
}

fn root_of(repository: &LinkedRepository) -> ServiceResult<PathBuf> {
    let folder = repository.local_path.as_deref().ok_or_else(|| ServiceError::InvalidState {
        reason: "This repository has no folder on this computer.".into(),
    })?;
    files::repository_root(folder).map_err(file_error)
}

impl WorkspaceService {
    fn readable_repository(&self, actor: &Actor, id: &str) -> ServiceResult<LinkedRepository> {
        let repository = load_repository(self.conn(), id)?;
        if !actor.can_see_project(&repository.project_id) {
            return Err(ServiceError::not_found("Repository not found."));
        }
        Ok(repository)
    }

    /// What Git says about the repository's folder, read now and never stored.
    pub fn repository_status(&self, actor: &Actor, id: &str) -> ServiceResult<RepositoryStatus> {
        let repository = self.readable_repository(actor, id)?;
        let now = self.now();
        Ok(match repository.local_path.as_deref() {
            None => RepositoryStatus::unread(
                id,
                "no_folder",
                "This link has no folder on this computer, so there is nothing for Git to read.",
                now,
            ),
            Some(path) => git::read_repository(id, path, now),
        })
    }

    /// The repository compared as `source` says: against its upstream as Git last fetched
    /// it, its uncommitted work, its branch since it left the default branch, or one commit.
    pub fn repository_diff(
        &self,
        actor: &Actor,
        id: &str,
        source: &DiffSource,
        options: DiffOptions,
    ) -> ServiceResult<RepositoryDiff> {
        let repository = self.readable_repository(actor, id)?;
        let now = self.now();
        let Some(path) = repository.local_path.as_deref() else {
            let mut answer = RepositoryDiff::unread(
                id,
                "no_folder",
                "This link has no folder on this computer, so there is nothing to compare.",
                now,
            );
            answer.source = source.as_str();
            return Ok(answer);
        };
        let mut answer = match files::repository_root(path) {
            Ok(root) => git::read_diff(id, &root, now, source, options),
            Err(e) => RepositoryDiff::unread(id, "error", e.message(), now),
        };
        answer.source = source.as_str();
        Ok(answer)
    }

    fn project_repositories(&self, project_id: &str) -> ServiceResult<Vec<LinkedRepository>> {
        let mut stmt = self.conn().prepare(
            "SELECT id, project_id, name, local_path FROM repository
             WHERE project_id = ?1 AND local_path IS NOT NULL ORDER BY created_at, id",
        )?;
        let rows = stmt
            .query_map([project_id], |r| {
                Ok(LinkedRepository {
                    id: r.get(0)?,
                    project_id: r.get(1)?,
                    name: r.get(2)?,
                    local_path: r.get(3)?,
                })
            })?
            .collect::<rusqlite::Result<Vec<_>>>()?;
        Ok(rows)
    }

    /// The project's documents, after checking each linked repository on disk. A file that
    /// changed outside Prodometer since it was last seen is recorded in the history.
    pub fn list_context_documents(&self, actor: &Actor, project_id: &str) -> ServiceResult<DocumentList> {
        self.visible_project(self.conn(), actor, project_id)?;
        let mut unreadable = Vec::new();
        let mut outlines = std::collections::HashMap::new();
        for repository in self.project_repositories(project_id)? {
            let root = match root_of(&repository) {
                Ok(root) => root,
                Err(e) => {
                    unreadable.push(UnreadableRepository {
                        repository_id: repository.id.clone(),
                        repository_name: repository.name.clone(),
                        reason: e.to_string(),
                    });
                    continue;
                }
            };
            let found = files::scan(&root);
            for file in &found {
                if let Some(outline) = &file.outline {
                    outlines.insert((repository.id.clone(), file.path.clone()), outline.clone());
                }
            }
            self.write(|tx| self.sync_repository(tx, &repository, &root, &found))?;
        }
        let mut stmt = self.conn().prepare(&format!("{DOCUMENT_SELECT} WHERE r.project_id = ?1"))?;
        let stored =
            stmt.query_map([project_id], document_from_row)?.collect::<rusqlite::Result<Vec<_>>>()?;
        let order = |d: &ContextDocument| match (d.kind.as_str(), d.path.as_str()) {
            ("agents_md", _) => 0,
            (_, "README.md") => 1,
            _ => 2,
        };
        let mut documents: Vec<ContextDocument> = stored
            .iter()
            .map(|d| d.view(outlines.get(&(d.repository_id.clone(), d.path.clone())).cloned()))
            .collect();
        documents.sort_by(|a, b| {
            a.repository_name.cmp(&b.repository_name).then(order(a).cmp(&order(b))).then(a.path.cmp(&b.path))
        });
        Ok(DocumentList { documents, unreadable })
    }

    /// Brings the stored documents of one repository in line with what is on disk.
    fn sync_repository(
        &self,
        tx: &Connection,
        repository: &LinkedRepository,
        root: &std::path::Path,
        found: &[FileInfo],
    ) -> ServiceResult<()> {
        let now = self.now();
        let mut stmt = tx.prepare(&format!("{DOCUMENT_SELECT} WHERE d.repository_id = ?1"))?;
        let stored =
            stmt.query_map([&repository.id], document_from_row)?.collect::<rusqlite::Result<Vec<_>>>()?;
        let mut unseen: Vec<&FileInfo> = found.iter().collect();
        for document in stored {
            let file = unseen.iter().position(|f| f.path == document.path).map(|i| unseen.remove(i));
            match file {
                // Shown only because of where it was; gone from there, it is simply not shown.
                None if is_automatic_document(&document.path) => {
                    tx.execute("DELETE FROM context_document WHERE id = ?1", [&document.id])?;
                }
                None => {
                    if !document.is_missing {
                        tx.execute(
                            "UPDATE context_document SET is_missing = 1, last_checked_at = ?2, updated_at = ?2 WHERE id = ?1",
                            params![document.id, now],
                        )?;
                    }
                }
                Some(file) => self.observe(tx, &document, root, file)?,
            }
        }
        for file in unseen.into_iter().filter(|f| is_automatic_document(&f.path)) {
            let id = self.insert_document(tx, repository, file)?;
            if let Ok(content) = files::read(root, &file.path) {
                self.add_document_revision(tx, &id, &content.content, "initial", "system", None, None)?;
            }
        }
        Ok(())
    }

    fn observe(
        &self,
        tx: &Connection,
        document: &StoredDocument,
        root: &std::path::Path,
        file: &FileInfo,
    ) -> ServiceResult<()> {
        let now = self.now();
        if !document.is_missing && document.last_seen_hash.as_deref() == Some(file.hash.as_str()) {
            tx.execute(
                "UPDATE context_document SET last_checked_at = ?2 WHERE id = ?1",
                params![document.id, now],
            )?;
            return Ok(());
        }
        if document.last_seen_hash.as_deref().is_some_and(|h| h != file.hash) {
            if let Ok(content) = files::read(root, &file.path) {
                self.add_document_revision(
                    tx,
                    &document.id,
                    &content.content,
                    "external_change",
                    "system",
                    None,
                    None,
                )?;
            }
            self.log(
                tx,
                &Actor::System,
                Event {
                    event_type: "context.document_changed",
                    project_id: Some(&document.project_id),
                    entity: Some(("context_document", &document.id)),
                    description: format!(
                        "{} in {} was changed outside Prodometer",
                        document.path, document.repository_name
                    ),
                },
            )?;
        }
        tx.execute(
            "UPDATE context_document SET last_seen_hash = ?2, last_seen_size = ?3, last_modified_at = ?4,
                    last_checked_at = ?5, is_missing = 0, updated_at = ?5
             WHERE id = ?1",
            params![document.id, file.hash, file.size as i64, file.modified_at, now],
        )?;
        Ok(())
    }

    fn insert_document(
        &self,
        tx: &Connection,
        repository: &LinkedRepository,
        file: &FileInfo,
    ) -> ServiceResult<Id> {
        let id = new_id();
        let now = self.now();
        tx.execute(
            "INSERT INTO context_document (id, repository_id, relative_path, kind, last_seen_hash, last_seen_size,
                                           last_modified_at, last_checked_at, is_missing, created_at, updated_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, 0, ?8, ?8)",
            params![
                id,
                repository.id,
                file.path,
                document_kind(&file.path),
                file.hash,
                file.size as i64,
                file.modified_at,
                now
            ],
        )?;
        Ok(id)
    }

    #[allow(clippy::too_many_arguments)]
    fn add_document_revision(
        &self,
        tx: &Connection,
        document_id: &str,
        content: &str,
        source: &str,
        actor_kind: &str,
        session_id: Option<&str>,
        proposal_id: Option<&str>,
    ) -> ServiceResult<()> {
        tx.execute(
            "INSERT INTO context_revision (id, document_id, content, content_hash, source, actor_kind,
                                           actor_session_id, proposal_id, created_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)",
            params![
                new_id(),
                document_id,
                content,
                content_hash(content),
                source,
                actor_kind,
                session_id,
                proposal_id,
                self.now()
            ],
        )?;
        Ok(())
    }

    /// Markdown files in the project's repositories that are not shown yet.
    pub fn list_document_candidates(
        &self,
        actor: &Actor,
        project_id: &str,
    ) -> ServiceResult<Vec<DocumentCandidate>> {
        actor.require_human("adding a document")?;
        self.visible_project(self.conn(), actor, project_id)?;
        let mut candidates = Vec::new();
        for repository in self.project_repositories(project_id)? {
            let Ok(root) = root_of(&repository) else { continue };
            let shown: Vec<String> = self
                .conn()
                .prepare("SELECT relative_path FROM context_document WHERE repository_id = ?1")?
                .query_map([&repository.id], |r| r.get(0))?
                .collect::<rusqlite::Result<_>>()?;
            for file in files::scan(&root) {
                if !shown.contains(&file.path) && !is_automatic_document(&file.path) {
                    candidates.push(DocumentCandidate {
                        repository_id: repository.id.clone(),
                        repository_name: repository.name.clone(),
                        path: file.path,
                    });
                }
            }
        }
        Ok(candidates)
    }

    pub fn add_context_document(
        &self,
        actor: &Actor,
        repository_id: &str,
        path: &str,
    ) -> ServiceResult<ContextDocument> {
        actor.require_human("adding a document")?;
        let repository = load_repository(self.conn(), repository_id)?;
        let relative = files::check_relative_path(path).map_err(file_error)?;
        let root = root_of(&repository)?;
        self.write(|tx| {
            let exists: bool = tx.query_row(
                "SELECT EXISTS (SELECT 1 FROM context_document WHERE repository_id = ?1 AND relative_path = ?2)",
                params![repository_id, relative],
                |r| r.get(0),
            )?;
            if exists {
                return Err(ServiceError::conflict_on("path", format!("{relative} is already shown.")));
            }
            let file = files::read(&root, &relative).map_err(|e| match e {
                FileError::NotFound(_) => ServiceError::InvalidInput {
                    field: "path",
                    reason: format!("{relative} is not in {}.", repository.name),
                },
                other => file_error(other),
            })?;
            let id = self.insert_document(tx, &repository, &file.info)?;
            self.add_document_revision(tx, &id, &file.content, "initial", "human", None, None)?;
            self.log(
                tx,
                actor,
                Event {
                    event_type: "context.document_added",
                    project_id: Some(&repository.project_id),
                    entity: Some(("context_document", &id)),
                    description: format!("Added {relative} from {} to the project's context", repository.name),
                },
            )?;
            Ok(load_document(tx, &id)?.view(None))
        })
    }

    /// Stops showing a document added by hand. The file is not touched.
    pub fn remove_context_document(&self, actor: &Actor, id: &str) -> ServiceResult<()> {
        actor.require_human("removing a document")?;
        self.write(|tx| {
            let document = load_document(tx, id)?;
            if is_automatic_document(&document.path) {
                return Err(ServiceError::InvalidState {
                    reason: format!(
                        "{} is shown because of where it is in the repository (an instruction file, README.md or docs/), so it cannot be removed here.",
                        document.path
                    ),
                });
            }
            tx.execute("DELETE FROM context_document WHERE id = ?1", [id])?;
            self.log(
                tx,
                actor,
                Event {
                    event_type: "context.document_removed",
                    project_id: Some(&document.project_id),
                    entity: Some(("context_document", id)),
                    description: format!(
                        "Stopped showing {} from {}. The file was not touched.",
                        document.path, document.repository_name
                    ),
                },
            )?;
            Ok(())
        })
    }

    /// The document's text as it is on disk now, with the hash of its bytes.
    pub fn read_context_document(&self, actor: &Actor, id: &str) -> ServiceResult<ContextDocumentContent> {
        let document = load_document(self.conn(), id)?;
        if !actor.can_see_project(&document.project_id) {
            return Err(ServiceError::not_found("Document not found."));
        }
        let repository = load_repository(self.conn(), &document.repository_id)?;
        let root = root_of(&repository)?;
        let read = files::read(&root, &document.path);
        self.write(|tx| match &read {
            Ok(file) => self.observe(tx, &document, &root, &file.info),
            Err(FileError::NotFound(_)) => {
                tx.execute(
                    "UPDATE context_document SET is_missing = 1, last_checked_at = ?2, updated_at = ?2 WHERE id = ?1",
                    params![id, self.now()],
                )?;
                Ok(())
            }
            Err(_) => Ok(()),
        })?;
        let file = read.map_err(file_error)?;
        Ok(ContextDocumentContent {
            document: load_document(self.conn(), id)?.view(None),
            content: file.content,
            hash: file.info.hash,
            line_endings: if file.crlf { "crlf" } else { "lf" },
        })
    }

    /// Writes the file on disk if it is still the version `expected_hash` names.
    pub fn save_context_document(
        &self,
        actor: &Actor,
        id: &str,
        content: &str,
        expected_hash: &str,
    ) -> ServiceResult<ContextDocumentContent> {
        actor.require_human("editing a repository file")?;
        if expected_hash.is_empty() {
            return Err(ServiceError::InvalidInput {
                field: "hash",
                reason: "Open the file before saving it.".into(),
            });
        }
        let document = load_document(self.conn(), id)?;
        let repository = load_repository(self.conn(), &document.repository_id)?;
        let root = root_of(&repository)?;
        self.write(|tx| {
            let saved = files::write(&root, &document.path, content, expected_hash).map_err(file_error)?;
            tx.execute(
                "UPDATE context_document SET last_seen_hash = ?2, last_seen_size = ?3, last_modified_at = ?4,
                        last_checked_at = ?5, is_missing = 0, updated_at = ?5
                 WHERE id = ?1",
                params![id, saved.info.hash, saved.info.size as i64, saved.info.modified_at, self.now()],
            )?;
            self.add_document_revision(tx, id, &saved.content, "houston_edit", "human", None, None)?;
            self.log(
                tx,
                actor,
                Event {
                    event_type: "context.document_saved",
                    project_id: Some(&document.project_id),
                    entity: Some(("context_document", id)),
                    description: format!(
                        "Edited {} in {} and saved it to disk",
                        document.path, document.repository_name
                    ),
                },
            )?;
            Ok(ContextDocumentContent {
                document: load_document(tx, id)?.view(None),
                content: saved.content,
                hash: saved.info.hash,
                line_endings: if saved.crlf { "crlf" } else { "lf" },
            })
        })
    }

    /// The file behind a document, for proposals: its text and the hash of its bytes now.
    pub(super) fn document_file(
        &self,
        conn: &Connection,
        document_id: &str,
    ) -> ServiceResult<(StoredDocumentRef, files::FileContent)> {
        let document = load_document(conn, document_id)?;
        let repository = load_repository(conn, &document.repository_id)?;
        let root = root_of(&repository)?;
        let file = files::read(&root, &document.path).map_err(file_error)?;
        Ok((StoredDocumentRef { project_id: document.project_id, path: document.path, root }, file))
    }

    /// Writes an approved change to a document and records it.
    pub(super) fn apply_document_change(
        &self,
        tx: &Connection,
        document_id: &str,
        content: &str,
        current_hash: &str,
        author_session: Option<&str>,
        proposal_id: &str,
    ) -> ServiceResult<()> {
        let (document, _) = self.document_file(tx, document_id)?;
        let saved =
            files::write(&document.root, &document.path, content, current_hash).map_err(file_error)?;
        tx.execute(
            "UPDATE context_document SET last_seen_hash = ?2, last_seen_size = ?3, last_modified_at = ?4,
                    last_checked_at = ?5, is_missing = 0, updated_at = ?5
             WHERE id = ?1",
            params![document_id, saved.info.hash, saved.info.size as i64, saved.info.modified_at, self.now()],
        )?;
        self.add_document_revision(
            tx,
            document_id,
            &saved.content,
            "approved_proposal",
            "agent",
            author_session,
            Some(proposal_id),
        )
    }
}

pub(super) struct StoredDocumentRef {
    pub project_id: Id,
    pub path: String,
    pub root: PathBuf,
}
