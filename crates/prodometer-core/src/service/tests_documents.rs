//! Service tests for repository documents and agents' proposals to change them, against
//! real files in a temporary folder. They mirror the browser stand-in's cases in
//! `apps/desktop/src/services/memory/documents.test.ts`.

use std::fs;

use super::*;
use crate::domain::context::ProposalStatus;
use crate::integrations::git::{DiffOptions, DiffSource};

fn linked(ws: &WorkspaceService) -> (String, Repository, tempfile::TempDir) {
    let dir = tempfile::tempdir().unwrap();
    fs::create_dir(dir.path().join(".git")).unwrap();
    fs::create_dir(dir.path().join("docs")).unwrap();
    fs::write(dir.path().join("AGENTS.md"), "# Agents\n\nUse docs/plan.md.\n").unwrap();
    fs::write(dir.path().join("docs/plan.md"), "# Plan\n").unwrap();
    fs::write(dir.path().join("notes.md"), "# Notes\n").unwrap();
    let p = project(ws, "ATLAS").summary.project.id;
    let repo = ws
        .add_repository(
            &Actor::Human,
            &p,
            RepositoryInput {
                name: "atlas".into(),
                local_path: Some(dir.path().to_str().unwrap().into()),
                ..Default::default()
            },
        )
        .unwrap();
    (p, repo, dir)
}

fn issue_session(ws: &WorkspaceService, project_id: &str) -> Actor {
    let issued = ws
        .create_credential(
            &Actor::Human,
            CredentialInput { label: "Agent".into(), access: "standard".into(), project_ids: None },
        )
        .unwrap();
    let signed_in = ws.authenticate_agent(&issued.token, None).unwrap();
    let session = ws
        .register_agent_session(
            &signed_in,
            SessionRegistration {
                project_id: project_id.into(),
                agent_name: "Helper".into(),
                ..Default::default()
            },
        )
        .unwrap();
    ws.authenticate_agent(&issued.token, Some(&session.id)).unwrap()
}

#[test]
fn documents_are_listed_from_disk_and_saved_back_to_it() {
    let (ws, _) = workspace();
    let (p, repo, dir) = linked(&ws);
    let list = ws.list_context_documents(&Actor::Human, &p).unwrap();
    let paths: Vec<_> = list.documents.iter().map(|d| d.path.as_str()).collect();
    assert_eq!(paths, ["AGENTS.md", "docs/plan.md"], "instruction files first, notes.md is not automatic");
    assert_eq!(list.documents[0].kind, "agents_md");
    assert_eq!(list.documents[0].outline.as_ref().unwrap().links, ["docs/plan.md"]);

    let candidates = ws.list_document_candidates(&Actor::Human, &p).unwrap();
    assert_eq!(candidates.iter().map(|c| c.path.as_str()).collect::<Vec<_>>(), ["notes.md"]);
    let notes = ws.add_context_document(&Actor::Human, &repo.id, "notes.md").unwrap();
    assert_eq!(code(ws.add_context_document(&Actor::Human, &repo.id, "notes.md")), "conflict");
    assert_eq!(code(ws.add_context_document(&Actor::Human, &repo.id, "../escape.md")), "invalid_input");

    let read = ws.read_context_document(&Actor::Human, &notes.id).unwrap();
    assert_eq!(read.content, "# Notes\n");
    let saved = ws.save_context_document(&Actor::Human, &notes.id, "# Notes\n\nMore.\n", &read.hash).unwrap();
    assert_eq!(fs::read_to_string(dir.path().join("notes.md")).unwrap(), "# Notes\n\nMore.\n");
    assert_eq!(code(ws.save_context_document(&Actor::Human, &notes.id, "stale", &read.hash)), "conflict");
    assert_ne!(saved.hash, read.hash);

    // A change made elsewhere is noticed and recorded the next time the list is read.
    fs::write(dir.path().join("AGENTS.md"), "# Agents\n\nChanged by an editor.\n").unwrap();
    ws.list_context_documents(&Actor::Human, &p).unwrap();
    let events = ws.list_activity(&Actor::Human, &ActivityFilter::default(), None, 20).unwrap().items;
    assert!(events.iter().any(|e| e.description == "AGENTS.md in atlas was changed outside Prodometer"));

    assert_eq!(code(ws.remove_context_document(&Actor::Human, &list.documents[0].id)), "invalid_state");
    ws.remove_context_document(&Actor::Human, &notes.id).unwrap();
    assert!(dir.path().join("notes.md").exists(), "removing never touches the file");
}

