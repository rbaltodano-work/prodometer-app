//! Context records and proposals.
//!
//! Records live in the database. Every change of a record's text is kept as a revision,
//! so a proposal can name the version it was based on by hash and the person can see
//! what changed underneath it. Repository documents (AGENTS.md and the like) are files:
//! a proposal for one names the hash of the bytes the agent read, and approval re-reads
//! the file and writes it only if it is still that version (or the person merged).

use rusqlite::{params, Connection, OptionalExtension, Row};

use super::clock::new_id;
use super::error::{ServiceError, ServiceResult};
use super::records::{
    ContextProposal, ContextRecord, ContextRecordInput, ContextRecordPatch, DecisionOptions,
    ProposalDecision, ProposalInput, ProposalTarget, ProposalTargetInput,
};
use super::workspace::{parse_column, Event, WorkspaceService};
use crate::domain::context::{self as rules, ContextCategory, ProposalStatus};
use crate::domain::hash::content_hash;
use crate::domain::input;
use crate::domain::{Actor, ActorKind};

const PROPOSAL_SELECT: &str = "SELECT cp.*, r.title AS record_title, r.body AS record_body,
            r.content_hash AS record_hash, d.relative_path AS document_path
     FROM context_proposal cp
     LEFT JOIN context_record r ON r.id = cp.record_id
     LEFT JOIN context_document d ON d.id = cp.document_id";

impl WorkspaceService {
    // ---- Records -----------------------------------------------------------

    /// The project's records, oldest first. Removed records are not listed.
    pub fn list_context_records(&self, actor: &Actor, project_id: &str) -> ServiceResult<Vec<ContextRecord>> {
        self.visible_project(self.conn(), actor, project_id)?;
        let mut stmt = self.conn().prepare(
            "SELECT * FROM context_record WHERE project_id = ?1 AND archived_at IS NULL
             ORDER BY created_at, id",
        )?;
        let records = stmt.query_map([project_id], record_from_row)?.collect::<rusqlite::Result<Vec<_>>>()?;
        Ok(records)
    }

    pub fn create_context_record(
        &self,
        actor: &Actor,
        input: ContextRecordInput,
    ) -> ServiceResult<ContextRecord> {
        let category = input::one_of("category", &input.category, ContextCategory::parse)?;
        rules::check_create(actor, &input.project_id, category)?;
        let title = input::required("title", "Title", &input.title)?;
        let kind = input::optional(input.kind.as_deref()).unwrap_or_else(|| "note".to_owned());
        let body = input.body.unwrap_or_default();
        self.write(|tx| {
            self.check_agent_session(tx, actor)?;
            self.visible_project(tx, actor, &input.project_id)?;
            let record = self.insert_record(tx, actor, &input.project_id, category, &kind, &title, &body)?;
            self.log(
                tx,
                actor,
                Event {
                    event_type: "context.created",
                    project_id: Some(&record.project_id),
                    entity: Some(("context_record", &record.id)),
                    description: format!("Added {} context: {}", category.as_str(), record.title),
                },
            )?;
            Ok(record)
        })
    }

    /// Edits a record the caller opened at `expected_version`. Someone else's change in
    /// between is a conflict, never an overwrite.
    pub fn update_context_record(
        &self,
        actor: &Actor,
        id: &str,
        patch: ContextRecordPatch,
        expected_version: i64,
    ) -> ServiceResult<ContextRecord> {
        self.write(|tx| {
            self.check_agent_session(tx, actor)?;
            let record = load_record(tx, id)?;
            actor.require_project_read(&record.project_id)?;
            rules::check_edit(actor, &record.project_id, record.category)?;
            if record.version != expected_version {
                return Err(ServiceError::conflict(
                    "This record was changed after you opened it. Reload it and reapply your edit.",
                ));
            }
            let title = match patch.title.as_deref() {
                Some(title) => input::required("title", "Title", title)?,
                None => record.title.clone(),
            };
            let body = patch.body.unwrap_or_else(|| record.body.clone());
            let hash = content_hash(&body);
            let now = self.now();
            tx.execute(
                "UPDATE context_record SET title = ?2, body = ?3, content_hash = ?4, version = version + 1,
                        updated_at = ?5
                 WHERE id = ?1",
                params![id, title, body, hash, now],
            )?;
            if hash != record.content_hash {
                let source = if actor.is_human() { "houston_edit" } else { "agent_update" };
                self.add_revision(tx, actor, id, &body, source, None)?;
            }
            self.log(
                tx,
                actor,
                Event {
                    event_type: "context.updated",
                    project_id: Some(&record.project_id),
                    entity: Some(("context_record", id)),
                    description: format!("Edited {} context: {title}", record.category.as_str()),
                },
            )?;
            load_record(tx, id)
        })
    }

