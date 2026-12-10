//! The Inbox and the Overview.
//!
//! Notifications that follow from the data (a task waiting for review, a blocked task, a
//! deadline, a claim held by a session that went quiet, a proposal, an open request) are
//! derived from it whenever the Inbox is read, so they cannot drift out of step. One
//! notification is kept per underlying thing (`dedupe_key`). When the thing no longer
//! needs attention its notification is resolved; one the person dismissed is not raised
//! again for the same thing.

use std::collections::{BTreeMap, BTreeSet};

use rusqlite::{params, Connection, OptionalExtension, Row};

use super::clock::new_id;
use super::error::{ServiceError, ServiceResult};
use super::records::{
    ActivityFilter, Notification, Overview, OverviewAgent, PriorityItem, ProposalTarget, Task, TaskAssignee,
    TaskFilter,
};
use super::workspace::WorkspaceService;
use crate::domain::agent::{derive_state, ReportedStatus, SessionState, DEFAULT_STALE_AFTER_MILLIS};
use crate::domain::attention::{assess, compare, Attention, AttentionInput};
use crate::domain::context::ProposalStatus;
use crate::domain::task::TaskStatus;
use crate::domain::{Actor, Date};

/// How many of each the Overview shows.
const OVERVIEW_PRIORITIES: usize = 8;
const OVERVIEW_NOTIFICATIONS: usize = 6;
const OVERVIEW_ACTIVITY: u32 = 8;

/// A deadline this close, in days, raises a notification.
const DEADLINE_NOTICE_DAYS: i64 = 3;

/// What one notification should say.
struct Wanted {
    kind: &'static str,
    severity: &'static str,
    title: String,
    body: String,
    project_id: Option<String>,
    entity_kind: &'static str,
    entity_id: String,
}

impl WorkspaceService {
    // ---- Inbox -------------------------------------------------------------

    /// Open notifications, most severe and newest first; with `include_closed`, resolved
    /// and dismissed ones after them.
    pub fn list_notifications(
        &self,
        actor: &Actor,
        include_closed: bool,
    ) -> ServiceResult<Vec<Notification>> {
        actor.require_human("reading the Inbox")?;
        self.write(|tx| self.sync_notifications(tx))?;
        let mut stmt = self.conn().prepare(
            "SELECT * FROM notification
             WHERE ?1 = 1 OR state = 'open'
             ORDER BY state <> 'open',
                      CASE severity WHEN 'urgent' THEN 0 WHEN 'attention' THEN 1 ELSE 2 END,
                      created_at DESC, id DESC",
        )?;
        let rows =
            stmt.query_map([include_closed], notification_from_row)?.collect::<rusqlite::Result<Vec<_>>>()?;
        Ok(rows)
    }

    pub fn mark_notification_read(&self, actor: &Actor, id: &str, read: bool) -> ServiceResult<()> {
        actor.require_human("changing the Inbox")?;
        self.write(|tx| {
            let changed = tx.execute(
                "UPDATE notification SET is_read = ?2, updated_at = ?3 WHERE id = ?1",
                params![id, read, self.now()],
            )?;
            if changed == 0 {
                return Err(ServiceError::not_found("Notification not found."));
            }
            Ok(())
        })
    }

    /// `state` is `resolved` or `dismissed`. A dismissed notification is not raised again
    /// for the same thing.
    pub fn close_notification(&self, actor: &Actor, id: &str, state: &str) -> ServiceResult<()> {
        actor.require_human("changing the Inbox")?;
        if !matches!(state, "resolved" | "dismissed") {
            return Err(ServiceError::InvalidInput {
                field: "state",
                reason: format!("Unknown value \"{state}\"."),
            });
        }
        self.write(|tx| {
            let now = self.now();
            let changed = tx.execute(
                "UPDATE notification SET state = ?2, is_read = 1, closed_at = ?3, updated_at = ?3 WHERE id = ?1",
                params![id, state, now],
            )?;
            if changed == 0 {
                return Err(ServiceError::not_found("Notification not found."));
            }
            Ok(())
        })
    }

