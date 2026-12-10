//! Service tests for agent credentials and sessions, context records and proposals, the
//! Inbox, the Overview and search. They mirror the browser stand-in's cases in
//! `apps/desktop/src/services/memory/memoryClient.test.ts` and `search.test.ts`.

use super::*;
use crate::domain::agent::{SessionState, DEFAULT_STALE_AFTER_MILLIS};
use crate::domain::attention::AttentionReason;
use crate::domain::context::ProposalStatus;
use crate::domain::ActorKind;

fn issue(ws: &WorkspaceService, access: &str, project_ids: Option<Vec<String>>) -> IssuedCredential {
    ws.create_credential(
        &Actor::Human,
        CredentialInput { label: "Laptop agent".into(), access: access.into(), project_ids },
    )
    .unwrap()
}

/// Signs in with the token and registers a session, as the MCP adapter will.
fn session(ws: &WorkspaceService, token: &str, project_id: &str, name: &str) -> (Actor, AgentSession) {
    let signed_in = ws.authenticate_agent(token, None).unwrap();
    let registered = ws
        .register_agent_session(
            &signed_in,
            SessionRegistration {
                project_id: project_id.into(),
                agent_name: name.into(),
                ..Default::default()
            },
        )
        .unwrap();
    let actor = ws.authenticate_agent(token, Some(&registered.id)).unwrap();
    (actor, registered)
}

// ---- Credentials ------------------------------------------------------------

#[test]
fn a_credential_token_is_shown_once_and_stored_only_as_a_hash() {
    let (ws, _) = workspace();
    let issued = issue(&ws, "standard", None);
    assert!(issued.token.starts_with("hst_"));
    assert_eq!(issued.token.len(), 4 + 64, "256 random bits, hex");
    assert!(issued.token.starts_with(issued.credential.token_hint.trim_end_matches('…')));

    let stored: Vec<String> = ws
        .conn()
        .prepare("SELECT label || token_hash || token_hint FROM agent_credential")
        .unwrap()
        .query_map([], |r| r.get(0))
        .unwrap()
        .collect::<rusqlite::Result<_>>()
        .unwrap();
    assert!(stored.iter().all(|row| !row.contains(&issued.token)), "the token itself is never stored");

    let other = issue(&ws, "standard", None);
    assert_ne!(issued.token, other.token);
    assert_eq!(ws.list_credentials(&Actor::Human).unwrap().len(), 2);
}

#[test]
fn a_token_becomes_an_agent_with_the_credential_s_access_and_projects() {
    let (ws, _) = workspace();
    let atlas = project(&ws, "ATLAS").summary.project.id;
    let birch = project(&ws, "BIRCH").summary.project.id;
    let issued = issue(&ws, "read_only", Some(vec![atlas.clone()]));
    assert_eq!(issued.credential.project_ids, Some(vec![atlas.clone()]));

    let actor = ws.authenticate_agent(&issued.token, None).unwrap();
    let identity = actor.agent().unwrap();
    assert_eq!(identity.access, AgentAccess::ReadOnly);
    assert!(actor.can_see_project(&atlas));
    assert!(!actor.can_see_project(&birch));
    assert_eq!(code(ws.authenticate_agent("hst_not-a-real-token", None)), "forbidden");
    assert_eq!(code(ws.create_credential(&actor, CredentialInput::default())), "forbidden");

    let none =
        CredentialInput { label: "Empty".into(), access: "standard".into(), project_ids: Some(vec![]) };
    assert_eq!(ws.create_credential(&Actor::Human, none).unwrap_err().field(), Some("projectIds"));
}