    /// Removes a persistent or working record from the list. Its revisions stay, and a
    /// pending proposal to change it is withdrawn. Historical records are never removed.
    pub fn delete_context_record(&self, actor: &Actor, id: &str) -> ServiceResult<()> {
        self.write(|tx| {
            let record = load_record(tx, id)?;
            rules::check_delete(actor, record.category)?;
            let now = self.now();
            tx.execute(
                "UPDATE context_record SET archived_at = ?2, updated_at = ?2 WHERE id = ?1 AND archived_at IS NULL",
                params![id, now],
            )?;
            tx.execute(
                "UPDATE context_proposal
                 SET status = 'withdrawn', decided_at = ?2, decision_note = 'The record was removed.',
                     version = version + 1, updated_at = ?2
                 WHERE record_id = ?1 AND status = 'pending'",
                params![id, now],
            )?;
            self.log(
                tx,
                actor,
                Event {
                    event_type: "context.removed",
                    project_id: Some(&record.project_id),
                    entity: Some(("context_record", id)),
                    description: format!("Removed {} context: {}", record.category.as_str(), record.title),
                },
            )?;
            Ok(())
        })
    }

    // ---- Proposals ---------------------------------------------------------

    /// Newest first, optionally one project's or one status's.
    pub fn list_proposals(
        &self,
        actor: &Actor,
        project_id: Option<&str>,
        status: Option<ProposalStatus>,
    ) -> ServiceResult<Vec<ContextProposal>> {
        if let Some(id) = project_id {
            self.visible_project(self.conn(), actor, id)?;
        }
        let sql = format!(
            "{PROPOSAL_SELECT}
             WHERE (?1 IS NULL OR cp.project_id = ?1) AND (?2 IS NULL OR cp.status = ?2)
             ORDER BY cp.created_at DESC, cp.id DESC"
        );
        let mut stmt = self.conn().prepare(&sql)?;
        let proposals = stmt
            .query_map(params![project_id, status.map(ProposalStatus::as_str)], proposal_from_row)?
            .collect::<rusqlite::Result<Vec<_>>>()?;
        Ok(proposals
            .into_iter()
            .filter(|p| actor.can_see_project(&p.project_id))
            .map(|p| self.with_document_state(self.conn(), p))
            .collect())
    }

