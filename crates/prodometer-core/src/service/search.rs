//! Search across projects, tasks, communications and context records, archived ones
//! included. Matching and ranking are `domain::search`; this reads the text to match.
//!
//! Every row is read and matched in memory. A workspace is one person's work, so this
//! stays fast enough; an FTS5 index can replace the reading later without changing the
//! results.

use std::collections::BTreeMap;

use super::error::ServiceResult;
use super::records::{SearchKind, SearchResult};
use super::workspace::WorkspaceService;
use crate::domain::search::{excerpt, match_score, query_words, Searchable};
use crate::domain::Actor;

impl WorkspaceService {
    /// Things whose text contains every word of `text`, case ignored, best first. Empty
    /// text finds nothing.
    pub fn search(&self, actor: &Actor, text: &str, limit: usize) -> ServiceResult<Vec<SearchResult>> {
        actor.require_human("searching")?;
        if query_words(text).is_empty() || limit == 0 {
            return Ok(Vec::new());
        }
        let conn = self.conn();
        let names: BTreeMap<String, String> = conn
            .prepare("SELECT id, name FROM project")?
            .query_map([], |r| Ok((r.get(0)?, r.get(1)?)))?
            .collect::<rusqlite::Result<_>>()?;
        let mut found: Vec<(u32, SearchResult)> = Vec::new();
        let mut consider = |kind: SearchKind,
                            id: String,
                            project_id: Option<String>,
                            display_id: Option<String>,
                            title: String,
                            other: &[&str]| {
            let item = Searchable { title: &title, display_id: display_id.as_deref(), other };
            let Some(score) = match_score(text, &item) else { return };
            let excerpt = excerpt(text, &item);
            let project_name = project_id.as_ref().and_then(|p| names.get(p)).cloned();
            found.push((
                score,
                SearchResult { kind, id, project_id, project_name, display_id, title, excerpt },
            ));
        };

        let mut stmt = conn.prepare("SELECT id, key, name, description, business_purpose FROM project")?;
        let projects = stmt
            .query_map([], |r| {
                Ok((
                    r.get::<_, String>(0)?,
                    r.get::<_, String>(1)?,
                    r.get::<_, String>(2)?,
                    r.get::<_, String>(3)?,
                    r.get::<_, String>(4)?,
                ))
            })?
            .collect::<rusqlite::Result<Vec<_>>>()?;
        for (id, key, name, description, purpose) in projects {
            consider(SearchKind::Project, id.clone(), Some(id), Some(key), name, &[&description, &purpose]);
        }

        let mut stmt = conn.prepare(
            "SELECT t.id, t.project_id, p.key || '-' || t.number, t.title, t.description, t.acceptance_criteria
             FROM task t JOIN project p ON p.id = t.project_id",
        )?;
        let tasks = stmt
            .query_map([], |r| {
                Ok((
                    r.get::<_, String>(0)?,
                    r.get::<_, String>(1)?,
                    r.get::<_, String>(2)?,
                    r.get::<_, String>(3)?,
                    r.get::<_, String>(4)?,
                    r.get::<_, String>(5)?,
                ))
            })?
            .collect::<rusqlite::Result<Vec<_>>>()?;
        for (id, project_id, display_id, title, description, criteria) in tasks {
            consider(
                SearchKind::Task,
                id,
                Some(project_id),
                Some(display_id),
                title,
                &[&description, &criteria],
            );
        }

        let mut stmt =
            conn.prepare("SELECT id, project_id, subject, body, counterpart FROM communication")?;
        let communications = stmt
            .query_map([], |r| {
                Ok((
                    r.get::<_, String>(0)?,
                    r.get::<_, Option<String>>(1)?,
                    r.get::<_, String>(2)?,
                    r.get::<_, String>(3)?,
                    r.get::<_, String>(4)?,
                ))
            })?
            .collect::<rusqlite::Result<Vec<_>>>()?;
        for (id, project_id, subject, body, counterpart) in communications {
            consider(SearchKind::Communication, id, project_id, None, subject, &[&body, &counterpart]);
        }

        let mut stmt =
            conn.prepare("SELECT id, project_id, title, body FROM context_record WHERE archived_at IS NULL")?;
        let records = stmt
            .query_map([], |r| {
                Ok((
                    r.get::<_, String>(0)?,
                    r.get::<_, String>(1)?,
                    r.get::<_, String>(2)?,
                    r.get::<_, String>(3)?,
                ))
            })?
            .collect::<rusqlite::Result<Vec<_>>>()?;
        for (id, project_id, title, body) in records {
            consider(SearchKind::Context, id, Some(project_id), None, title, &[&body]);
        }

        found.sort_by(|(score_a, a), (score_b, b)| {
            score_b
                .cmp(score_a)
                .then(kind_order(a.kind).cmp(&kind_order(b.kind)))
                .then_with(|| a.title.to_lowercase().cmp(&b.title.to_lowercase()))
        });
        Ok(found.into_iter().take(limit).map(|(_, result)| result).collect())
    }
}

fn kind_order(kind: SearchKind) -> u8 {
    match kind {
        SearchKind::Project => 0,
        SearchKind::Task => 1,
        SearchKind::Context => 2,
        SearchKind::Communication => 3,
    }
}
