//! Reviewing a task's changes: the diff of each commit linked to it, read from the linked
//! repositories with Git; comments on its lines; the files the person has looked at; the
//! files the agent asked them to look at closely; changed files outside the scope the agent
//! declared; and, when the person turns it on, the state of its pull requests on GitHub.
//!
//! Git and GitHub are only read. The diffs are read again each time and never stored.

use std::collections::{BTreeSet, HashSet};

use rusqlite::{params, OptionalExtension};
use serde::Serialize;

use super::error::{ServiceError, ServiceResult};
use super::records::{CommentAnchor, CommentKind, Id, ReviewFocus, TaskComment, Timestamp};
use super::tasks::{facts, visible_task};
use super::workspace::{Event, WorkspaceService};
use crate::domain::input;
use crate::domain::scope::{normalize, outside_scopes, DeclaredScope};
use crate::domain::task as rules;
use crate::domain::Actor;
use crate::integrations::files;
use crate::integrations::git::{self, DiffFile, DiffOptions, DiffSource, RepositoryCommit};
use crate::integrations::github::{self, PullRequestStatus};

/// The setting that turns on reading pull requests with the GitHub CLI.
const GITHUB_SETTING: &str = "github.read_pull_requests";

/// One changed file in a commit, with what the review knows about it.
#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ReviewFile {
    #[serde(flatten)]
    pub file: DiffFile,
    /// The person marked this file, in this commit, as looked at.
    pub viewed: bool,
    /// Why the agent asked for this file to be looked at closely, when it did.
    pub focus_note: Option<String>,
    /// The agent declared a scope and this file is not in it.
    pub outside_scope: bool,
}