    /// Brings the derived notifications in step with the data. Runs inside the caller's
    /// transaction.
    fn sync_notifications(&self, tx: &Connection) -> ServiceResult<()> {
        let now = self.now();
        let today = Date::from_unix_millis_utc(now);
        let mut wanted: BTreeMap<String, Wanted> = BTreeMap::new();

        let tasks = self.list_tasks(&Actor::System, &TaskFilter::default())?;
        for task in tasks.iter().filter(|t| t.status != TaskStatus::Done) {
            let project = Some(task.project_id.clone());
            let id = task.id.clone();
            if task.status == TaskStatus::InReview {
                wanted.insert(
                    format!("task_review:{id}"),
                    Wanted {
                        kind: "task_review",
                        severity: "attention",
                        title: format!("Review {}: {}", task.display_id, task.title),
                        body: task
                            .review_summary
                            .clone()
                            .unwrap_or_else(|| "Submitted for review.".to_owned()),
                        project_id: project.clone(),
                        entity_kind: "task",
                        entity_id: id.clone(),
                    },
                );
            }
            if task.is_blocked {
                wanted.insert(
                    format!("blocker:{id}"),
                    Wanted {
                        kind: "agent_blocker",
                        severity: "urgent",
                        title: format!("Blocked: {} {}", task.display_id, task.title),
                        body: task.blocked_reason.clone().unwrap_or_default(),
                        project_id: project.clone(),
                        entity_kind: "task",
                        entity_id: id.clone(),
                    },
                );
            }
            if let (Some(today), Some(due_text)) = (today, task.due_date.as_deref()) {
                if let Some(due) = Date::parse(due_text) {
                    let days = today.days_until(due);
                    let notice = if days < 0 {
                        Some((
                            "urgent",
                            format!("Overdue: {} {}", task.display_id, task.title),
                            format!("Was due {due_text}."),
                        ))
                    } else if days <= DEADLINE_NOTICE_DAYS {
                        let when = match days {
                            0 => "today".to_owned(),
                            1 => "in 1 day".to_owned(),
                            n => format!("in {n} days"),
                        };
                        Some((
                            "attention",
                            format!("Due {when}: {} {}", task.display_id, task.title),
                            format!("Due {due_text}."),
                        ))
                    } else {
                        None
                    };
                    if let Some((severity, title, body)) = notice {
                        wanted.insert(
                            format!("deadline:{id}:{due_text}"),
                            Wanted {
                                kind: "deadline",
                                severity,
                                title,
                                body,
                                project_id: project.clone(),
                                entity_kind: "task",
                                entity_id: id.clone(),
                            },
                        );
                    }
                }
            }
            if let Some(TaskAssignee::Agent { session_id, agent_name }) = &task.assignee {
                let state = session_state(tx, session_id, now)?;
                if matches!(state, SessionState::Stale | SessionState::Ended) {
                    wanted.insert(
                        format!("stale_claim:{id}"),
                        Wanted {
                            kind: "stale_claim",
                            severity: "attention",
                            title: format!("{} is held by a session that has gone quiet", task.display_id),
                            body: format!(
                                "{agent_name} is {}. Release the task to make it available again.",
                                state.as_str()
                            ),
                            project_id: project.clone(),
                            entity_kind: "task",
                            entity_id: id.clone(),
                        },
                    );
                }
            }
        }

        for proposal in self.list_proposals(&Actor::System, None, Some(ProposalStatus::Pending))? {
            let what = match &proposal.target {
                ProposalTarget::Record { title, .. } | ProposalTarget::NewRecord { title } => title.clone(),
                ProposalTarget::Document { path, .. } => path.clone(),
            };
            wanted.insert(
                format!("proposal:{}", proposal.id),
                Wanted {
                    kind: "context_approval",
                    severity: "attention",
                    title: format!("Approve change to {what}"),
                    body: format!("Proposed by {}.", proposal.proposed_by),
                    project_id: Some(proposal.project_id.clone()),
                    entity_kind: "proposal",
                    entity_id: proposal.id,
                },
            );
        }

        let mut stmt = tx.prepare(
            "SELECT id, project_id, subject, counterpart FROM communication WHERE is_request = 1 AND status = 'open'",
        )?;
        let requests = stmt
            .query_map([], |r| {
                Ok((
                    r.get::<_, String>(0)?,
                    r.get::<_, Option<String>>(1)?,
                    r.get::<_, String>(2)?,
                    r.get::<_, String>(3)?,
                ))
            })?
            .collect::<rusqlite::Result<Vec<_>>>()?;
        for (id, project_id, subject, counterpart) in requests {
            wanted.insert(
                format!("request:{id}"),
                Wanted {
                    kind: "manual_request",
                    severity: "attention",
                    title: format!("Request: {subject}"),
                    body: if counterpart.is_empty() { String::new() } else { format!("From {counterpart}.") },
                    project_id,
                    entity_kind: "communication",
                    entity_id: id,
                },
            );
        }

        // Resolve what no longer applies; refresh the wording of what still does.
        let mut stmt = tx.prepare(
            "SELECT id, dedupe_key FROM notification WHERE state = 'open' AND dedupe_key IS NOT NULL",
        )?;
        let open = stmt
            .query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?)))?
            .collect::<rusqlite::Result<Vec<_>>>()?;
        for (id, key) in &open {
            match wanted.get(key) {
                None => {
                    tx.execute(
                        "UPDATE notification SET state = 'resolved', closed_at = ?2, updated_at = ?2 WHERE id = ?1",
                        params![id, now],
                    )?;
                }
                Some(w) => {
                    tx.execute(
                        "UPDATE notification SET kind = ?2, severity = ?3, title = ?4, body = ?5, project_id = ?6,
                                entity_kind = ?7, entity_id = ?8, updated_at = ?9
                         WHERE id = ?1",
                        params![id, w.kind, w.severity, w.title, w.body, w.project_id, w.entity_kind, w.entity_id, now],
                    )?;
                }
            }
        }

        // Raise what is new. A dismissed one stays dismissed.
        let mut stmt = tx.prepare(
            "SELECT dedupe_key FROM notification WHERE dedupe_key IS NOT NULL AND state IN ('open', 'dismissed')",
        )?;
        let known =
            stmt.query_map([], |r| r.get::<_, String>(0))?.collect::<rusqlite::Result<BTreeSet<_>>>()?;
        for (key, w) in &wanted {
            if known.contains(key) {
                continue;
            }
            tx.execute(
                "INSERT INTO notification (id, kind, severity, title, body, project_id, entity_kind, entity_id,
                                           dedupe_key, created_at, updated_at)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?10)",
                params![new_id(), w.kind, w.severity, w.title, w.body, w.project_id, w.entity_kind, w.entity_id, key, now],
            )?;
        }
        Ok(())
    }

    // ---- Overview ----------------------------------------------------------

    /// Everything the Overview shows, in one read: active projects, the tasks that most
    /// need attention and why, the open Inbox, sessions that have not finished, recent
    /// history and this year's business value.
    pub fn get_overview(&self, actor: &Actor) -> ServiceResult<Overview> {
        actor.require_human("reading the Overview")?;
        let projects = self.list_projects(actor, false)?;
        let names: BTreeMap<&str, &str> =
            projects.iter().map(|p| (p.project.id.as_str(), p.project.name.as_str())).collect();
        let today = Date::from_unix_millis_utc(self.now());

        let mut priorities: Vec<(PriorityItem, Attention, AttentionInput)> = Vec::new();
        if let Some(today) = today {
            for task in self.list_tasks(actor, &TaskFilter::default())? {
                let Some(project_name) = names.get(task.project_id.as_str()) else { continue };
                let facts = attention_input(&task);
                if let Some(attention) = assess(&facts, today) {
                    let item = PriorityItem {
                        project_name: (*project_name).to_owned(),
                        score: attention.score,
                        reasons: attention.reasons.clone(),
                        task,
                    };
                    priorities.push((item, attention, facts));
                }
            }
        }
        priorities.sort_by(|(a, attention_a, facts_a), (b, attention_b, facts_b)| {
            compare((attention_a, facts_a), (attention_b, facts_b))
                .then_with(|| a.task.rank.cmp(&b.task.rank))
        });

        let open = self.list_notifications(actor, false)?;
        let agents = self
            .list_agent_sessions(actor, None)?
            .into_iter()
            .filter(|s| !matches!(s.state, SessionState::Ended | SessionState::Completed))
            .filter_map(|session| {
                let project_name = (*names.get(session.project_id.as_str())?).to_owned();
                Some(OverviewAgent { session, project_name })
            })
            .collect();
        let recent_activity =
            self.list_activity(actor, &ActivityFilter::default(), None, OVERVIEW_ACTIVITY)?.items;
        let year = today.map_or(1970, Date::year);
        let value = self
            .get_value_summary(actor, None, &format!("{year:04}-01-01"), &format!("{year:04}-12-31"))?
            .summary;

        Ok(Overview {
            priorities: priorities.into_iter().take(OVERVIEW_PRIORITIES).map(|(item, _, _)| item).collect(),
            open_notification_count: open.len(),
            notifications: open.into_iter().take(OVERVIEW_NOTIFICATIONS).collect(),
            agents,
            recent_activity,
            value,
            projects,
        })
    }
}