    /// An agent asks for a change to persistent context. Nothing changes until the person
    /// approves it. For an existing record, `base_hash` is the hash the agent read; it must
    /// name a version of that record, and if the record has changed since, approval needs
    /// the person to merge the two.
    pub fn propose_context_change(
        &self,
        actor: &Actor,
        input: ProposalInput,
    ) -> ServiceResult<ContextProposal> {
        rules::check_propose(actor, &input.project_id)?;
        self.write(|tx| {
            self.check_agent_session(tx, actor)?;
            self.visible_project(tx, actor, &input.project_id)?;
            let label = self.actor_label(tx, actor)?;
            let id = new_id();
            let now = self.now();
            let what = match &input.target {
                ProposalTargetInput::Record { record_id, base_hash } => {
                    let record = load_record(tx, record_id)?;
                    if record.project_id != input.project_id {
                        return Err(ServiceError::not_found("Context record not found."));
                    }
                    if record.category == ContextCategory::Historical {
                        return Err(ServiceError::InvalidState {
                            reason: "Historical records are not changed. Propose a new record instead.".into(),
                        });
                    }
                    let base_content = revision_with_hash(tx, record_id, base_hash)?.ok_or_else(|| {
                        ServiceError::InvalidInput {
                            field: "baseHash",
                            reason: "That hash does not match any version of this record. Read it again.".into(),
                        }
                    })?;
                    tx.execute(
                        "INSERT INTO context_proposal (id, project_id, target_kind, record_id, proposed_content,
                                                       base_hash, base_content, rationale, proposed_by_session_id,
                                                       proposed_by_label, created_at, updated_at)
                         VALUES (?1, ?2, 'record', ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?10)",
                        params![
                            id,
                            input.project_id,
                            record_id,
                            input.proposed_content,
                            base_hash,
                            base_content,
                            input.rationale.as_deref().map_or("", str::trim),
                            actor.session_id(),
                            label,
                            now,
                        ],
                    )?;
                    record.title
                }
                ProposalTargetInput::Document { document_id, base_hash } => {
                    let (document, file) = self.document_file(tx, document_id)?;
                    if document.project_id != input.project_id {
                        return Err(ServiceError::not_found("Document not found."));
                    }
                    if file.info.hash != *base_hash {
                        return Err(ServiceError::InvalidInput {
                            field: "baseHash",
                            reason: "The file changed since you read it, or the hash is wrong. Read it again.".into(),
                        });
                    }
                    tx.execute(
                        "INSERT INTO context_proposal (id, project_id, target_kind, document_id, proposed_content,
                                                       base_hash, base_content, rationale, proposed_by_session_id,
                                                       proposed_by_label, created_at, updated_at)
                         VALUES (?1, ?2, 'document', ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?10)",
                        params![
                            id,
                            input.project_id,
                            document_id,
                            input.proposed_content,
                            base_hash,
                            file.content,
                            input.rationale.as_deref().map_or("", str::trim),
                            actor.session_id(),
                            label,
                            now,
                        ],
                    )?;
                    document.path
                }
                ProposalTargetInput::NewRecord { title, kind } => {
                    let title = input::required("title", "Title", title)?;
                    let kind = input::optional(kind.as_deref()).unwrap_or_else(|| "note".to_owned());
                    tx.execute(
                        "INSERT INTO context_proposal (id, project_id, target_kind, new_record_title, new_record_kind,
                                                       proposed_content, base_content, rationale,
                                                       proposed_by_session_id, proposed_by_label, created_at, updated_at)
                         VALUES (?1, ?2, 'new_record', ?3, ?4, ?5, '', ?6, ?7, ?8, ?9, ?9)",
                        params![
                            id,
                            input.project_id,
                            title,
                            kind,
                            input.proposed_content,
                            input.rationale.as_deref().map_or("", str::trim),
                            actor.session_id(),
                            label,
                            now,
                        ],
                    )?;
                    title
                }
            };
            self.log(
                tx,
                actor,
                Event {
                    event_type: "context.proposed",
                    project_id: Some(&input.project_id),
                    entity: Some(("proposal", &id)),
                    description: format!("{label} proposed a change to {what}"),
                },
            )?;
            load_proposal(tx, &id).map(|p| self.with_document_state(tx, p))
        })
    }

    /// For a pending proposal to a document: what the file holds now, and whether it
    /// changed since the proposal was made. A file that cannot be read keeps the base text.
    fn with_document_state(&self, conn: &Connection, mut proposal: ContextProposal) -> ContextProposal {
        let ProposalTarget::Document { document_id, .. } = &proposal.target else { return proposal };
        if proposal.status != ProposalStatus::Pending {
            return proposal;
        }
        let base_hash: Option<String> = conn
            .query_row("SELECT base_hash FROM context_proposal WHERE id = ?1", [&proposal.id], |r| r.get(0))
            .ok()
            .flatten();
        if let Ok((_, file)) = self.document_file(conn, document_id) {
            proposal.has_conflict = base_hash.as_deref() != Some(file.info.hash.as_str());
            proposal.current_content = file.content;
        }
        proposal
    }

    /// The person approves or rejects a proposal. Approving applies the proposed text, or
    /// `edited_content` in its place. When the record changed after the proposal was made,
    /// approval without `edited_content` is refused as a conflict: the person reviews the
    /// current text and approves a merged version, or rejects.
    pub fn decide_proposal(
        &self,
        actor: &Actor,
        id: &str,
        decision: ProposalDecision,
        options: DecisionOptions,
    ) -> ServiceResult<ContextProposal> {
        self.write(|tx| {
            let proposal = load_proposal(tx, id)?;
            rules::check_decide(actor, proposal.status)?;
            let now = self.now();
            let what = target_name(&proposal.target).to_owned();
            let mut applied: Option<&str> = None;

            if decision == ProposalDecision::Approve {
                if proposal.has_conflict && options.edited_content.is_none() {
                    return Err(ServiceError::conflict(
                        "The text changed after this proposal was made. Review the current text and approve a \
                         merged version, or reject the proposal.",
                    ));
                }
                let content = options.edited_content.as_deref().unwrap_or(&proposal.proposed_content);
                let author = proposal_author(tx, id)?;
                match &proposal.target {
                    ProposalTarget::Document { document_id, .. } => {
                        // Re-read the file now: the proposal's view may be older than the disk.
                        let (_, file) = self.document_file(tx, document_id)?;
                        let base_hash: String =
                            tx.query_row("SELECT base_hash FROM context_proposal WHERE id = ?1", [id], |r| r.get(0))?;
                        if file.info.hash != base_hash && options.edited_content.is_none() {
                            return Err(ServiceError::conflict(
                                "The file changed after this proposal was made. Review the current text and approve a \
                                 merged version, or reject the proposal.",
                            ));
                        }
                        self.apply_document_change(tx, document_id, content, &file.info.hash, author.as_deref(), id)?;
                    }
                    ProposalTarget::Record { record_id, .. } => {
                        tx.execute(
                            "UPDATE context_record SET body = ?2, content_hash = ?3, version = version + 1,
                                    updated_at = ?4
                             WHERE id = ?1",
                            params![record_id, content, content_hash(content), now],
                        )?;
                        self.add_revision_by(tx, record_id, content, ActorKind::Agent, author.as_deref(), Some(id))?;
                    }
                    ProposalTarget::NewRecord { title } => {
                        let kind: Option<String> = tx.query_row(
                            "SELECT new_record_kind FROM context_proposal WHERE id = ?1",
                            [id],
                            |r| r.get(0),
                        )?;
                        self.insert_approved_record(
                            tx,
                            author.as_deref(),
                            &proposal.project_id,
                            kind.as_deref().unwrap_or("note"),
                            title,
                            content,
                        )?;
                    }
                }
                if options.edited_content.as_deref().is_some_and(|c| c != proposal.proposed_content) {
                    applied = options.edited_content.as_deref();
                }
            }

            let status = match decision {
                ProposalDecision::Approve => ProposalStatus::Approved,
                ProposalDecision::Reject => ProposalStatus::Rejected,
            };
            tx.execute(
                "UPDATE context_proposal SET status = ?2, decision_note = ?3, applied_content = ?4, decided_at = ?5,
                        version = version + 1, updated_at = ?5
                 WHERE id = ?1",
                params![id, status.as_str(), input::optional(options.note.as_deref()), applied, now],
            )?;
            let verb = match decision {
                ProposalDecision::Approve => "approved",
                ProposalDecision::Reject => "rejected",
            };
            let edits = if applied.is_some() { " with edits" } else { "" };
            self.log(
                tx,
                actor,
                Event {
                    event_type: if decision == ProposalDecision::Approve {
                        "context.proposal_approved"
                    } else {
                        "context.proposal_rejected"
                    },
                    project_id: Some(&proposal.project_id),
                    entity: Some(("proposal", id)),
                    description: format!("You {verb} {}'s change to {what}{edits}", proposal.proposed_by),
                },
            )?;
            load_proposal(tx, id).map(|p| self.with_document_state(tx, p))
        })
    }

    // ---- Writing records ---------------------------------------------------

    /// Inserts a record and its first revision, as `actor`.
    #[allow(clippy::too_many_arguments)]
    fn insert_record(
        &self,
        tx: &Connection,
        actor: &Actor,
        project_id: &str,
        category: ContextCategory,
        kind: &str,
        title: &str,
        body: &str,
    ) -> ServiceResult<ContextRecord> {
        let id = new_id();
        let now = self.now();
        tx.execute(
            "INSERT INTO context_record (id, project_id, category, kind, title, body, content_hash,
                                         created_by_kind, created_by_session_id, created_at, updated_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?10)",
            params![
                id,
                project_id,
                category.as_str(),
                kind,
                title,
                body,
                content_hash(body),
                actor.kind().as_str(),
                actor.session_id(),
                now,
            ],
        )?;
        self.add_revision(tx, actor, &id, body, "initial", None)?;
        load_record(tx, &id)
    }

    /// Inserts a persistent record written by an agent and approved by the person.
    fn insert_approved_record(
        &self,
        tx: &Connection,
        author_session: Option<&str>,
        project_id: &str,
        kind: &str,
        title: &str,
        body: &str,
    ) -> ServiceResult<()> {
        let id = new_id();
        let now = self.now();
        tx.execute(
            "INSERT INTO context_record (id, project_id, category, kind, title, body, content_hash,
                                         created_by_kind, created_by_session_id, created_at, updated_at)
             VALUES (?1, ?2, 'persistent', ?3, ?4, ?5, ?6, 'agent', ?7, ?8, ?8)",
            params![id, project_id, kind, title, body, content_hash(body), author_session, now],
        )?;
        self.add_revision_by(tx, &id, body, ActorKind::Agent, author_session, None)
    }

    fn add_revision(
        &self,
        tx: &Connection,
        actor: &Actor,
        record_id: &str,
        content: &str,
        source: &str,
        proposal_id: Option<&str>,
    ) -> ServiceResult<()> {
        let kind = match actor.kind() {
            ActorKind::Agent => "agent",
            ActorKind::Human => "human",
            ActorKind::Integration | ActorKind::System => "system",
        };
        tx.execute(
            "INSERT INTO context_revision (id, record_id, content, content_hash, source, actor_kind,
                                           actor_session_id, proposal_id, created_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)",
            params![
                new_id(),
                record_id,
                content,
                content_hash(content),
                source,
                kind,
                actor.session_id(),
                proposal_id,
                self.now()
            ],
        )?;
        Ok(())
    }

    /// A revision applied from an approved proposal: written by the agent, applied by the
    /// person's approval.
    fn add_revision_by(
        &self,
        tx: &Connection,
        record_id: &str,
        content: &str,
        author: ActorKind,
        session_id: Option<&str>,
        proposal_id: Option<&str>,
    ) -> ServiceResult<()> {
        let source = if proposal_id.is_some() { "approved_proposal" } else { "initial" };
        tx.execute(
            "INSERT INTO context_revision (id, record_id, content, content_hash, source, actor_kind,
                                           actor_session_id, proposal_id, created_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)",
            params![
                new_id(),
                record_id,
                content,
                content_hash(content),
                source,
                author.as_str(),
                session_id,
                proposal_id,
                self.now()
            ],
        )?;
        Ok(())
    }
}