#[test]
fn revoking_a_credential_refuses_its_token_and_ends_its_sessions() {
    let (ws, _) = workspace();
    let p = project(&ws, "ATLAS").summary.project.id;
    let issued = issue(&ws, "standard", None);
    let (_, registered) = session(&ws, &issued.token, &p, "Helper");

    ws.revoke_credential(&Actor::Human, &issued.credential.id).unwrap();
    ws.revoke_credential(&Actor::Human, &issued.credential.id).unwrap();
    assert_eq!(code(ws.authenticate_agent(&issued.token, None)), "forbidden");
    let sessions = ws.list_agent_sessions(&Actor::Human, Some(&p)).unwrap();
    assert_eq!(sessions[0].id, registered.id);
    assert_eq!(sessions[0].state, SessionState::Ended);
    let revoked = ws.list_credentials(&Actor::Human).unwrap();
    assert!(revoked[0].revoked_at.is_some());
}

// ---- Sessions ---------------------------------------------------------------

#[test]
fn a_session_reports_status_goes_stale_when_quiet_and_any_call_refreshes_it() {
    let (ws, clock) = workspace();
    let p = project(&ws, "ATLAS").summary.project.id;
    let issued = issue(&ws, "standard", None);
    let (actor, registered) = session(&ws, &issued.token, &p, "Helper");
    assert_eq!(registered.state, SessionState::Idle);

    let report =
        |status: &str| SessionReport { status: status.into(), note: Some("Reading the schema".into()) };
    let working = ws.update_agent_session(&actor, report("working")).unwrap();
    assert_eq!(working.state, SessionState::Working);
    assert_eq!(working.status_note, "Reading the schema");
    ws.update_agent_session(&actor, report("working")).unwrap();
    let events = ws.list_activity(&Actor::Human, &ActivityFilter::default(), None, 50).unwrap().items;
    assert_eq!(
        events.iter().filter(|e| e.event_type == "agent.status_reported").count(),
        1,
        "a repeat is not news"
    );
    assert_eq!(code(ws.update_agent_session(&actor, report("finished"))), "invalid_input");

    clock.advance(DEFAULT_STALE_AFTER_MILLIS + 1);
    assert_eq!(ws.list_agent_sessions(&Actor::Human, None).unwrap()[0].state, SessionState::Stale);
    ws.authenticate_agent(&issued.token, Some(&registered.id)).unwrap();
    assert_eq!(ws.list_agent_sessions(&Actor::Human, None).unwrap()[0].state, SessionState::Working);
}

#[test]
fn declared_scopes_that_overlap_are_reported_to_the_agent_and_the_person() {
    let (ws, _) = workspace();
    let p = project(&ws, "ATLAS").summary.project.id;
    let issued = issue(&ws, "standard", None);
    let (first, a) = session(&ws, &issued.token, &p, "First");
    let (second, b) = session(&ws, &issued.token, &p, "Second");

    let scope = |paths: &[&str]| WorkScopeInput {
        repository_id: None,
        paths: paths.iter().map(|p| (*p).to_owned()).collect(),
    };
    assert!(ws.declare_work_scope(&first, scope(&["src/parcels/"])).unwrap().is_empty());
    let overlaps = ws.declare_work_scope(&second, scope(&["./src/parcels/export.rs", "docs"])).unwrap();
    assert_eq!(overlaps.len(), 1);
    assert_eq!(overlaps[0].path, "src/parcels/export.rs");
    assert_eq!(ws.list_scope_overlaps(&Actor::Human, &p).unwrap(), overlaps);
    assert_eq!(code(ws.declare_work_scope(&second, scope(&["../outside"]))), "invalid_input");

    let listed = ws.list_agent_sessions(&Actor::Human, Some(&p)).unwrap();
    let second_listed = listed.iter().find(|s| s.id == b.id).unwrap();
    assert_eq!(second_listed.scopes, ["docs", "src/parcels/export.rs"]);

    ws.end_agent_session(&Actor::Human, &a.id, false).unwrap();
    assert!(ws.list_scope_overlaps(&Actor::Human, &p).unwrap().is_empty(), "ended sessions no longer count");
}