/// One commit linked to the task, compared with its parent.
#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct CommitChanges {
    /// The hash as it was linked (it may be abbreviated).
    pub sha: String,
    pub repository_id: Option<Id>,
    pub repository_name: Option<String>,
    /// ok, not_found, no_folder, too_large, git_missing or error.
    pub state: &'static str,
    pub message: Option<String>,
    pub commit: Option<RepositoryCommit>,
    pub files: Vec<ReviewFile>,
    pub omitted_files: u32,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct TaskChanges {
    pub task_id: Id,
    pub checked_at: Timestamp,
    /// In the order they were linked.
    pub commits: Vec<CommitChanges>,
    /// What the agent asked the reviewer to look at closely when it submitted the task.
    pub focus: Vec<ReviewFocus>,
    /// The paths the task's agent sessions declared they would change; empty when none did.
    pub declared_scope: Vec<String>,
    /// Changed files no declared scope contains. Empty when no scope was declared.
    pub outside_scope: Vec<String>,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct GithubSettings {
    /// Pull requests linked to tasks may be read with the GitHub CLI.
    pub enabled: bool,
    /// The installed GitHub CLI's version, or null when there is none.
    pub cli_version: Option<String>,
}

struct LinkedRepo {
    id: Id,
    name: String,
    path: String,
}

impl WorkspaceService {
    /// The diff of every commit linked to the task, each found in the project's linked
    /// repositories, with the review's comments, marks and warnings.
    pub fn task_changes(
        &self,
        actor: &Actor,
        task_id: &str,
        options: DiffOptions,
    ) -> ServiceResult<TaskChanges> {
        let conn = self.conn();
        let task = visible_task(conn, actor, task_id)?;
        let now = self.now();

        let mut stmt = conn.prepare(
            "SELECT commit_sha, repository_id FROM task_link
             WHERE task_id = ?1 AND kind = 'commit' ORDER BY created_at, id",
        )?;
        let links = stmt
            .query_map([task_id], |r| Ok((r.get::<_, String>(0)?, r.get::<_, Option<String>>(1)?)))?
            .collect::<rusqlite::Result<Vec<_>>>()?;

        let mut stmt = conn.prepare(
            "SELECT id, name, local_path FROM repository
             WHERE project_id = ?1 AND local_path IS NOT NULL ORDER BY created_at, id",
        )?;
        let repositories = stmt
            .query_map([&task.project_id], |r| {
                Ok(LinkedRepo { id: r.get(0)?, name: r.get(1)?, path: r.get(2)? })
            })?
            .collect::<rusqlite::Result<Vec<_>>>()?;

        let mut stmt = conn.prepare("SELECT commit_sha, path FROM task_file_viewed WHERE task_id = ?1")?;
        let viewed = stmt
            .query_map([task_id], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?)))?
            .collect::<rusqlite::Result<HashSet<_>>>()?;

        let mut stmt =
            conn.prepare("SELECT path, note FROM task_review_focus WHERE task_id = ?1 ORDER BY sort_order")?;
        let focus = stmt
            .query_map([task_id], |r| Ok(ReviewFocus { path: r.get(0)?, note: r.get(1)? }))?
            .collect::<rusqlite::Result<Vec<_>>>()?;

        // The scopes declared by the sessions that worked on the task: the one holding it,
        // any that reported it as their task, and any that linked a commit to it.
        let mut stmt = conn.prepare(
            "SELECT DISTINCT w.session_id, w.repository_id, w.path_pattern FROM work_scope w
             WHERE w.session_id IN (
                 SELECT assignee_session_id FROM task WHERE id = ?1 AND assignee_session_id IS NOT NULL
                 UNION SELECT id FROM agent_session WHERE task_id = ?1
                 UNION SELECT added_by_session_id FROM task_link WHERE task_id = ?1 AND added_by_session_id IS NOT NULL)
             ORDER BY w.path_pattern",
        )?;
        let scopes = stmt
            .query_map([task_id], |r| {
                Ok((r.get::<_, String>(0)?, r.get::<_, Option<String>>(1)?, r.get::<_, String>(2)?))
            })?
            .collect::<rusqlite::Result<Vec<_>>>()?
            .into_iter()
            .filter_map(|(session_id, repository_id, pattern)| {
                normalize(&pattern).ok().map(|segments| DeclaredScope { session_id, repository_id, segments })
            })
            .collect::<Vec<_>>();
        let declared_scope: Vec<String> = scopes
            .iter()
            .map(|s| if s.segments.is_empty() { ".".to_owned() } else { s.segments.join("/") })
            .collect::<BTreeSet<_>>()
            .into_iter()
            .collect();

        let mut commits = Vec::new();
        let mut outside_all = BTreeSet::new();
        for (sha, link_repository) in links {
            let mut changes = self.commit_changes(
                &sha,
                link_repository.as_deref(),
                task.repository_id.as_deref(),
                &repositories,
                now,
                options,
            );
            let paths: Vec<String> = changes.files.iter().map(|f| f.file.path.clone()).collect();
            let outside: HashSet<String> = if scopes.is_empty() {
                HashSet::new()
            } else {
                outside_scopes(&paths, &scopes, changes.repository_id.as_deref()).into_iter().collect()
            };
            for f in &mut changes.files {
                f.viewed = viewed.contains(&(sha.clone(), f.file.path.clone()));
                f.focus_note =
                    focus.iter().find(|x| covers_path(&x.path, &f.file.path)).map(|x| x.note.clone());
                f.outside_scope = outside.contains(&f.file.path);
            }
            outside_all.extend(outside);
            commits.push(changes);
        }

        Ok(TaskChanges {
            task_id: task.id,
            checked_at: now,
            commits,
            focus,
            declared_scope,
            outside_scope: outside_all.into_iter().collect(),
        })
    }

    /// One linked commit: found in the repository the link names, else the task's, else any
    /// of the project's linked folders.
    fn commit_changes(
        &self,
        sha: &str,
        link_repository: Option<&str>,
        task_repository: Option<&str>,
        repositories: &[LinkedRepo],
        now: i64,
        options: DiffOptions,
    ) -> CommitChanges {
        let mut ordered: Vec<&LinkedRepo> = Vec::new();
        for wanted in [link_repository, task_repository].into_iter().flatten() {
            if let Some(r) = repositories.iter().find(|r| r.id == wanted) {
                ordered.push(r);
            }
        }
        for r in repositories {
            if !ordered.iter().any(|o| o.id == r.id) {
                ordered.push(r);
            }
        }
        let unread = |state, message: String| CommitChanges {
            sha: sha.to_owned(),
            repository_id: None,
            repository_name: None,
            state,
            message: Some(message),
            commit: None,
            files: Vec::new(),
            omitted_files: 0,
        };
        if ordered.is_empty() {
            return unread(
                "no_folder",
                "The project has no repository folder on this computer, so the commit cannot be read.".into(),
            );
        }
        for repository in ordered {
            let Ok(root) = files::repository_root(&repository.path) else { continue };
            if git::resolve_commit(&root, sha).is_none() {
                continue;
            }
            let diff =
                git::read_diff(&repository.id, &root, now, &DiffSource::Commit(sha.to_owned()), options);
            return CommitChanges {
                sha: sha.to_owned(),
                repository_id: Some(repository.id.clone()),
                repository_name: Some(repository.name.clone()),
                state: diff.state,
                message: diff.message,
                commit: diff.commit,
                files: diff
                    .files
                    .into_iter()
                    .map(|file| ReviewFile { file, viewed: false, focus_note: None, outside_scope: false })
                    .collect(),
                omitted_files: diff.omitted_files,
            };
        }
        if git::git_version().is_none() {
            return unread(
                "git_missing",
                "Git is not installed on this computer, or is not on the PATH.".into(),
            );
        }
        unread(
            "not_found",
            "No linked repository on this computer has this commit. It may not be fetched yet, or it may be in a folder the project does not link.".into(),
        )
    }

    /// A comment on lines of a file in one of the task's commits. The person, or the agent
    /// holding the task, may leave one; the agent reads them with the task.
    pub fn add_line_comment(
        &self,
        actor: &Actor,
        task_id: &str,
        anchor: CommentAnchor,
        body: &str,
    ) -> ServiceResult<TaskComment> {
        let commit_sha = input::commit_sha(&anchor.commit_sha)?;
        let path = check_label_path(&anchor.path)?;
        if anchor.line_start == 0 || anchor.line_end < anchor.line_start {
            return Err(ServiceError::InvalidInput {
                field: "lines",
                reason: "Pick the lines the comment is about.".into(),
            });
        }
        self.write(|tx| {
            self.check_agent_session(tx, actor)?;
            let task = visible_task(tx, actor, task_id)?;
            rules::check_report(actor, &facts(tx, &task)?)?;
            let body = input::required("body", "Comment", body)?;
            require_linked_commit(tx, task_id, &commit_sha)?;
            if let Some(repository_id) = anchor.repository_id.as_deref() {
                let ours: bool = tx.query_row(
                    "SELECT EXISTS (SELECT 1 FROM repository WHERE id = ?1 AND project_id = ?2)",
                    params![repository_id, task.project_id],
                    |r| r.get(0),
                )?;
                if !ours {
                    return Err(ServiceError::InvalidInput {
                        field: "repositoryId",
                        reason: "That repository does not belong to this project.".into(),
                    });
                }
            }
            let kind = if actor.is_human() { CommentKind::Comment } else { CommentKind::Progress };
            let mut comment = self.insert_comment(tx, actor, task_id, kind, &body)?;
            let anchor = CommentAnchor { commit_sha, path, ..anchor };
            tx.execute(
                "INSERT INTO task_comment_anchor (comment_id, repository_id, commit_sha, path, side, line_start, line_end)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
                params![
                    comment.id,
                    anchor.repository_id,
                    anchor.commit_sha,
                    anchor.path,
                    anchor.side.as_str(),
                    anchor.line_start,
                    anchor.line_end,
                ],
            )?;
            let lines = if anchor.line_start == anchor.line_end {
                format!("line {}", anchor.line_start)
            } else {
                format!("lines {}–{}", anchor.line_start, anchor.line_end)
            };
            self.log_task(
                tx,
                actor,
                &task,
                "task.line_comment",
                format!("Comment on {} {lines} in {}", anchor.path, task.display_id),
            )?;
            comment.anchor = Some(anchor);
            Ok(comment)
        })
    }

    /// Marks a file of one of the task's commits as looked at, or not.
    pub fn set_file_viewed(
        &self,
        actor: &Actor,
        task_id: &str,
        commit_sha: &str,
        path: &str,
        viewed: bool,
    ) -> ServiceResult<()> {
        let commit_sha = input::commit_sha(commit_sha)?;
        let path = check_label_path(path)?;
        self.write(|tx| {
            let task = visible_task(tx, actor, task_id)?;
            rules::check_mark_viewed(actor, &facts(tx, &task)?)?;
            require_linked_commit(tx, task_id, &commit_sha)?;
            if viewed {
                tx.execute(
                    "INSERT INTO task_file_viewed (task_id, commit_sha, path, viewed_at) VALUES (?1, ?2, ?3, ?4)
                     ON CONFLICT (task_id, commit_sha, path) DO UPDATE SET viewed_at = excluded.viewed_at",
                    params![task_id, commit_sha, path, self.now()],
                )?;
            } else {
                tx.execute(
                    "DELETE FROM task_file_viewed WHERE task_id = ?1 AND commit_sha = ?2 AND path = ?3",
                    params![task_id, commit_sha, path],
                )?;
            }
            Ok(())
        })
    }

    // ---- GitHub -------------------------------------------------------------

    pub fn github_settings(&self, actor: &Actor) -> ServiceResult<GithubSettings> {
        actor.require_human("reading the GitHub settings")?;
        Ok(GithubSettings { enabled: self.github_enabled()?, cli_version: github::gh_version() })
    }

    /// Turns reading pull requests with the GitHub CLI on or off. Off by default: nothing
    /// reaches GitHub until the person says so.
    pub fn set_github_enabled(&self, actor: &Actor, enabled: bool) -> ServiceResult<GithubSettings> {
        actor.require_human("changing the GitHub settings")?;
        self.write(|tx| {
            tx.execute(
                "INSERT INTO setting (key, value, updated_at) VALUES (?1, ?2, ?3)
                 ON CONFLICT (key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at",
                params![GITHUB_SETTING, if enabled { "1" } else { "0" }, self.now()],
            )?;
            self.log(
                tx,
                actor,
                Event {
                    event_type: "settings.github",
                    project_id: None,
                    entity: None,
                    description: if enabled {
                        "Turned on reading pull requests with the GitHub CLI".into()
                    } else {
                        "Turned off reading pull requests with the GitHub CLI".into()
                    },
                },
            )
        })?;
        self.github_settings(actor)
    }

    fn github_enabled(&self) -> ServiceResult<bool> {
        let value: Option<String> = self
            .conn()
            .query_row("SELECT value FROM setting WHERE key = ?1", [GITHUB_SETTING], |r| r.get(0))
            .optional()?;
        Ok(value.as_deref() == Some("1"))
    }

    /// The state, review and checks of a pull request linked to a task, read now with the
    /// GitHub CLI. The address comes from the stored link, never from the caller.
    pub fn pull_request_status(&self, actor: &Actor, link_id: &str) -> ServiceResult<PullRequestStatus> {
        let (task_id, url): (String, Option<String>) = self
            .conn()
            .query_row(
                "SELECT task_id, url FROM task_link WHERE id = ?1 AND kind = 'pull_request'",
                [link_id],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .optional()?
            .ok_or_else(|| ServiceError::not_found("Pull request link not found."))?;
        visible_task(self.conn(), actor, &task_id)?;
        let url = url.unwrap_or_default();
        let now = self.now();
        if !self.github_enabled()? {
            return Ok(PullRequestStatus::unread(
                &url,
                "off",
                "Reading pull requests from GitHub is off. Turn it on in Settings.",
                now,
            ));
        }
        Ok(github::read_pull_request(&url, now))
    }
}

/// A repository-relative path as a label: forward slashes, not empty, not absolute.
fn check_label_path(path: &str) -> ServiceResult<String> {
    let trimmed = path.trim();
    if trimmed.is_empty() || trimmed.len() > 1024 || trimmed.starts_with('/') || trimmed.contains('\0') {
        return Err(ServiceError::InvalidInput {
            field: "path",
            reason: "Give the file's path in the repository.".into(),
        });
    }
    Ok(trimmed.to_owned())
}

fn require_linked_commit(conn: &rusqlite::Connection, task_id: &str, sha: &str) -> ServiceResult<()> {
    let linked: bool = conn.query_row(
        "SELECT EXISTS (SELECT 1 FROM task_link WHERE task_id = ?1 AND kind = 'commit' AND commit_sha = ?2)",
        params![task_id, sha],
        |r| r.get(0),
    )?;
    if linked {
        Ok(())
    } else {
        Err(ServiceError::InvalidInput {
            field: "commitSha",
            reason: "That commit is not linked to this task.".into(),
        })
    }
}

/// A focus path names a file, or a folder of files.
fn covers_path(focus: &str, path: &str) -> bool {
    path.eq_ignore_ascii_case(focus)
        || (path.as_bytes().get(focus.len()) == Some(&b'/')
            && path.get(..focus.len()).is_some_and(|start| start.eq_ignore_ascii_case(focus)))
}