fn load_record(conn: &Connection, id: &str) -> ServiceResult<ContextRecord> {
    conn.query_row(
        "SELECT * FROM context_record WHERE id = ?1 AND archived_at IS NULL",
        [id],
        record_from_row,
    )
    .optional()?
    .ok_or_else(|| ServiceError::not_found("Context record not found."))
}

fn load_proposal(conn: &Connection, id: &str) -> ServiceResult<ContextProposal> {
    let sql = format!("{PROPOSAL_SELECT} WHERE cp.id = ?1");
    conn.query_row(&sql, [id], proposal_from_row)
        .optional()?
        .ok_or_else(|| ServiceError::not_found("Proposal not found."))
}

fn proposal_author(conn: &Connection, id: &str) -> ServiceResult<Option<String>> {
    Ok(conn
        .query_row("SELECT proposed_by_session_id FROM context_proposal WHERE id = ?1", [id], |r| r.get(0))?)
}

/// The text of the record's version with this hash, if it ever had one.
fn revision_with_hash(conn: &Connection, record_id: &str, hash: &str) -> ServiceResult<Option<String>> {
    Ok(conn
        .query_row(
            "SELECT content FROM context_revision WHERE record_id = ?1 AND content_hash = ?2
             ORDER BY created_at DESC LIMIT 1",
            params![record_id, hash],
            |r| r.get(0),
        )
        .optional()?)
}