#[test]
fn ending_a_session_releases_its_tasks_only_when_asked() {
    let (ws, _) = workspace();
    let p = project(&ws, "ATLAS").summary.project.id;
    let issued = issue(&ws, "standard", None);
    let (actor, registered) = session(&ws, &issued.token, &p, "Helper");
    let held = task(&ws, &p, "Export parcels", "todo");
    ws.claim_task(&actor, &held.id).unwrap();

    let (other, other_session) = session(&ws, &issued.token, &p, "Other");
    assert_eq!(code(ws.end_agent_session(&other, &registered.id, false)), "forbidden");
    ws.end_agent_session(&other, &other_session.id, false).unwrap();

    ws.end_agent_session(&Actor::Human, &registered.id, false).unwrap();
    assert!(ws.get_task(&Actor::Human, &held.id).unwrap().task.assignee.is_some(), "still held");
    ws.end_agent_session(&Actor::Human, &registered.id, true).unwrap();
    assert!(ws.get_task(&Actor::Human, &held.id).unwrap().task.assignee.is_none());
    assert_eq!(
        code(ws.update_agent_session(&actor, SessionReport { status: "working".into(), note: None })),
        "invalid_state"
    );
}

// ---- Context ----------------------------------------------------------------

fn record(
    ws: &WorkspaceService,
    actor: &Actor,
    project_id: &str,
    category: &str,
    body: &str,
) -> ServiceResult<ContextRecord> {
    ws.create_context_record(
        actor,
        ContextRecordInput {
            project_id: project_id.into(),
            category: category.into(),
            title: format!("{category} notes"),
            body: Some(body.into()),
            ..Default::default()
        },
    )
}

#[test]
fn agents_write_working_context_and_only_propose_persistent_context() {
    let (ws, _) = workspace();
    let p = project(&ws, "ATLAS").summary.project.id;
    let issued = issue(&ws, "standard", None);
    let (agent, _) = session(&ws, &issued.token, &p, "Helper");

    let working = record(&ws, &agent, &p, "working", "Known bug: export drops the last row").unwrap();
    assert_eq!(working.created_by, ActorKind::Agent);
    assert_eq!(code(record(&ws, &agent, &p, "persistent", "Use tabs")), "forbidden");
    let persistent = record(&ws, &Actor::Human, &p, "persistent", "Use spaces").unwrap();
    assert!(persistent.content_hash.starts_with("sha256:"));
    assert_eq!(code(ws.delete_context_record(&agent, &working.id)), "forbidden");
    assert_eq!(ws.list_context_records(&Actor::Human, &p).unwrap().len(), 2);
}

#[test]
fn historical_records_are_never_edited_or_removed() {
    let (ws, _) = workspace();
    let p = project(&ws, "ATLAS").summary.project.id;
    let history = record(&ws, &Actor::Human, &p, "historical", "Chose SQLite").unwrap();
    let patch = ContextRecordPatch { body: Some("Chose Postgres".into()), ..Default::default() };
    assert_eq!(code(ws.update_context_record(&Actor::Human, &history.id, patch, 1)), "invalid_state");
    assert_eq!(code(ws.delete_context_record(&Actor::Human, &history.id)), "invalid_state");
}

#[test]
fn editing_a_record_needs_the_version_that_was_opened() {
    let (ws, _) = workspace();
    let p = project(&ws, "ATLAS").summary.project.id;
    let notes = record(&ws, &Actor::Human, &p, "working", "First").unwrap();
    let patch = |body: &str| ContextRecordPatch { body: Some(body.into()), ..Default::default() };
    let edited = ws.update_context_record(&Actor::Human, &notes.id, patch("Second"), 1).unwrap();
    assert_eq!(edited.version, 2);
    assert_eq!(code(ws.update_context_record(&Actor::Human, &notes.id, patch("Third"), 1)), "conflict");
}