#[test]
fn agents_read_documents_but_change_them_only_by_approved_proposal() {
    let (ws, _) = workspace();
    let (p, _repo, dir) = linked(&ws);
    let agent = issue_session(&ws, &p);
    let list = ws.list_context_documents(&agent, &p).unwrap();
    let agents_md = &list.documents[0];
    assert_eq!(code(ws.save_context_document(&agent, &agents_md.id, "x", "y")), "forbidden");

    let read = ws.read_context_document(&agent, &agents_md.id).unwrap();
    let target = |hash: &str| ProposalTargetInput::Document {
        document_id: agents_md.id.clone(),
        base_hash: hash.into(),
    };
    let bad = ProposalInput {
        project_id: p.clone(),
        target: target("nope"),
        proposed_content: "x".into(),
        rationale: None,
    };
    assert_eq!(code(ws.propose_context_change(&agent, bad)), "invalid_input");

    let proposal = ws
        .propose_context_change(
            &agent,
            ProposalInput {
                project_id: p.clone(),
                target: target(&read.hash),
                proposed_content: "# Agents\n\nProposed.\n".into(),
                rationale: Some("Clearer".into()),
            },
        )
        .unwrap();
    assert!(!proposal.has_conflict);
    assert_eq!(
        fs::read_to_string(dir.path().join("AGENTS.md")).unwrap(),
        read.content,
        "nothing written yet"
    );
    assert_eq!(
        code(ws.decide_proposal(&agent, &proposal.id, ProposalDecision::Approve, DecisionOptions::default())),
        "forbidden"
    );

    // The file changes underneath: approval needs a merged text and never overwrites blindly.
    fs::write(dir.path().join("AGENTS.md"), "# Agents\n\nSomeone else.\n").unwrap();
    let pending = ws.list_proposals(&Actor::Human, Some(&p), Some(ProposalStatus::Pending)).unwrap();
    assert!(pending[0].has_conflict);
    assert_eq!(pending[0].current_content, "# Agents\n\nSomeone else.\n");
    assert_eq!(
        code(ws.decide_proposal(
            &Actor::Human,
            &proposal.id,
            ProposalDecision::Approve,
            DecisionOptions::default()
        )),
        "conflict"
    );
    let merged = DecisionOptions { edited_content: Some("# Agents\n\nMerged.\n".into()), note: None };
    let decided = ws.decide_proposal(&Actor::Human, &proposal.id, ProposalDecision::Approve, merged).unwrap();
    assert_eq!(decided.status, ProposalStatus::Approved);
    assert_eq!(fs::read_to_string(dir.path().join("AGENTS.md")).unwrap(), "# Agents\n\nMerged.\n");

    let revisions: i64 = ws
        .conn()
        .query_row(
            "SELECT count(*) FROM context_revision WHERE document_id = ?1 AND source = 'approved_proposal'",
            [&agents_md.id],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(revisions, 1);
}

#[test]
fn repository_status_reports_a_link_without_a_folder() {
    let (ws, _) = workspace();
    let p = project(&ws, "ATLAS").summary.project.id;
    let remote = ws
        .add_repository(
            &Actor::Human,
            &p,
            RepositoryInput {
                name: "remote".into(),
                remote_url: Some("https://github.com/o/r".into()),
                ..Default::default()
            },
        )
        .unwrap();
    assert_eq!(ws.repository_status(&Actor::Human, &remote.id).unwrap().state, "no_folder");
    assert_eq!(
        ws.repository_diff(&Actor::Human, &remote.id, &DiffSource::Uncommitted, DiffOptions::default())
            .unwrap()
            .state,
        "no_folder"
    );
}