fn attention_input(task: &Task) -> AttentionInput {
    AttentionInput {
        status: task.status,
        priority: task.priority,
        due_date: task.due_date.as_deref().and_then(Date::parse),
        is_blocked: task.is_blocked,
    }
}

/// A session's displayed state. A session that no longer exists counts as ended.
fn session_state(conn: &Connection, session_id: &str, now: i64) -> ServiceResult<SessionState> {
    let row: Option<(String, i64, Option<i64>)> = conn
        .query_row(
            "SELECT reported_status, last_seen_at, ended_at FROM agent_session WHERE id = ?1",
            [session_id],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
        )
        .optional()?;
    Ok(match row {
        Some((reported, last_seen_at, ended_at)) => match ReportedStatus::parse(&reported) {
            Some(reported) => derive_state(reported, last_seen_at, ended_at, now, DEFAULT_STALE_AFTER_MILLIS),
            None => SessionState::Ended,
        },
        None => SessionState::Ended,
    })
}

fn notification_from_row(row: &Row<'_>) -> rusqlite::Result<Notification> {
    Ok(Notification {
        id: row.get("id")?,
        kind: row.get("kind")?,
        severity: row.get("severity")?,
        title: row.get("title")?,
        body: row.get("body")?,
        project_id: row.get("project_id")?,
        entity_kind: row.get("entity_kind")?,
        entity_id: row.get("entity_id")?,
        is_read: row.get("is_read")?,
        state: row.get("state")?,
        created_at: row.get("created_at")?,
    })
}