#[test]
fn a_proposal_is_applied_only_when_the_person_approves_and_never_over_a_newer_text() {
    let (ws, _) = workspace();
    let p = project(&ws, "ATLAS").summary.project.id;
    let issued = issue(&ws, "standard", None);
    let (agent, _) = session(&ws, &issued.token, &p, "Helper");
    let conventions = record(&ws, &Actor::Human, &p, "persistent", "Use spaces.").unwrap();

    let proposal = ws
        .propose_context_change(
            &agent,
            ProposalInput {
                project_id: p.clone(),
                target: ProposalTargetInput::Record {
                    record_id: conventions.id.clone(),
                    base_hash: conventions.content_hash.clone(),
                },
                proposed_content: "Use spaces. Four of them.".into(),
                rationale: Some("The linter expects four.".into()),
            },
        )
        .unwrap();
    assert_eq!(proposal.status, ProposalStatus::Pending);
    assert_eq!(proposal.proposed_by, "Helper");
    assert_eq!(
        code(ws.decide_proposal(&agent, &proposal.id, ProposalDecision::Approve, DecisionOptions::default())),
        "forbidden"
    );

    let bad_base = ProposalInput {
        project_id: p.clone(),
        target: ProposalTargetInput::Record {
            record_id: conventions.id.clone(),
            base_hash: "sha256:nothing".into(),
        },
        proposed_content: "x".into(),
        rationale: None,
    };
    assert_eq!(ws.propose_context_change(&agent, bad_base).unwrap_err().field(), Some("baseHash"));

    // The person edits the record before deciding: the proposal is now in conflict.
    let patch = ContextRecordPatch { body: Some("Use spaces, two of them.".into()), ..Default::default() };
    ws.update_context_record(&Actor::Human, &conventions.id, patch, 1).unwrap();
    let pending = ws.list_proposals(&Actor::Human, Some(&p), Some(ProposalStatus::Pending)).unwrap();
    assert!(pending[0].has_conflict);
    assert_eq!(pending[0].current_content, "Use spaces, two of them.");
    assert_eq!(pending[0].base_content, "Use spaces.");
    assert_eq!(
        code(ws.decide_proposal(
            &Actor::Human,
            &proposal.id,
            ProposalDecision::Approve,
            DecisionOptions::default()
        )),
        "conflict"
    );

    let merged = DecisionOptions {
        edited_content: Some("Use spaces, four of them.".into()),
        note: Some("Merged".into()),
    };
    let approved =
        ws.decide_proposal(&Actor::Human, &proposal.id, ProposalDecision::Approve, merged).unwrap();
    assert_eq!(approved.status, ProposalStatus::Approved);
    let records = ws.list_context_records(&Actor::Human, &p).unwrap();
    assert_eq!(records[0].body, "Use spaces, four of them.");
    assert_eq!(
        code(ws.decide_proposal(
            &Actor::Human,
            &proposal.id,
            ProposalDecision::Reject,
            DecisionOptions::default()
        )),
        "invalid_state"
    );
}

#[test]
fn an_approved_new_record_proposal_adds_persistent_context_and_removal_withdraws_proposals() {
    let (ws, _) = workspace();
    let p = project(&ws, "ATLAS").summary.project.id;
    let issued = issue(&ws, "standard", None);
    let (agent, _) = session(&ws, &issued.token, &p, "Helper");
    let proposal = ws
        .propose_context_change(
            &agent,
            ProposalInput {
                project_id: p.clone(),
                target: ProposalTargetInput::NewRecord { title: "Release steps".into(), kind: None },
                proposed_content: "Tag, then build.".into(),
                rationale: None,
            },
        )
        .unwrap();
    ws.decide_proposal(&Actor::Human, &proposal.id, ProposalDecision::Approve, DecisionOptions::default())
        .unwrap();
    let records = ws.list_context_records(&Actor::Human, &p).unwrap();
    assert_eq!(records.len(), 1);
    assert_eq!(records[0].title, "Release steps");
    assert_eq!(records[0].created_by, ActorKind::Agent);

    let pending = ws
        .propose_context_change(
            &agent,
            ProposalInput {
                project_id: p.clone(),
                target: ProposalTargetInput::Record {
                    record_id: records[0].id.clone(),
                    base_hash: records[0].content_hash.clone(),
                },
                proposed_content: "Tag, build, publish.".into(),
                rationale: None,
            },
        )
        .unwrap();
    ws.delete_context_record(&Actor::Human, &records[0].id).unwrap();
    let after = ws.list_proposals(&Actor::Human, Some(&p), None).unwrap();
    let withdrawn = after.iter().find(|x| x.id == pending.id).unwrap();
    assert_eq!(withdrawn.status, ProposalStatus::Withdrawn);
    assert!(ws.list_context_records(&Actor::Human, &p).unwrap().is_empty());
}