fn target_name(target: &ProposalTarget) -> &str {
    match target {
        ProposalTarget::Record { title, .. } | ProposalTarget::NewRecord { title } => title,
        ProposalTarget::Document { path, .. } => path,
    }
}

fn record_from_row(row: &Row<'_>) -> rusqlite::Result<ContextRecord> {
    Ok(ContextRecord {
        id: row.get("id")?,
        project_id: row.get("project_id")?,
        category: parse_column(row, "category", ContextCategory::parse)?,
        kind: row.get("kind")?,
        title: row.get("title")?,
        body: row.get("body")?,
        content_hash: row.get("content_hash")?,
        created_by: parse_column(row, "created_by_kind", ActorKind::parse)?,
        version: row.get("version")?,
        created_at: row.get("created_at")?,
        updated_at: row.get("updated_at")?,
    })
}

fn proposal_from_row(row: &Row<'_>) -> rusqlite::Result<ContextProposal> {
    let status = parse_column(row, "status", ProposalStatus::parse)?;
    let target_kind: String = row.get("target_kind")?;
    let base_content: String = row.get::<_, Option<String>>("base_content")?.unwrap_or_default();
    let base_hash: Option<String> = row.get("base_hash")?;
    let (target, current_content, changed) = match target_kind.as_str() {
        "record" => {
            let record_id: Option<String> = row.get("record_id")?;
            let title: Option<String> = row.get("record_title")?;
            let body: Option<String> = row.get("record_body")?;
            let hash: Option<String> = row.get("record_hash")?;
            let changed = hash.is_some() && hash != base_hash;
            (
                ProposalTarget::Record {
                    record_id: record_id.unwrap_or_default(),
                    title: title.unwrap_or_default(),
                },
                body.unwrap_or_default(),
                changed,
            )
        }
        "document" => (
            ProposalTarget::Document {
                document_id: row.get::<_, Option<String>>("document_id")?.unwrap_or_default(),
                path: row.get::<_, Option<String>>("document_path")?.unwrap_or_default(),
            },
            base_content.clone(),
            false,
        ),
        _ => (
            ProposalTarget::NewRecord {
                title: row.get::<_, Option<String>>("new_record_title")?.unwrap_or_default(),
            },
            String::new(),
            false,
        ),
    };
    Ok(ContextProposal {
        id: row.get("id")?,
        project_id: row.get("project_id")?,
        target,
        proposed_content: row.get("proposed_content")?,
        base_content,
        current_content,
        has_conflict: status == ProposalStatus::Pending && changed,
        rationale: row.get("rationale")?,
        status,
        proposed_by: row.get("proposed_by_label")?,
        decision_note: row.get("decision_note")?,
        created_at: row.get("created_at")?,
        decided_at: row.get("decided_at")?,
    })
}