// ---- Inbox and Overview -------------------------------------------------------

#[test]
fn the_inbox_follows_the_data_and_a_dismissed_item_stays_dismissed() {
    let (ws, _) = workspace();
    let p = project(&ws, "ATLAS").summary.project.id;
    let t = task(&ws, &p, "Export parcels", "todo");
    assert!(ws.list_notifications(&Actor::Human, false).unwrap().is_empty());

    ws.set_task_blocked(&Actor::Human, &t.id, Some("Waiting for the county")).unwrap();
    let open = ws.list_notifications(&Actor::Human, false).unwrap();
    assert_eq!(open.len(), 1);
    assert_eq!(open[0].kind, "agent_blocker");
    assert_eq!(open[0].severity, "urgent");
    assert_eq!(open[0].body, "Waiting for the county");
    assert_eq!(ws.list_notifications(&Actor::Human, false).unwrap()[0].id, open[0].id, "raised once");

    ws.set_task_blocked(&Actor::Human, &t.id, None).unwrap();
    assert!(ws.list_notifications(&Actor::Human, false).unwrap().is_empty());
    let all = ws.list_notifications(&Actor::Human, true).unwrap();
    assert_eq!(all[0].state, "resolved");

    ws.set_task_blocked(&Actor::Human, &t.id, Some("Again")).unwrap();
    let again = ws.list_notifications(&Actor::Human, false).unwrap();
    assert_eq!(again.len(), 1, "a resolved item can be raised again");
    ws.mark_notification_read(&Actor::Human, &again[0].id, true).unwrap();
    ws.close_notification(&Actor::Human, &again[0].id, "dismissed").unwrap();
    assert!(ws.list_notifications(&Actor::Human, false).unwrap().is_empty(), "dismissed stays dismissed");
    assert_eq!(code(ws.close_notification(&Actor::Human, &again[0].id, "deleted")), "invalid_input");
    assert_eq!(code(ws.mark_notification_read(&Actor::Human, "missing", true)), "not_found");

    let agent = standard_agent(&ws, &p, "Helper");
    assert_eq!(code(ws.list_notifications(&agent, false)), "forbidden");
}

#[test]
fn requests_deadlines_and_quiet_claims_raise_inbox_items() {
    let (ws, clock) = workspace();
    let p = project(&ws, "ATLAS").summary.project.id;
    ws.create_communication(
        &Actor::Human,
        CommunicationInput {
            channel: "email".into(),
            subject: "New badge".into(),
            counterpart: Some("Facilities".into()),
            is_request: true,
            ..Default::default()
        },
    )
    .unwrap();
    let today = crate::domain::Date::from_unix_millis_utc(T0).unwrap();
    let due = crate::domain::Date::from_days_since_epoch(today.days_since_epoch() - 1).unwrap().to_string();
    ws.create_task(
        &Actor::Human,
        TaskInput { project_id: p.clone(), title: "Late".into(), due_date: Some(due), ..Default::default() },
    )
    .unwrap();
    let issued = issue(&ws, "standard", None);
    let (agent, _) = session(&ws, &issued.token, &p, "Helper");
    let held = task(&ws, &p, "Held", "todo");
    ws.claim_task(&agent, &held.id).unwrap();
    ws.update_agent_session(&agent, SessionReport { status: "working".into(), note: None }).unwrap();
    clock.advance(DEFAULT_STALE_AFTER_MILLIS + 1);

    let kinds: Vec<String> =
        ws.list_notifications(&Actor::Human, false).unwrap().into_iter().map(|n| n.kind).collect();
    assert_eq!(kinds[0], "deadline", "overdue is urgent, so it comes first");
    assert!(kinds.contains(&"manual_request".to_owned()));
    assert!(kinds.contains(&"stale_claim".to_owned()));
}

#[test]
fn the_overview_ranks_tasks_by_need_and_lists_unfinished_sessions() {
    let (ws, _) = workspace();
    let p = project(&ws, "ATLAS").summary.project.id;
    task(&ws, &p, "Quiet", "todo");
    let urgent = ws
        .create_task(
            &Actor::Human,
            TaskInput {
                project_id: p.clone(),
                title: "Urgent".into(),
                priority: Some("urgent".into()),
                ..Default::default()
            },
        )
        .unwrap();
    let blocked = task(&ws, &p, "Blocked", "todo");
    ws.set_task_blocked(&Actor::Human, &blocked.id, Some("Waiting")).unwrap();
    let issued = issue(&ws, "standard", None);
    session(&ws, &issued.token, &p, "Helper");

    let overview = ws.get_overview(&Actor::Human).unwrap();
    let order: Vec<&str> = overview.priorities.iter().map(|i| i.task.id.as_str()).collect();
    assert_eq!(
        order,
        [blocked.id.as_str(), urgent.id.as_str()],
        "blocked outweighs urgent; quiet is not listed"
    );
    assert_eq!(overview.priorities[0].reasons, [AttentionReason::Blocked]);
    assert_eq!(overview.priorities[0].project_name, "Project ATLAS");
    assert_eq!(overview.open_notification_count, 1);
    assert_eq!(overview.agents.len(), 1);
    assert_eq!(overview.agents[0].session.agent_name, "Helper");
    assert_eq!(overview.projects.len(), 1);
    assert!(!overview.recent_activity.is_empty());
    let agent = standard_agent(&ws, &p, "Reader");
    assert_eq!(code(ws.get_overview(&agent)), "forbidden");
}

// ---- Search -----------------------------------------------------------------

#[test]
fn search_puts_an_exact_identifier_first_and_needs_every_word() {
    let (ws, _) = workspace();
    let p = project(&ws, "ATLAS").summary.project.id;
    let first = task(&ws, &p, "Add county filter", "todo");
    task(&ws, &p, "Mention ATLAS-1 in the notes", "todo");
    record(&ws, &Actor::Human, &p, "working", "The county column is optional").unwrap();

    let results = ws.search(&Actor::Human, "atlas-1", 20).unwrap();
    assert_eq!(results[0].id, first.id);
    assert_eq!(results[0].kind, SearchKind::Task);
    assert_eq!(results[0].display_id.as_deref(), Some("ATLAS-1"));

    let project_hit = ws.search(&Actor::Human, "ATLAS", 20).unwrap();
    assert_eq!(project_hit[0].kind, SearchKind::Project);

    let both = ws.search(&Actor::Human, "column county", 20).unwrap();
    assert_eq!(both.len(), 1);
    assert_eq!(both[0].kind, SearchKind::Context);
    assert!(both[0].excerpt.contains("county column"));

    assert!(ws.search(&Actor::Human, "   ", 20).unwrap().is_empty());
    assert_eq!(ws.search(&Actor::Human, "county", 1).unwrap().len(), 1);
    let agent = standard_agent(&ws, &p, "Helper");
    assert_eq!(code(ws.search(&agent, "county", 20)), "forbidden");
}
